"""The alert poller against a fake table and fake NWS: new, upgrade, update, cancel, duplicate, expired, filtering, dedupe."""

import logging
import threading
import types
import urllib.error
from typing import Any

import pytest

from alerts import handler as poll_handler
from alerts import nws as nws_client
from alerts import poller
from alerts.model import point_key
from alerts.nws import NwsError
from push import notify as push_notify
from push import webpush
from tests.support import CHICAGO, DENVER, INDY, NOW, add_device, feature


class FakeNws:
    """point -> features (or an exception to raise); counts the requests."""

    def __init__(self) -> None:
        self.by_point: dict[str, Any] = {}
        self.calls: list[str] = []

    def set(self, point: tuple[float, float], value: Any) -> None:
        self.by_point[point_key(*point)] = value

    def __call__(self, point: str) -> list[dict[str, Any]]:
        self.calls.append(point)
        value = self.by_point.get(point, [])
        if isinstance(value, Exception):
            raise value
        return value


class Pushes:
    """Records what would be sent; `outcome` decides what the push service answered, per device key."""

    def __init__(self) -> None:
        self.sent: list[dict[str, Any]] = []
        self.outcomes: dict[str, str] = {}

    def __call__(self, table: Any, device: dict[str, Any], message: dict[str, Any], **delivery: Any) -> str:
        outcome = self.outcomes.get(device["PK"], "sent")
        if outcome == "sent":
            self.sent.append({"pk": device["PK"], **message, "delivery": delivery})
        return outcome

    def kinds(self) -> list[str]:
        return [m["kind"] for m in self.sent]


def run(table: Any, nws: FakeNws, pushes: Pushes, now: int = NOW) -> dict[str, int]:
    return poller.run(table, nws, now, send=pushes)


def state(table: Any, alert_id: str = "urn:oid:A1") -> Any:
    return table.get_item(Key={"PK": f"ALERT#{alert_id}", "SK": "STATE"}).get("Item")


@pytest.fixture
def pushes() -> Pushes:
    return Pushes()


def test_new_alert_is_pushed_once_with_serious_wording(table, pushes):
    pk = add_device(table, cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature()])
    stats = run(table, nws, pushes)
    assert stats["sent"] == 1 and pushes.kinds() == ["new"]
    message = pushes.sent[0]
    assert message["title"] == "Tornado Warning for Indianapolis"
    assert message["body"].startswith("Extreme, Immediate. Marion, IN. In effect until ")
    assert message["delivery"]["urgency"] == "high" and message["delivery"]["ttl"] == 3600
    saved = state(table)
    assert saved and set(saved["sent"]) == {pk} and saved["points"] == [point_key(*INDY)]
    assert saved["ttl"] > NOW


def test_same_alert_next_minute_is_a_duplicate(table, pushes):
    add_device(table, cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature()])
    run(table, nws, pushes)
    assert run(table, nws, pushes, NOW + 60)["sent"] == 0
    assert pushes.kinds() == ["new"]


def test_upgrade_in_severity_replaces_the_notification(table, pushes):
    add_device(table, cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature(severity="Severe", urgency="Expected", event="Severe Thunderstorm Warning")])
    run(table, nws, pushes)
    nws.set(INDY, [feature(severity="Extreme", urgency="Expected", event="Severe Thunderstorm Warning")])
    run(table, nws, pushes, NOW + 60)
    assert pushes.kinds() == ["new", "upgrade"]
    first, second = pushes.sent
    assert first["tag"] == second["tag"] and first["delivery"]["topic"] == second["delivery"]["topic"]
    assert second["title"].startswith("Upgraded: ")
    assert first["delivery"]["urgency"] == "normal" and second["delivery"]["urgency"] == "high"


def test_upgrade_in_urgency_alone_counts(table, pushes):
    add_device(table, cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature(severity="Severe", urgency="Expected")])
    run(table, nws, pushes)
    nws.set(INDY, [feature(severity="Severe", urgency="Immediate")])
    run(table, nws, pushes, NOW + 60)
    assert pushes.kinds() == ["new", "upgrade"]


def test_extension_is_an_update(table, pushes):
    add_device(table, cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature(severity="Severe", urgency="Expected")])
    run(table, nws, pushes)
    nws.set(INDY, [feature(severity="Severe", urgency="Expected", ends=NOW + 7200, sent=NOW + 30)])
    run(table, nws, pushes, NOW + 60)
    assert pushes.kinds() == ["new", "update"]
    assert state(table)["ends"] == NOW + 7200


def test_nws_update_is_a_new_id_that_references_the_old_one(table, pushes):
    """NWS issues an update as a new alert and drops the old id: same notification tag, no false all clear."""
    add_device(table, cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature("urn:oid:A1", severity="Severe", urgency="Expected")])
    run(table, nws, pushes)
    nws.set(
        INDY,
        [feature("urn:oid:A2", severity="Severe", urgency="Expected", sent=NOW + 30, ends=NOW + 7200, references=["urn:oid:A1"])],
    )
    run(table, nws, pushes, NOW + 60)
    assert pushes.kinds() == ["new", "update"]
    assert pushes.sent[0]["tag"] == pushes.sent[1]["tag"]
    assert state(table, "urn:oid:A1") is None and state(table, "urn:oid:A2")["thread"] == "urn:oid:A1"
    # and the next minute the old one's absence is not a cancellation
    run(table, nws, pushes, NOW + 120)
    assert pushes.kinds() == ["new", "update"]


def test_cancelled_alert_sends_all_clear_and_is_forgotten(table, pushes):
    add_device(table, cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature()])
    run(table, nws, pushes)
    nws.set(INDY, [])
    stats = run(table, nws, pushes, NOW + 600)  # an hour of the warning was left
    assert stats["cancelled"] == 1 and pushes.kinds() == ["new", "cancel"]
    clear = pushes.sent[1]
    assert clear["title"] == "All clear: Tornado Warning for Indianapolis"
    assert clear["tag"] == pushes.sent[0]["tag"] and clear["delivery"]["urgency"] == "normal"
    assert state(table) is None
    run(table, nws, pushes, NOW + 660)
    assert pushes.kinds() == ["new", "cancel"]


def test_all_clear_can_be_turned_off(table, pushes):
    add_device(table, cities=[("Indianapolis", INDY)], all_clear=False)
    nws = FakeNws()
    nws.set(INDY, [feature()])
    run(table, nws, pushes)
    nws.set(INDY, [])
    run(table, nws, pushes, NOW + 600)
    assert pushes.kinds() == ["new"] and state(table) is None


def test_expired_alert_ends_quietly(table, pushes):
    add_device(table, cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature(ends=NOW + 600)])
    run(table, nws, pushes)
    nws.set(INDY, [])
    run(table, nws, pushes, NOW + 600 - 30)  # vanished within the grace of its end time: it expired
    assert pushes.kinds() == ["new"] and state(table) is None
    nws.set(INDY, [feature(ends=NOW - 5)])  # still listed, but over
    assert run(table, nws, pushes, NOW)["sent"] == 0


def test_nws_failure_never_looks_like_an_all_clear(table, pushes):
    add_device(table, cities=[("Indianapolis", INDY), ("Chicago", CHICAGO)])
    nws = FakeNws()
    nws.set(INDY, [feature()])
    run(table, nws, pushes)
    nws.set(INDY, NwsError("down"))  # Chicago still answers, so the run itself succeeds
    stats = run(table, nws, pushes, NOW + 600)
    assert stats["failed"] == 1 and stats["cancelled"] == 0 and state(table) is not None


def test_run_fails_when_nws_fails_everywhere(table, pushes):
    add_device(table, cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, NwsError("down"))
    with pytest.raises(NwsError):
        run(table, nws, pushes)  # the Lambda fails, which is what the alarm watches


def test_run_fails_only_after_every_point_used_its_retries(table, pushes, monkeypatch):
    add_device(table, cities=[("Indianapolis", INDY), ("Chicago", CHICAGO)])
    requests: list[str] = []

    def urlopen(request: Any, timeout: float) -> Any:
        requests.append(request.full_url)
        raise urllib.error.HTTPError(request.full_url, 503, "down", {}, None)  # pyright: ignore[reportArgumentType]

    monkeypatch.setattr(nws_client.urllib.request, "urlopen", urlopen)
    monkeypatch.setattr(nws_client, "time", types.SimpleNamespace(monotonic=lambda: 0.0, sleep=lambda s: None))
    with pytest.raises(NwsError, match="every point"):
        poller.run(table, nws_client.fetch_point, NOW, send=pushes)
    assert len(requests) == 2 * nws_client.MAX_ATTEMPTS  # both points were retried before the run gave up


def test_alert_with_nobody_notified_leaves_no_record(table, pushes):
    add_device(table, cities=[("Indianapolis", INDY)], min_severity="Extreme")
    nws = FakeNws()
    nws.set(INDY, [feature(severity="Severe")])
    assert run(table, nws, pushes)["sent"] == 0 and state(table) is None


@pytest.mark.parametrize(
    "threshold, severity, pushed",
    [
        (None, "Moderate", False),  # default is Severe and up
        (None, "Severe", True),
        ("Moderate", "Moderate", True),
        ("Moderate", "Minor", False),
        ("Minor", "Minor", True),  # e.g. a Dense Fog Advisory
        ("Minor", "Unknown", False),
        ("Severe", "Unknown", False),
        ("Extreme", "Severe", False),
        ("Extreme", "Extreme", True),
    ],
)
def test_severity_threshold_per_device(table, pushes, threshold, severity, pushed):
    add_device(table, cities=[("Indianapolis", INDY)], min_severity=threshold)
    nws = FakeNws()
    nws.set(INDY, [feature(severity=severity, urgency="Expected")])
    run(table, nws, pushes)
    assert bool(pushes.sent) is pushed


def test_each_device_uses_its_own_threshold(table, pushes):
    calm = add_device(table, "calm", cities=[("Indianapolis", INDY)], min_severity="Extreme")
    wary = add_device(table, "wary", cities=[("Indianapolis", INDY)], min_severity="Moderate")
    nws = FakeNws()
    nws.set(INDY, [feature(severity="Moderate", urgency="Expected")])
    run(table, nws, pushes)
    assert [m["pk"] for m in pushes.sent] == [wary] and calm not in state(table)["sent"]


def test_cities_with_alerts_off_and_devices_without_push_are_skipped(table, pushes):
    add_device(table, "muted", cities=[("Indianapolis", INDY)], alerts=False)
    add_device(table, "nopush", cities=[("Indianapolis", INDY)], subscribed=False)
    nws = FakeNws()
    nws.set(INDY, [feature()])
    run(table, nws, pushes)
    assert pushes.sent == [] and nws.calls == [point_key(*INDY)]  # the muted city is not even queried


def test_nws_is_queried_once_per_point_for_all_devices(table, pushes):
    for n in range(3):
        add_device(table, f"device-{n}", cities=[("Indianapolis", INDY), ("Chicago", CHICAGO)])
    add_device(table, "other", cities=[("Denver", DENVER), ("Indy again", (39.76841, -86.15809))])  # rounds to INDY
    nws = FakeNws()
    nws.set(INDY, [feature()])
    stats = run(table, nws, pushes)
    assert sorted(nws.calls) == sorted(point_key(*p) for p in (INDY, CHICAGO, DENVER)) and stats["points"] == 3
    assert len(pushes.sent) == 4 and len({m["pk"] for m in pushes.sent}) == 4
    assert len(state(table)["sent"]) == 4


def test_several_cities_of_one_device_make_one_notification(table, pushes):
    add_device(table, cities=[("Carmel", (39.9784, -86.118)), ("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set((39.9784, -86.118), [feature()])
    nws.set(INDY, [feature()])
    run(table, nws, pushes)
    assert len(pushes.sent) == 1 and pushes.sent[0]["title"] == "Tornado Warning for Carmel, Indianapolis"


def test_a_failed_push_is_retried_next_minute(table, pushes):
    pk = add_device(table, cities=[("Indianapolis", INDY)])
    other = add_device(table, "other", cities=[("Indianapolis", INDY)])
    pushes.outcomes[pk] = "failed"
    nws = FakeNws()
    nws.set(INDY, [feature()])
    run(table, nws, pushes)
    assert [m["pk"] for m in pushes.sent] == [other]  # one bad device does not stop the others
    pushes.outcomes.clear()
    run(table, nws, pushes, NOW + 60)
    assert [m["pk"] for m in pushes.sent] == [other, pk]


def test_gone_subscription_is_removed_but_cities_stay(table, monkeypatch):
    pk = add_device(table, cities=[("Indianapolis", INDY)])
    monkeypatch.setattr(push_notify, "_private_key", lambda: "unused")

    def gone(*args: Any, **kwargs: Any) -> None:
        raise webpush.Gone("https://web.push.apple.com/device-1")

    monkeypatch.setattr(push_notify, "send", gone)
    nws = FakeNws()
    nws.set(INDY, [feature()])
    poller.run(table, nws, NOW)  # the real notify
    profile = table.get_item(Key={"PK": pk, "SK": "PROFILE"})["Item"]
    assert "subscription" not in profile
    assert (
        len(
            table.query(
                KeyConditionExpression="PK = :p AND begins_with(SK, :c)", ExpressionAttributeValues={":p": pk, ":c": "CITY#"}
            )["Items"]
        )
        == 1
    )
    assert state(table) is None  # nobody was reached, so nothing is recorded


def test_devices_that_expired_lose_their_cities(table, pushes):
    pk = add_device(table, cities=[("Indianapolis", INDY)])
    table.delete_item(Key={"PK": pk, "SK": "PROFILE"})  # TTL removed the profile
    nws = FakeNws()
    nws.set(INDY, [feature()])
    run(table, nws, pushes)
    assert pushes.sent == []
    assert table.query(KeyConditionExpression="PK = :p", ExpressionAttributeValues={":p": pk})["Items"] == []


def test_alert_the_index_has_not_caught_up_on_is_not_sent_twice(table, pushes):
    add_device(table, cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature()])
    run(table, nws, pushes)
    for attr in ("gsi1pk", "gsi1sk"):  # as if the index were behind
        table.update_item(Key={"PK": "ALERT#urn:oid:A1", "SK": "STATE"}, UpdateExpression=f"REMOVE {attr}")
    run(table, nws, pushes, NOW + 60)
    assert pushes.kinds() == ["new"]


def test_test_and_cancel_messages_from_nws_are_ignored(table, pushes):
    add_device(table, cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature("urn:oid:T", status="Test"), feature("urn:oid:C", messageType="Cancel"), {"properties": {}}])
    assert run(table, nws, pushes)["sent"] == 0


def test_too_many_points_are_polled_in_rotation(table, pushes, monkeypatch):
    monkeypatch.setattr(poller, "MAX_POINTS", 2)
    add_device(table, cities=[("Indianapolis", INDY), ("Chicago", CHICAGO), ("Denver", DENVER)])
    seen: set[str] = set()
    for minute in range(3):
        nws = FakeNws()
        run(table, nws, pushes, NOW + 60 * minute)
        assert len(nws.calls) == 2
        seen |= set(nws.calls)
    assert len(seen) == 3


def test_slow_nws_does_not_hold_up_the_run(table, pushes, monkeypatch):
    monkeypatch.setattr(poller, "FETCH_BUDGET", 1.0)
    add_device(table, cities=[("Indianapolis", INDY), ("Chicago", CHICAGO)])
    stuck = threading.Event()  # Chicago's fetch hangs until the test lets go, so it can never beat the budget
    chicago_returned = []

    def slow(point: str) -> list[dict[str, Any]]:
        if point == point_key(*CHICAGO):
            stuck.wait(5)  # a poller that waited for this fetch would see it return and fail the assert below
            chicago_returned.append(True)
        return [feature()] if point == point_key(*INDY) else []

    try:
        stats = poller.run(table, slow, NOW, send=pushes)
        assert not chicago_returned and stats["sent"] == 1  # the run finished while Chicago was still hanging
    finally:
        stuck.set()


def test_no_cities_means_nothing_to_do(table, pushes):
    assert run(table, FakeNws(), pushes) == {"points": 0, "failed": 0, "sent": 0, "cancelled": 0}


def test_many_devices_are_loaded_in_batches(table, pushes):
    for n in range(105):
        add_device(table, f"d{n}", cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature()])
    assert run(table, nws, pushes)["sent"] == 105


def test_decide_never_downgrades_or_repeats():
    alert = {"severity": "Severe", "urgency": "Expected", "sent": 100, "ends": 200}
    old = {"severity": "Extreme", "urgency": "Immediate", "sent": 100, "ends": 200}
    assert poller.decide(alert, old, "Severe") is None
    assert poller.decide(alert, None, "Severe") == "new"
    assert poller.decide(alert, None, "Extreme") is None


def test_handler_runs_the_poller_and_logs_only_when_something_happened(table, monkeypatch, caplog):
    add_device(table, cities=[("Indianapolis", INDY)])
    monkeypatch.setattr(push_notify, "_private_key", lambda: "unused")
    monkeypatch.setattr(push_notify, "send", lambda *a, **k: None)
    monkeypatch.setattr(poll_handler.nws, "fetch_point", lambda point: [])
    monkeypatch.setattr(poll_handler.time, "time", lambda: NOW)
    with caplog.at_level(logging.INFO):
        assert poll_handler.handler({}, None)["sent"] == 0
        assert "poll:" not in caplog.text
        monkeypatch.setattr(poll_handler.nws, "fetch_point", lambda point: [feature()])
        assert poll_handler.handler({}, None)["sent"] == 1
    assert "poll: points=1 failed=0 sent=1 cancelled=0" in caplog.text
    assert "web.push" not in caplog.text and "device" not in caplog.text.lower()


def test_a_deleted_device_is_removed_from_the_alert_records(table, pushes):
    gone = add_device(table, "device-1", cities=[("Indianapolis", INDY)])
    stays = add_device(table, "device-2", cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature()])
    run(table, nws, pushes)
    for item in table.query(KeyConditionExpression="PK = :p", ExpressionAttributeValues={":p": gone})["Items"]:
        table.delete_item(Key={"PK": item["PK"], "SK": item["SK"]})  # deleted, but a run in progress wrote the record back
    run(table, nws, pushes, NOW + 60)
    assert set(state(table)["sent"]) == {stays}


def test_a_failing_cleanup_neither_delays_nor_stops_warnings(table, pushes, monkeypatch, caplog):
    gone = add_device(table, "device-1", cities=[("Indianapolis", INDY)])
    stays = add_device(table, "device-2", cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature()])
    run(table, nws, pushes)
    table.delete_item(Key={"PK": gone, "SK": "PROFILE"})
    sent_before_cleanup: list[int] = []

    def throttled(*args: Any) -> None:
        sent_before_cleanup.append(len(pushes.sent))
        raise RuntimeError("throttled")

    monkeypatch.setattr(poller, "forget_sent", throttled)
    nws.set(INDY, [feature(), feature("urn:oid:B2", event="Flash Flood Warning")])
    assert run(table, nws, pushes, NOW + 60)["sent"] == 1
    assert sent_before_cleanup == [3] and pushes.sent[-1]["pk"] == stays
    assert "cleanup failed: RuntimeError" in caplog.text
