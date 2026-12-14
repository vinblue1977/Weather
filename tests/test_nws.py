"""The NWS client (retries, tolerance) and the alert parser, on a recorded-shape payload and made-up variations."""

import json
import types
import urllib.error
from pathlib import Path
from typing import Any

import pytest

from alerts import message, nws
from tests.support import NOW, feature

FIXTURE = json.loads((Path(__file__).parent / "fixtures" / "nws" / "tornado_warning.json").read_text())


class Response:
    def __init__(self, body: bytes) -> None:
        self.body = body

    def __enter__(self) -> Response:
        return self

    def __exit__(self, *exc: object) -> None:
        return None

    def read(self, limit: int = -1) -> bytes:
        return self.body


def http_error(code: int, headers: dict[str, str] | None = None) -> urllib.error.HTTPError:
    return urllib.error.HTTPError("https://api.weather.gov", code, "x", headers or {}, None)  # pyright: ignore[reportArgumentType]


@pytest.fixture
def web(monkeypatch: pytest.MonkeyPatch):
    """Script the responses of urlopen; records the requests and the sleeps."""
    script: list[Any] = []
    seen: list[Any] = []
    sleeps: list[float] = []

    clock = [0.0]  # a fake clock: sleeping, and a request that runs out its timeout, move it

    def urlopen(request: Any, timeout: float) -> Response:
        seen.append((request, timeout))
        if script and isinstance(script[0], BaseException) and isinstance(script[0], TimeoutError):
            clock[0] += timeout  # a timeout takes the whole timeout
        step = script.pop(0)
        if isinstance(step, BaseException):
            raise step
        return Response(step if isinstance(step, bytes) else json.dumps(step).encode())

    monkeypatch.setattr(nws.urllib.request, "urlopen", urlopen)

    def sleep(seconds: float) -> None:
        sleeps.append(seconds)
        clock[0] += seconds

    monkeypatch.setattr(nws, "time", types.SimpleNamespace(monotonic=lambda: clock[0], sleep=sleep, time=lambda: 1_000_000.0))
    monkeypatch.setattr(nws.random, "random", lambda: 1.0)  # no jitter reduction: delays are the full backoff
    return script, seen, sleeps


def test_request_identifies_the_app_without_personal_details(web):
    script, seen, _ = web
    script.append(FIXTURE)
    assert len(nws.fetch_point("39.7684,-86.1581")) == 2
    request, timeout = seen[0]
    assert request.full_url == "https://api.weather.gov/alerts/active?point=39.7684,-86.1581"
    assert request.get_header("User-agent") == nws.USER_AGENT and "github.com/vinblue1977/Weather" in nws.USER_AGENT
    assert "@" not in nws.USER_AGENT and timeout == nws.TIMEOUT


def test_transient_errors_are_retried_with_backoff(web):
    script, seen, sleeps = web
    script += [http_error(503), TimeoutError(), FIXTURE]
    assert len(nws.fetch_point("1,2")) == 2
    assert len(seen) == 3 and sleeps == [0.5, 1.0]


def test_jitter_stays_between_half_and_full_backoff(web, monkeypatch):
    script, _, sleeps = web
    monkeypatch.setattr(nws.random, "random", lambda: 0.0)
    script += [http_error(503), FIXTURE]
    nws.fetch_point("1,2")
    assert sleeps == [0.25]


def test_retry_after_under_the_cap_is_honoured(web):
    script, seen, sleeps = web
    script += [http_error(429, {"Retry-After": "3"}), FIXTURE]
    nws.fetch_point("1,2")
    assert sleeps == [3.0] and len(seen) == 2


def test_retry_after_over_the_cap_fails_the_point_without_more_requests(web):
    script, seen, sleeps = web
    script += [http_error(503, {"Retry-After": "120"}), FIXTURE]
    with pytest.raises(nws.NwsError):
        nws.fetch_point("1,2")
    assert len(seen) == 1 and sleeps == []


def test_an_http_date_retry_after_is_counted_from_now(web):
    script, _, sleeps = web
    # 3 s after the fake wall clock (1_000_000 = Mon, 12 Jan 1970 13:46:40 GMT)
    script += [http_error(503, {"Retry-After": "Mon, 12 Jan 1970 13:46:43 GMT"}), FIXTURE]
    nws.fetch_point("1,2")
    assert sleeps == [3.0]


def test_an_http_date_far_ahead_fails_the_point_at_once(web):
    script, seen, _ = web
    script += [http_error(503, {"Retry-After": "Mon, 12 Jan 1970 14:46:40 GMT"}), FIXTURE]
    with pytest.raises(nws.NwsError, match="HTTP 503"):
        nws.fetch_point("1,2")
    assert len(seen) == 1


def test_an_unreadable_retry_after_falls_back_to_backoff(web):
    script, _, sleeps = web
    script += [http_error(503, {"Retry-After": "soon"}), FIXTURE]
    nws.fetch_point("1,2")
    assert sleeps == [0.5]


def test_the_failure_names_the_status_and_is_logged_once(web, caplog):
    script, _, _ = web
    script += [http_error(503, {"Retry-After": "120"})]
    with caplog.at_level("WARNING", logger="alerts.nws"), pytest.raises(nws.NwsError, match="HTTP 503"):
        nws.fetch_point("39.7684,-86.1581")
    assert len(caplog.records) == 1 and "HTTP 503" in caplog.text and "39.7684" not in caplog.text


def test_the_total_time_of_one_point_is_budgeted(web, monkeypatch):
    script, seen, sleeps = web
    monkeypatch.setattr(nws, "POINT_BUDGET", 2.0)  # backoff 0.5 fits; the next wait (1.0) plus a request would not
    script += [http_error(503)] * 3
    with pytest.raises(nws.NwsError):
        nws.fetch_point("1,2")
    assert len(seen) == 2 and sleeps == [0.5]
    assert sum(sleeps) < nws.POINT_BUDGET


def test_worst_case_stays_within_the_point_budget(web):
    script, seen, sleeps = web
    script += [TimeoutError()] * 3  # every request runs out its whole timeout
    with pytest.raises(nws.NwsError):
        nws.fetch_point("1,2")
    elapsed = sum(sleeps) + sum(timeout for _, timeout in seen)  # the fake clock advanced by exactly these
    assert len(seen) == nws.MAX_ATTEMPTS and elapsed <= nws.POINT_BUDGET < 45


def test_a_request_never_starts_with_a_non_positive_timeout(web, monkeypatch):
    script, seen, _ = web
    monkeypatch.setattr(nws, "POINT_BUDGET", 6.0)
    script += [http_error(429, {"Retry-After": "5"}), FIXTURE]  # the 5 s wait leaves 1 s of the 6: still positive
    nws.fetch_point("1,2")
    assert all(timeout > 0 for _, timeout in seen)


def test_a_retried_point_logs_one_warning_without_the_point(web, caplog):
    script, _, _ = web
    script += [TimeoutError(), FIXTURE]
    with caplog.at_level("WARNING", logger="alerts.nws"):
        nws.fetch_point("39.7684,-86.1581")
    assert [r.levelname for r in caplog.records] == ["WARNING"]
    assert "39.7684" not in caplog.text and "2 attempts" in caplog.text


def test_gives_up_after_the_retries(web):
    script, seen, _ = web
    script += [http_error(500), urllib.error.URLError("dns"), http_error(429)]
    with pytest.raises(nws.NwsError):
        nws.fetch_point("1,2")
    assert len(seen) == 3


def test_a_page_that_is_not_json_is_an_error_not_a_crash(web):
    script, _, _ = web
    script += [b"<html>maintenance</html>"] * 3
    with pytest.raises(nws.NwsError):
        nws.fetch_point("1,2")


@pytest.mark.parametrize("code", [400, 404])
def test_points_nws_does_not_cover_have_no_alerts(web, code):
    script, seen, _ = web
    script.append(http_error(code))
    assert nws.fetch_point("1,2") == [] and len(seen) == 1


def test_other_client_errors_are_not_retried(web):
    script, seen, _ = web
    script.append(http_error(403))
    with pytest.raises(nws.NwsError, match="403"):
        nws.fetch_point("1,2")
    assert len(seen) == 1


def test_a_body_without_features_means_no_alerts(web):
    script, _, _ = web
    script.append({})
    assert nws.fetch_point("1,2") == []


@pytest.mark.parametrize(
    "body", [[], None, "text", 5, [{"features": []}], {"features": None}, {"features": "oops"}, {"features": {}}]
)
def test_json_of_the_wrong_shape_fails_only_that_point(web, body):
    script, seen, _ = web
    script.append(body)
    with pytest.raises(nws.NwsError):  # not AttributeError: one bad reply must not abort the run for every city
        nws.fetch_point("1,2")
    assert len(seen) == 1


def test_malformed_entries_are_skipped_not_fatal(web):
    script, _, _ = web
    script.append({"features": [None, 5, "x", [], feature()]})
    assert len(nws.fetch_point("1,2")) == 1


@pytest.mark.parametrize(
    "props",
    [
        "text",
        [],
        {"id": "urn:oid:A", "event": ["x"], "ends": "2999-01-01T00:00:00+00:00", "references": "oops"},
        {
            "id": "urn:oid:A",
            "urgency": ["Immediate"],
            "severity": {"x": 1},
            "ends": "2999-01-01T00:00:00+00:00",
            "references": [1, None, "x", {"identifier": 5}],
        },
        {"id": ["urn:oid:A"], "ends": "2999-01-01T00:00:00+00:00"},
        {"id": "urn:oid:A", "ends": 5, "expires": ["x"]},
        {"id": "urn:oid:A", "areaDesc": {"x": 1}, "headline": 5, "ends": "2999-01-01T00:00:00+00:00"},
    ],
)
def test_wrong_nested_types_never_raise(props):
    alert = nws.parse({"properties": props}, NOW)
    assert alert is None or (alert["urgency"] == "Unknown" and alert["references"] == [] and isinstance(alert["area"], str))


def test_end_text_comes_from_the_field_that_gave_the_end_time():
    item = feature()
    item["properties"].update({"ends": "", "expires": "2999-06-01T16:30:00-05:00"})
    alert = nws.parse(item, NOW)
    assert alert and alert["end_text"] == "2999-06-01T16:30:00-05:00"
    assert "In effect until 4:30 PM." in message.build("new", alert, "t", ["A"])["body"]
    item["properties"].update({"ends": "garbage", "expires": "2999-06-01T17:00:00-05:00"})
    alert = nws.parse(item, NOW)
    assert alert and alert["end_text"] == "2999-06-01T17:00:00-05:00"
    item["properties"].update({"ends": "2999-06-01T18:00:00-05:00"})
    alert = nws.parse(item, NOW)
    assert alert and alert["end_text"] == "2999-06-01T18:00:00-05:00"


def test_parses_a_recorded_tornado_warning():
    now = int(nws.datetime.fromisoformat("2027-01-15T02:10:00-05:00").timestamp())
    alert = nws.parse(FIXTURE["features"][0], now)
    assert alert and alert["id"] == "urn:oid:2.49.0.1.840.0.1111"
    assert (alert["event"], alert["severity"], alert["urgency"]) == ("Tornado Warning", "Extreme", "Immediate")
    assert alert["ends"] == alert["sent"] + 40 * 60 and alert["end_text"] == "2027-01-15T02:45:00-05:00"
    assert alert["area"] == "Marion, IN; Hamilton, IN" and alert["references"] == []


def test_ends_falls_back_to_expires_and_ended_alerts_are_dropped():
    before = int(nws.datetime.fromisoformat("2027-01-15T02:10:00-05:00").timestamp())
    advisory = nws.parse(FIXTURE["features"][1], before)
    assert advisory and advisory["severity"] == "Minor" and advisory["end_text"] == "2027-01-15T06:00:00-05:00"
    after = int(nws.datetime.fromisoformat("2027-01-15T06:00:01-05:00").timestamp())
    assert nws.parse(FIXTURE["features"][1], after) is None


@pytest.mark.parametrize(
    "props",
    [
        {"status": "Test"},
        {"status": "Exercise"},
        {"messageType": "Cancel"},
        {"id": None},
        {"ends": None, "expires": None},
        {"ends": "garbage", "expires": "garbage"},
    ],
)
def test_alerts_that_must_not_notify_are_dropped(props):
    item = feature()
    item["properties"].update(props)
    item.pop("id")
    assert nws.parse(item, NOW) is None


def test_unknown_values_are_tolerated():
    item = feature(severity="Catastrophic", urgency="Soon", event="x" * 300)
    item["properties"]["sent"] = "not a time"
    alert = nws.parse(item, NOW)
    assert alert and alert["severity"] == "Unknown" and len(alert["event"]) == 80 and alert["sent"] == NOW


def test_references_are_read_by_identifier():
    alert = nws.parse(feature(references=["urn:oid:OLD"]), NOW)
    assert alert and alert["references"] == ["urn:oid:OLD"]


def test_messages_for_each_kind():
    alert = nws.parse(feature(areaDesc="Marion, IN; Hamilton, IN"), NOW)
    assert alert
    new = message.build("new", alert, "t", ["Indianapolis"])
    assert new["title"] == "Tornado Warning for Indianapolis"
    assert new["body"].startswith("Extreme, Immediate. Marion, IN; Hamilton, IN. In effect until ")
    assert message.build("upgrade", alert, "t", ["A"])["body"].startswith("Now Extreme, Immediate. Marion")
    assert message.build("update", alert, "t", ["A"])["title"] == "Updated: Tornado Warning for A"
    cancel = message.build("cancel", alert, "t", ["A", "B", "C", "D"])
    assert cancel["title"] == "All clear: Tornado Warning for A, B and 2 more"
    assert cancel["body"] == "The National Weather Service cancelled the Tornado Warning for Marion, IN; Hamilton, IN."
    assert len({new["tag"], cancel["tag"]}) == 1 and len(new["tag"]) <= 32 and new["url"] == "/#alerts"
    with pytest.raises(ValueError):
        message.build("bogus", alert, "t", [])


def test_messages_survive_missing_details():
    alert = {"event": "Special Weather Statement", "severity": "Unknown", "urgency": "Unknown", "area": "", "end_text": "nope"}
    assert message.build("new", alert, "t", ["A"])["body"] == ""
    assert message.build("upgrade", alert, "t", ["A"])["body"] == ""
    assert (
        message.build("cancel", alert, "t", ["A"])["body"]
        == "The National Weather Service cancelled the Special Weather Statement."
    )


def test_delivery_is_urgent_with_a_long_ttl_only_for_extreme_or_immediate():
    extreme = {"severity": "Extreme", "urgency": "Expected", "ends": NOW + 5 * 3600}
    immediate = {"severity": "Severe", "urgency": "Immediate", "ends": NOW + 10}
    severe = {"severity": "Severe", "urgency": "Expected", "ends": NOW + 5 * 3600}
    assert message.delivery(extreme, "new", "t", NOW) == {"urgency": "high", "ttl": 5 * 3600, "topic": message.tag_for("t")}
    assert message.delivery({**extreme, "ends": NOW + 10**6}, "new", "t", NOW)["ttl"] == 86400
    assert message.delivery(immediate, "new", "t", NOW)["ttl"] == 3600
    assert message.delivery(severe, "new", "t", NOW)["urgency"] == "normal"
    assert message.delivery(extreme, "cancel", "t", NOW) == {"urgency": "normal", "ttl": 3600, "topic": message.tag_for("t")}
