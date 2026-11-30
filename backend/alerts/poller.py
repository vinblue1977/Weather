"""The alert poller: what to send to whom, from NWS results and the `ALERT#` records of what was already sent.

Per run (every minute): one query for the cities with alerts on and one for the open alerts, one NWS request per unique
point (not per device), then for every alert and device decide new / upgrade / update / nothing, and for every open
alert that disappeared from NWS decide cancelled (all clear) or simply expired.
"""

import logging
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor, TimeoutError, as_completed
from decimal import Decimal
from typing import Any

from boto3.dynamodb.conditions import Key

from alerts import message
from alerts.model import DEFAULT_MIN_SEVERITY, INDEX, KIND_ALERTS, KIND_CITIES, SEVERITY_RANK, URGENCY_RANK
from alerts.nws import NwsError, parse
from push.notify import notify

log = logging.getLogger(__name__)

MAX_POINTS = 60  # per run; more points than this are polled in rotation, so a flood of fake cities cannot stall real ones
FETCH_WORKERS = 8
FETCH_BUDGET = 30.0  # seconds for all NWS requests in one run (the Lambda timeout is longer)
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
            except NwsError:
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


def run(table: Any, fetch: Callable[[str], list[dict[str, Any]]], now: int, send: Callable[..., str] = notify) -> dict[str, int]:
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

    device_cities: dict[str, list[dict[str, Any]]] = {}
    for city in cities:
        device_cities.setdefault(city["PK"], []).append(city)
    profiles = _load_profiles(table, set(device_cities) | {pk for s in open_states.values() for pk in s["sent"]})
    for pk, owned in device_cities.items():
        if pk not in profiles:  # a device that expired or was deleted: its cities go too
            for city in owned:
                table.delete_item(Key={"PK": city["PK"], "SK": city["SK"]})

    superseded: set[str] = set()
    for alert_id, entry in active.items():
        alert = entry["alert"]
        state = open_states.get(alert_id)
        if state is None:  # the index is eventually consistent: ask the table before calling an alert new
            stored = table.get_item(Key=_state_key(alert_id), ConsistentRead=True).get("Item")
            state = _plain(stored) if stored else None
        dirty = False
        if state is None:
            state, dirty = _new_state(alert), True
            # NWS issues an update as a new alert that references the old id: carry the history over, same thread.
            for ref in alert["references"]:
                old = open_states.get(ref)
                if old is not None and ref not in active:
                    state["thread"] = old["thread"]
                    state["sent"] = {**old["sent"], **state["sent"]}
                    superseded.add(ref)
        recipients: dict[str, list[str]] = {}
        for point in entry["points"]:
            for city in by_point[point]:
                recipients.setdefault(city["PK"], []).append(city["name"])
        for pk, names in recipients.items():
            profile = profiles.get(pk)
            if profile is None or not profile.get("subscription"):
                continue
            previous = state["sent"].get(pk)
            kind = decide(alert, previous, profile.get("minSeverity", DEFAULT_MIN_SEVERITY))
            if kind is None:
                continue
            outcome = send(
                table,
                profile,
                message.build(kind, alert, state["thread"], names),
                **message.delivery(alert, kind, state["thread"], now),
            )
            if outcome == "sent":
                state["sent"][pk] = {k: alert[k] for k in ("severity", "urgency", "sent", "ends")}
                stats["sent"] += 1
                dirty = True
            elif outcome == "gone":
                profile.pop("subscription", None)
        points_now = sorted(set(state["points"]) | entry["points"])
        if state["sent"] and (dirty or points_now != state["points"] or alert["ends"] != state.get("ends")):
            state["points"] = points_now
            _remember(state, alert)
            _save_state(table, state)

    for alert_id in superseded:
        table.delete_item(Key=_state_key(alert_id))
    for alert_id, state in open_states.items():
        if alert_id not in active and alert_id not in superseded:
            _close_if_gone(table, state, by_point, fetched, profiles, device_cities, now, send, stats)
    return stats


def _close_if_gone(
    table: Any,
    state: dict[str, Any],
    by_point: dict[str, list[dict[str, Any]]],
    fetched: dict[str, list[dict[str, Any]]],
    profiles: dict[str, dict[str, Any]],
    device_cities: dict[str, list[dict[str, Any]]],
    now: int,
    send: Callable[..., str],
    stats: dict[str, int],
) -> None:
    """An open alert NWS no longer lists: expired (quietly forget it) or cancelled (all clear), unless we cannot be sure."""
    watched = [p for p in state["points"] if p in by_point]
    if any(p not in fetched for p in watched):
        return  # NWS failed or was skipped for one of its points this run: do not announce an all clear on a guess
    cancelled = bool(watched) and state["ends"] > now + GRACE
    failed = False
    for pk in state["sent"] if cancelled else ():
        profile = profiles.get(pk)
        names = [c["name"] for c in device_cities.get(pk, []) if c["point"] in state["points"]]
        if profile is None or not names or not profile.get("allClear", True):
            continue
        outcome = send(
            table,
            profile,
            message.build("cancel", state, state["thread"], names),
            **message.delivery(state, "cancel", state["thread"], now),
        )
        stats["cancelled"] += outcome == "sent"
        failed = failed or outcome == "failed"
    if not failed:  # a failed push is retried next minute
        table.delete_item(Key=_state_key(state["alertId"]))
