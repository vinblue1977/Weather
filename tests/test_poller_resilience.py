"""The poller under stress: cut-off runs, retries, replaced alerts, dead subscriptions and record sizes."""

import threading
import time
from typing import Any

import pytest

from alerts import poller
from alerts.model import MAX_DEVICES, point_key
from push import notify as push_notify
from tests.support import CHICAGO, INDY, NOW, add_device, feature
from tests.test_poller import FakeNws, Pushes, run, state


@pytest.fixture
def pushes() -> Pushes:
    return Pushes()


# --- a run that is cut short never repeats what already went out -------------------------------------------------------


def test_pushes_run_in_parallel(table):
    for n in range(40):
        add_device(table, f"d{n}", cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature()])
    delivered = []
    # Every push waits for a full set of workers at the barrier, so the run can only finish if that many pushes are in
    # flight at once (a serial poller times out, the push counts as failed and the asserts below fail). No wall clock.
    meeting = threading.Barrier(poller.SEND_WORKERS, timeout=30)

    def together(table_: Any, device: dict, message: dict, **kw: Any) -> str:
        meeting.wait()
        delivered.append(device["PK"])
        return "sent"

    assert 40 % poller.SEND_WORKERS == 0  # whole rounds at the barrier
    assert poller.run(table, nws, NOW, send=together)["sent"] == 40
    assert len(set(delivered)) == 40 and len(state(table)["sent"]) == 40


def test_no_push_starts_after_the_deadline_and_the_rest_goes_next_run(table, monkeypatch):
    for n in range(64):
        add_device(table, f"d{n}", cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature()])
    delivered: list[str] = []
    # A fake clock the poller reads for its deadline: it stands still until STOP_AFTER pushes have started, then jumps
    # past the deadline. Which pushes beat the jump depends on thread timing (at most the other workers' in-flight
    # ones), but the count is always STOP_AFTER..STOP_AFTER + workers - 1, never 0 and never all 64.
    stop_after = 10
    clock = [0.0]
    lock = threading.Lock()

    class FakeTime:  # only monotonic is faked; anything else the poller may use (sleep, time) is the real one
        monotonic = staticmethod(lambda: clock[0])

        def __getattr__(self, name: str) -> Any:
            return getattr(time, name)

    monkeypatch.setattr(poller, "time", FakeTime())

    def counting(table_: Any, device: dict, message: dict, **kw: Any) -> str:
        with lock:
            delivered.append(device["PK"])
            if len(delivered) >= stop_after:
                clock[0] = 100.0  # past the deadline of 50
        return "sent"

    first = poller.run(table, nws, NOW, send=counting, deadline=50.0)
    assert stop_after <= first["sent"] < stop_after + poller.SEND_WORKERS
    assert len(delivered) == first["sent"]  # nothing started after the deadline
    assert len(state(table)["sent"]) == first["sent"]  # exactly what went out is recorded
    clock[0] = 0.0  # next run: the deadline is far away again

    def plain(table_: Any, device: dict, message: dict, **kw: Any) -> str:
        with lock:
            delivered.append(device["PK"])
        return "sent"

    poller.run(table, nws, NOW + 60, send=plain, deadline=50.0)
    assert sorted(delivered) == sorted(set(delivered)) and len(delivered) == 64  # nobody got it twice
    assert len(state(table)["sent"]) == 64


def test_the_default_deadline_is_the_send_window(table, monkeypatch):
    add_device(table, cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature()])
    monkeypatch.setattr(poller, "SEND_WINDOW", -1.0)  # a window that is already over when the run starts
    assert poller.run(table, nws, NOW, send=lambda *a, **k: "sent")["sent"] == 0
    monkeypatch.setattr(poller, "SEND_WINDOW", 60.0)
    assert poller.run(table, nws, NOW + 60, send=lambda *a, **k: "sent")["sent"] == 1


def test_state_is_saved_after_each_alert_not_at_the_end(table):
    add_device(table, cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature("urn:oid:A1"), feature("urn:oid:A2")])
    calls = []

    def crashing(table_: Any, device: dict, message: dict, **kw: Any) -> str:
        calls.append(message["title"])
        if len(calls) == 2:
            raise SystemExit  # the Lambda is killed during the second alert's push
        return "sent"

    with pytest.raises(SystemExit):
        poller.run(table, nws, NOW, send=crashing)
    assert [state(table, i) is not None for i in ("urn:oid:A1", "urn:oid:A2")].count(True) == 1


def test_a_buggy_send_does_not_lose_the_others(table):
    first = add_device(table, "a", cities=[("Indianapolis", INDY)])
    add_device(table, "b", cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature()])

    def flaky(table_: Any, device: dict, message: dict, **kw: Any) -> str:
        if device["PK"] == first:
            raise RuntimeError("boom")
        return "sent"

    assert poller.run(table, nws, NOW, send=flaky)["sent"] == 1
    assert first not in state(table)["sent"]


# --- an all clear that fails is retried for the failed devices only ----------------------------------------------------


def test_failed_all_clear_is_retried_only_for_the_devices_that_failed(table, pushes):
    keys = [add_device(table, f"d{n}", cities=[("Indianapolis", INDY)]) for n in range(3)]
    nws = FakeNws()
    nws.set(INDY, [feature()])
    run(table, nws, pushes)
    nws.set(INDY, [])
    pushes.outcomes[keys[1]] = "failed"
    run(table, nws, pushes, NOW + 600)
    assert pushes.kinds().count("cancel") == 2 and set(state(table)["sent"]) == {keys[1]}
    pushes.sent.clear()
    pushes.outcomes.clear()
    run(table, nws, pushes, NOW + 660)
    assert [m["pk"] for m in pushes.sent] == [keys[1]] and state(table) is None
    run(table, nws, pushes, NOW + 720)
    assert len(pushes.sent) == 1


def test_a_cancel_cut_off_by_the_deadline_waits_for_the_next_run(table, pushes):
    add_device(table, cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature()])
    run(table, nws, pushes)
    nws.set(INDY, [])
    poller.run(table, nws, NOW + 600, send=pushes, deadline=time.monotonic() - 1)
    assert pushes.kinds() == ["new"] and state(table) is not None
    run(table, nws, pushes, NOW + 660)
    assert pushes.kinds() == ["new", "cancel"] and state(table) is None


# --- replaced alerts never produce a false all clear -------------------------------------------------------------------


def test_replacement_listed_together_with_the_original_is_one_alert(table, pushes):
    add_device(table, cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature("urn:oid:A"), feature("urn:oid:B", sent=NOW + 30, references=["urn:oid:A"])])
    run(table, nws, pushes)
    assert pushes.kinds() == ["new"]  # not "new" twice
    assert state(table, "urn:oid:A") is None and state(table, "urn:oid:B")["thread"] == "urn:oid:B"
    nws.set(INDY, [feature("urn:oid:B", sent=NOW + 30, references=["urn:oid:A"])])
    run(table, nws, pushes, NOW + 60)
    assert pushes.kinds() == ["new"]


def test_replacement_listed_with_an_already_announced_original(table, pushes):
    add_device(table, cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature("urn:oid:A", severity="Severe", urgency="Expected")])
    run(table, nws, pushes)
    both = [
        feature("urn:oid:A", severity="Severe", urgency="Expected"),
        feature("urn:oid:B", severity="Severe", urgency="Expected", sent=NOW + 30, ends=NOW + 7200, references=["urn:oid:A"]),
    ]
    nws.set(INDY, both)
    run(table, nws, pushes, NOW + 60)
    assert pushes.kinds() == ["new", "update"] and pushes.sent[0]["tag"] == pushes.sent[1]["tag"]
    assert state(table, "urn:oid:A") is None and state(table, "urn:oid:B")["thread"] == "urn:oid:A"
    nws.set(INDY, [both[1]])
    run(table, nws, pushes, NOW + 120)
    assert pushes.kinds() == ["new", "update"]  # no all clear for A


def test_a_chain_of_replacements_in_one_run(table, pushes):
    add_device(table, cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature("urn:oid:A", severity="Severe", urgency="Expected")])
    run(table, nws, pushes)
    nws.set(
        INDY,
        [
            feature("urn:oid:B", severity="Severe", urgency="Expected", sent=NOW + 30, references=["urn:oid:A"]),
            feature("urn:oid:C", severity="Severe", urgency="Expected", sent=NOW + 60, ends=NOW + 9000, references=["urn:oid:B"]),
        ],
    )
    run(table, nws, pushes, NOW + 90)
    assert pushes.kinds() == ["new", "update"] and state(table, "urn:oid:A") is None and state(table, "urn:oid:C") is not None


def test_a_replacement_whose_push_failed_is_retried_on_the_same_thread(table, pushes):
    pk = add_device(table, cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature("urn:oid:A", severity="Severe", urgency="Expected")])
    run(table, nws, pushes)
    nws.set(
        INDY,
        [feature("urn:oid:B", severity="Severe", urgency="Expected", sent=NOW + 30, ends=NOW + 7200, references=["urn:oid:A"])],
    )
    pushes.outcomes[pk] = "failed"
    run(table, nws, pushes, NOW + 60)
    # The record moves to the replacement (with what was sent for the original); the update is retried, and no all clear
    assert pushes.kinds() == ["new"] and state(table, "urn:oid:B")["thread"] == "urn:oid:A"
    pushes.outcomes.clear()
    run(table, nws, pushes, NOW + 120)
    assert pushes.kinds() == ["new", "update"] and state(table, "urn:oid:A") is None


def test_no_all_clear_while_a_point_of_the_alert_was_not_polled_this_run(table, pushes, monkeypatch):
    add_device(table, cities=[("Indianapolis", INDY), ("Chicago", CHICAGO)])
    nws = FakeNws()
    nws.set(INDY, [feature()])
    nws.set(CHICAGO, [feature()])
    run(table, nws, pushes)
    monkeypatch.setattr(poller, "MAX_POINTS", 1)
    nws.set(INDY, [])
    nws.set(CHICAGO, [feature("urn:oid:B", references=["urn:oid:A1"])])
    for minute in (1, 2):  # whichever single point is polled, the other one is unknown
        run(table, nws, pushes, NOW + 600 + 60 * minute)
    assert "cancel" not in pushes.kinds()
    assert (state(table) is None) != (state(table, "urn:oid:B") is None)  # the record is held by exactly one of the two


def test_a_stale_index_entry_does_not_cause_an_all_clear(table, pushes, monkeypatch):
    add_device(table, cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature()])
    run(table, nws, pushes)
    nws.set(INDY, [])
    real = poller._query_index

    def stale(table_: Any, kind: str) -> list:
        items = real(table_, kind)
        if kind == "ALERTS":  # the alert is closed by someone else after the index was read
            table_.delete_item(Key={"PK": "ALERT#urn:oid:A1", "SK": "STATE"})
        return items

    monkeypatch.setattr(poller, "_query_index", stale)
    assert run(table, nws, pushes, NOW + 600)["cancelled"] == 0 and pushes.kinds() == ["new"]


# --- a bad point, a dead subscription -----------------------------------------------------------------------------------


@pytest.mark.parametrize("error", [AttributeError("x"), ValueError("x"), TypeError("x")])
def test_an_odd_failure_on_one_point_only_fails_that_point(table, pushes, error):
    add_device(table, cities=[("Indianapolis", INDY), ("Chicago", CHICAGO)])
    nws = FakeNws()
    nws.set(INDY, [feature()])
    nws.set(CHICAGO, error)
    stats = run(table, nws, pushes)
    assert stats["failed"] == 1 and stats["sent"] == 1


def test_a_subscription_the_push_service_keeps_refusing_is_dropped_after_five_tries(table, pushes):
    pk = add_device(table, cities=[("Indianapolis", INDY)])
    pushes.outcomes[pk] = "rejected"
    nws = FakeNws()
    nws.set(INDY, [feature()])
    attempts = []
    send = lambda *a, **k: attempts.append(1) or "rejected"  # noqa: E731
    for minute in range(7):
        poller.run(table, nws, NOW + 60 * minute, send=send)
    profile = table.get_item(Key={"PK": pk, "SK": "PROFILE"})["Item"]
    assert len(attempts) == 5 and "subscription" not in profile and "pushFailures" not in profile
    assert profile["SK"] == "PROFILE" and table.get_item(Key={"PK": pk, "SK": "PROFILE"})["Item"]["ttl"]
    assert table.query(
        KeyConditionExpression="PK = :p AND begins_with(SK, :c)", ExpressionAttributeValues={":p": pk, ":c": "CITY#"}
    )["Items"]


def test_one_success_resets_the_failure_count(table, pushes):
    pk = add_device(table, cities=[("Indianapolis", INDY)])
    nws = FakeNws()
    nws.set(INDY, [feature()])
    for minute in range(3):
        poller.run(table, nws, NOW + 60 * minute, send=lambda *a, **k: "rejected")
    assert table.get_item(Key={"PK": pk, "SK": "PROFILE"})["Item"]["pushFailures"] == 3
    run(table, nws, pushes, NOW + 300)
    assert "pushFailures" not in table.get_item(Key={"PK": pk, "SK": "PROFILE"})["Item"]


def test_refusal_of_a_device_deleted_meanwhile_is_harmless(table):
    pk = add_device(table, cities=[("Indianapolis", INDY)])
    profile = table.get_item(Key={"PK": pk, "SK": "PROFILE"})["Item"]
    table.delete_item(Key={"PK": pk, "SK": "PROFILE"})
    poller._record(table, profile, "rejected")
    assert table.get_item(Key={"PK": pk, "SK": "PROFILE"}).get("Item") is None


def test_notify_tells_permanent_refusals_from_temporary_trouble(table, monkeypatch):
    pk = add_device(table, "dev")
    device = table.get_item(Key={"PK": pk, "SK": "PROFILE"})["Item"]
    monkeypatch.setattr(push_notify, "_private_key", lambda: "unused")

    def failing(error: Exception):
        def send(*a: Any, **k: Any) -> None:
            raise error

        return send

    def http(code: int) -> Exception:
        return push_notify.urllib.error.HTTPError("https://web.push.apple.com/x", code, "x", {}, None)  # pyright: ignore[reportArgumentType]

    for error, expected in [
        (http(400), "rejected"),
        (http(403), "rejected"),
        (http(413), "rejected"),
        (http(302), "rejected"),
        (ValueError("Not a known push service"), "rejected"),
        (http(429), "failed"),
        (http(500), "failed"),
        (http(503), "failed"),
        (TimeoutError(), "failed"),
    ]:
        monkeypatch.setattr(push_notify, "send", failing(error))
        assert push_notify.notify(table, device, {}) == expected, error


# --- record size ---------------------------------------------------------------------------------------------------------


def test_the_busiest_alert_record_stays_far_below_the_dynamodb_limit(table):
    devices = {
        f"DEVICE#{n:064x}": {"severity": "Extreme", "urgency": "Immediate", "sent": NOW, "ends": NOW + 3600}
        for n in range(MAX_DEVICES)
    }
    item = {
        "PK": "ALERT#urn:oid:2.49.0.1.840.0.2027.01.15.02.05.00.001.1",
        "SK": "STATE",
        "alertId": "urn:oid:2.49.0.1.840.0.2027.01.15.02.05.00.001.1",
        "thread": "urn:oid:2.49.0.1.840.0.2027.01.15.02.05.00.001.1",
        "sent": devices,
        "points": [point_key(*INDY)] * 10,
        "event": "Tornado Warning",
        "area": "x" * 160,
        "gsi1pk": "ALERTS",
        "gsi1sk": "x" * 60,
    }
    from boto3.dynamodb.types import TypeSerializer

    size = len(str(TypeSerializer().serialize(item)))
    assert size < 400_000 / 3, size  # generous: the serialized text is bigger than DynamoDB's own item size
    table.put_item(Item=item)  # and the fake table takes it
