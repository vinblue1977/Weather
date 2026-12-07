"""The alert poller: what to send to whom, from NWS results and the `ALERT#` records of what was already sent.

Per run (every minute): one query for the cities with alerts on and one for the open alerts, one NWS request per unique
point (not per device), then for every alert and device decide new / upgrade / update / nothing, and for every open
alert that disappeared from NWS decide cancelled (all clear) or simply expired.
"""

import logging
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor, TimeoutError, as_completed
from decimal import Decimal
from typing import Any

from boto3.dynamodb.conditions import Key

from alerts import message
from alerts.model import (
    DEFAULT_MIN_SEVERITY,
    INDEX,
    KIND_ALERTS,
    KIND_CITIES,
    SEVERITY_RANK,
    URGENCY_RANK,
    forget_sent,
)
from alerts.nws import NwsError, parse
from push.notify import notify

log = logging.getLogger(__name__)

MAX_POINTS = 60  # per run; more points than this are polled in rotation, so a flood of fake cities cannot stall real ones
FETCH_WORKERS = 8
FETCH_BUDGET = 20.0  # seconds for all NWS requests in one run (the Lambda timeout is longer)
SEND_WORKERS = 8
SEND_WINDOW = 25.0  # seconds from the start of a run that new pushes may begin, when the caller sets no deadline
MAX_PUSH_FAILURES = 5  # consecutive refusals by the push service before a subscription is dropped
GRACE = 120  # seconds: an alert that vanished this close to its end time simply expired, so no all-clear


def decide(alert: dict[str, Any], previous: dict[str, Any] | None, min_severity: str) -> str | None:
    """new | upgrade | update, or None (below the device's threshold, or already sent)."""
    if SEVERITY_RANK[alert["severity"]] < SEVERITY_RANK[min_severity]:
        return None
    if previous is None:
        return "new"
    if SEVERITY_RANK[alert["severity"]] > SEVERITY_RANK[previous["severity"]] or URGENCY_RANK.get(
        alert["urgency"], 0
    ) > URGENCY_RANK.get(previous["urgency"], 0):
        return "upgrade"
    if alert["sent"] > previous["sent"] or alert["ends"] > previous["ends"]:
        return "update"
    return None


def _plain(value: Any) -> Any:
    """DynamoDB hands back Decimal; the rest of the code wants int."""
    if isinstance(value, Decimal):
        return int(value)
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_plain(v) for v in value]
    return value


def _query_index(table: Any, kind: str) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    kwargs: dict[str, Any] = {"IndexName": INDEX, "KeyConditionExpression": Key("gsi1pk").eq(kind)}
    while True:
        page = table.query(**kwargs)
        items += [_plain(i) for i in page["Items"]]
        if "LastEvaluatedKey" not in page:
            return items
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def _fetch_all(points: list[str], fetch: Callable[[str], list[dict[str, Any]]]) -> dict[str, list[dict[str, Any]] | None]:
    """point -> features, or None where NWS failed. Points that did not finish within the budget are left out."""
    results: dict[str, list[dict[str, Any]] | None] = {}
    pool = ThreadPoolExecutor(max_workers=FETCH_WORKERS)
    futures = {pool.submit(fetch, p): p for p in points}
    try:
        for future in as_completed(futures, timeout=FETCH_BUDGET):
            try:
                results[futures[future]] = future.result()
            except Exception:  # NwsError, or anything odd a bad page provokes: only this point fails
                results[futures[future]] = None
    except TimeoutError:
        pass
    pool.shutdown(wait=False, cancel_futures=True)
    return results


def _load_profiles(table: Any, pks: set[str]) -> dict[str, dict[str, Any]]:
    profiles: dict[str, dict[str, Any]] = {}
    keys = [{"PK": pk, "SK": "PROFILE"} for pk in sorted(pks)]
    for i in range(0, len(keys), 100):
        pending: dict[str, Any] = {table.name: {"Keys": keys[i : i + 100]}}
        while pending:
            response = table.meta.client.batch_get_item(RequestItems=pending)
            for item in response["Responses"].get(table.name, []):
                profiles[item["PK"]] = _plain(item)
            pending = response.get("UnprocessedKeys") or {}
    return profiles


def _state_key(alert_id: str) -> dict[str, str]:
    return {"PK": f"ALERT#{alert_id}", "SK": "STATE"}


def _new_state(alert: dict[str, Any]) -> dict[str, Any]:
    return {"alertId": alert["id"], "thread": alert["id"], "sent": {}, "points": []}


def _save_state(table: Any, state: dict[str, Any]) -> None:
    table.put_item(
        Item={
            **_state_key(state["alertId"]),
            **state,
            "gsi1pk": KIND_ALERTS,
            "gsi1sk": state["alertId"],
            "ttl": state["ends"] + 86400,  # safety net: the record outlives the alert by a day, then DynamoDB drops it
        }
    )


def _remember(state: dict[str, Any], alert: dict[str, Any]) -> None:
    for key in ("event", "severity", "urgency", "area", "ends", "end_text"):
        state[key] = alert[key]


def _update_profile(table: Any, pk: str, expression: str, values: dict[str, Any] | None = None) -> int:
    """Updates a profile that must still exist; returns pushFailures as it is afterwards (0 if the device is gone)."""
    kwargs: dict[str, Any] = {"ExpressionAttributeValues": values} if values else {}
    try:
        response = table.update_item(
            Key={"PK": pk, "SK": "PROFILE"},
            UpdateExpression=expression,
            ConditionExpression="attribute_exists(PK)",
            ReturnValues="UPDATED_NEW",
            **kwargs,
        )
    except table.meta.client.exceptions.ConditionalCheckFailedException:
        return 0
    return int(response.get("Attributes", {}).get("pushFailures", 0))


def _record(table: Any, profile: dict[str, Any], outcome: str) -> None:
    """What a push outcome means for the stored subscription. Runs in the main thread, after the sends."""
    if outcome == "gone":  # notify already removed it from the table
        profile.pop("subscription", None)
        profile.pop("pushFailures", None)
    elif outcome == "sent" and profile.get("pushFailures"):
        profile.pop("pushFailures")
        _update_profile(table, profile["PK"], "REMOVE pushFailures")
    elif outcome == "rejected":  # the push service refuses this subscription for good: stop trying after a few minutes
        count = _update_profile(table, profile["PK"], "ADD pushFailures :one", {":one": 1})
        profile["pushFailures"] = count
        if count >= MAX_PUSH_FAILURES:
            profile.pop("subscription", None)
            profile.pop("pushFailures", None)
            _update_profile(table, profile["PK"], "REMOVE subscription, pushFailures")


Task = tuple[dict[str, Any], dict[str, Any], dict[str, Any]]  # profile, message, delivery options


def _deliver(table: Any, tasks: list[Task], send: Callable[..., str], deadline: float) -> list[str]:
    """Sends in parallel and returns the outcomes in order. Nothing new starts after the deadline ("skipped"), so every
    push that did start is accounted for, and the rest waits for the next run."""

    def one(task: Task) -> str:
        if time.monotonic() > deadline:
            return "skipped"
        try:
            return send(table, task[0], task[1], **task[2])
        except Exception as exc:  # a bug in one send must not lose the records of the others
            log.warning("push error: %s", type(exc).__name__)
            return "failed"

    if not tasks:
        return []
    with ThreadPoolExecutor(max_workers=min(SEND_WORKERS, len(tasks))) as pool:
        outcomes = list(pool.map(one, tasks))
    for task, outcome in zip(tasks, outcomes, strict=True):
        _record(table, task[0], outcome)
    return outcomes


def _ancestors(refs: list[str], listed: dict[str, dict[str, Any]], open_states: dict[str, dict[str, Any]]) -> list[str]:
    """Every alert this one replaced (through NWS `references`), whether still listed or only remembered."""
    found: list[str] = []
    queue = list(refs)
    while queue:
        ref = queue.pop(0)
        if ref in found:
            continue
        found.append(ref)
        if ref in listed:
            queue += listed[ref]["alert"]["references"]
    return [r for r in found if r in listed or r in open_states]


def run(
    table: Any,
    fetch: Callable[[str], list[dict[str, Any]]],
    now: int,
    send: Callable[..., str] = notify,
    deadline: float | None = None,
) -> dict[str, int]:
    """`deadline` is a time.monotonic() value after which no new push starts (the handler derives it from the Lambda timeout)."""
    if deadline is None:
        deadline = time.monotonic() + SEND_WINDOW
    cities = _query_index(table, KIND_CITIES)
    open_states = {s["alertId"]: s for s in _query_index(table, KIND_ALERTS)}
    by_point: dict[str, list[dict[str, Any]]] = {}
    for city in cities:
        by_point.setdefault(city["point"], []).append(city)
    points = sorted(by_point)
    if len(points) > MAX_POINTS:
        offset = (now // 60) % len(points)
        points = (points[offset:] + points[:offset])[:MAX_POINTS]
    results = _fetch_all(points, fetch)
    fetched = {p: features for p, features in results.items() if features is not None}
    stats = {"points": len(points), "failed": sum(1 for f in results.values() if f is None), "sent": 0, "cancelled": 0}
    if points and not fetched:
        raise NwsError("NWS failed for every point")  # the Lambda fails, and the alarm tells the owner if it persists

    active: dict[str, dict[str, Any]] = {}
    for point, features in fetched.items():
        for feature in features:
            alert = parse(feature, now)
            if alert is None:
                continue
            entry = active.setdefault(alert["id"], {"alert": alert, "points": set()})
            entry["points"].add(point)
            if alert["sent"] > entry["alert"]["sent"]:
                entry["alert"] = alert

    # An alert that another listed alert replaces is only history: the replacement carries on its thread and its points.
    referenced = {ref for e in active.values() for ref in e["alert"]["references"]}
    listed_old: dict[str, dict[str, Any]] = {}
    for alert_id in [i for i in active if i in referenced]:
        if len(active) > 1:  # (a reference cycle must not empty the set)
            listed_old[alert_id] = active.pop(alert_id)
    replaced_ids = set(listed_old) | referenced

    device_cities: dict[str, list[dict[str, Any]]] = {}
    for city in cities:
        device_cities.setdefault(city["PK"], []).append(city)
    profiles = _load_profiles(table, set(device_cities) | {pk for s in open_states.values() for pk in s["sent"]})
    for pk, owned in device_cities.items():
        if pk not in profiles:  # a device that expired or was deleted: its cities go too
            for city in owned:
                table.delete_item(Key={"PK": city["PK"], "SK": city["SK"]})
    # Nor may the alert records keep naming it. Dropped from memory now, so no save writes it back; removed from the
    # table only after every warning has gone out.
    leftovers: list[tuple[str, str]] = []
    for alert_id, state in open_states.items():
        for pk in [pk for pk in state["sent"] if pk not in profiles]:
            del state["sent"][pk]
            leftovers.append((alert_id, pk))

    inherited_all: set[str] = set()
    active_threads: set[str] = set()
    for alert_id, entry in active.items():
        alert = entry["alert"]
        state = open_states.get(alert_id)
        if state is None:  # the index is eventually consistent: ask the table before calling an alert new
            stored = table.get_item(Key=_state_key(alert_id), ConsistentRead=True).get("Item")
            state = _plain(stored) if stored else None
        dirty, inherited = False, []
        ancestors = _ancestors(alert["references"], listed_old, open_states)
        for ancestor in ancestors:
            if ancestor in listed_old:
                entry["points"] |= listed_old[ancestor]["points"]
        if state is None:
            state, dirty = _new_state(alert), True
            # NWS issues an update as a new alert that references the old id: carry the history over, same thread.
            for ancestor in ancestors:
                old = open_states.get(ancestor)
                if old is not None:
                    if not inherited:
                        state["thread"] = old["thread"]
                    state["sent"] = {**old["sent"], **state["sent"]}
                    inherited.append(ancestor)
        active_threads.add(state["thread"])
        recipients: dict[str, list[str]] = {}
        for point in entry["points"]:
            for city in by_point[point]:
                recipients.setdefault(city["PK"], []).append(city["name"])
        tasks: list[Task] = []
        devices: list[str] = []
        for pk, names in recipients.items():
            profile = profiles.get(pk)
            if profile is None or not profile.get("subscription"):
                continue
            kind = decide(alert, state["sent"].get(pk), profile.get("minSeverity", DEFAULT_MIN_SEVERITY))
            if kind is not None:
                built = message.build(kind, alert, state["thread"], names)
                tasks.append((profile, built, message.delivery(alert, kind, state["thread"], now)))
                devices.append(pk)
        for pk, outcome in zip(devices, _deliver(table, tasks, send, deadline), strict=True):
            if outcome == "sent":
                state["sent"][pk] = {k: alert[k] for k in ("severity", "urgency", "sent", "ends")}
                stats["sent"] += 1
                dirty = True
        points_now = sorted(set(state["points"]) | entry["points"])
        if state["sent"] and (dirty or points_now != state["points"] or alert["ends"] != state.get("ends")):
            state["points"] = points_now
            _remember(state, alert)
            _save_state(table, state)  # saved per alert, right after its pushes: a cut-off run never re-sends what went out
            for old_id in inherited:
                table.delete_item(Key=_state_key(old_id))
                inherited_all.add(old_id)

    for alert_id, state in open_states.items():
        if alert_id in active or alert_id in inherited_all or alert_id in replaced_ids or state["thread"] in active_threads:
            continue  # still listed, or replaced by a listed alert: never an all clear
        _close_if_gone(table, state, by_point, fetched, profiles, device_cities, now, send, deadline, stats)
    _forget_leftovers(table, leftovers)
    return stats


def _forget_leftovers(table: Any, leftovers: list[tuple[str, str]]) -> None:
    """Tidying only: "Delete my data" removes these itself, so this catches what a run in progress at that moment wrote
    back. A failure must not fail the run; the next one finds the entry again."""
    for alert_id, pk in leftovers:
        try:
            forget_sent(table, _state_key(alert_id), pk)
        except Exception as exc:
            log.warning("cleanup failed: %s", type(exc).__name__)


def _close_if_gone(
    table: Any,
    state: dict[str, Any],
    by_point: dict[str, list[dict[str, Any]]],
    fetched: dict[str, list[dict[str, Any]]],
    profiles: dict[str, dict[str, Any]],
    device_cities: dict[str, list[dict[str, Any]]],
    now: int,
    send: Callable[..., str],
    deadline: float,
    stats: dict[str, int],
) -> None:
    """An open alert NWS no longer lists: expired (quietly forget it) or cancelled (all clear), unless we cannot be sure."""
    watched = [p for p in state["points"] if p in by_point]
    if any(p not in fetched for p in watched):
        return  # NWS failed or was skipped for one of its points this run: do not announce an all clear on a guess
    if not watched or state["ends"] <= now + GRACE:
        table.delete_item(Key=_state_key(state["alertId"]))  # nobody is watching, or it simply ran out
        return
    stored = table.get_item(Key=_state_key(state["alertId"]), ConsistentRead=True).get("Item")
    if stored is None:
        return  # already closed or replaced since the index was read
    state = _plain(stored)
    remaining = dict(state["sent"])
    tasks: list[Task] = []
    devices: list[str] = []
    for pk in state["sent"]:
        profile = profiles.get(pk)
        names = [c["name"] for c in device_cities.get(pk, []) if c["point"] in state["points"]]
        if profile is None or not names or not profile.get("allClear", True):
            remaining.pop(pk)
            continue
        built = message.build("cancel", state, state["thread"], names)
        tasks.append((profile, built, message.delivery(state, "cancel", state["thread"], now)))
        devices.append(pk)
    for pk, outcome in zip(devices, _deliver(table, tasks, send, deadline), strict=True):
        if outcome not in ("failed", "skipped"):  # those are tried again next minute, and only those
            remaining.pop(pk)
        stats["cancelled"] += outcome == "sent"
    if remaining:
        _save_state(table, {**state, "sent": remaining})
    else:
        table.delete_item(Key=_state_key(state["alertId"]))
