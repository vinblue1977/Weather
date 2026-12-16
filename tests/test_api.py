"""The API handler: device identity, validation, limits, and that a device only ever reaches its own data."""

import base64
import json
import uuid
from typing import Any

import pytest
from boto3.dynamodb.conditions import Key
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

from alerts.model import device_pk
from api import handler as api
from push import webpush
from tests.support import CHICAGO, INDY

NOW = 1_800_000_000
DAY = 86400
GOOD_ID = "5f0d4338-637f-4a24-84e0-6fdca924a46d"  # a UUID v4
V1_ID = "b332d14c-ec6c-11f1-871e-02b5f9cb32a3"  # a UUID v1: not what the app generates
ORIGINAL_TABLE = api._table  # the fixture below replaces it per test


@pytest.fixture(autouse=True)
def wired(table, monkeypatch):
    monkeypatch.setattr(api, "_table", lambda: table)
    monkeypatch.setattr(api, "_now", lambda: NOW)


def new_id() -> str:
    return str(uuid.uuid4())


def call(
    method: str, path: str, body: Any = None, device: str | None = None, *, raw: str | None = None, headers: dict | None = None
) -> tuple[int, Any]:
    event: dict[str, Any] = {
        "requestContext": {"http": {"method": method}},
        "rawPath": path,
        "headers": {"authorization": f"Bearer {device}"} if device else {},
    }
    event["headers"] |= headers or {}
    if raw is not None:
        event["body"] = raw
    elif body is not None:
        event["body"] = json.dumps(body)
    response = api.handler(event, None)
    assert response["headers"]["Content-Type"] == "application/json" and response["headers"]["Cache-Control"] == "no-store"
    return response["statusCode"], json.loads(response["body"]) if response["body"] else None


@pytest.fixture
def device() -> str:
    d = new_id()
    assert call("PUT", "/device", device=d)[0] == 201
    return d


def push_subscription(endpoint: str = "https://web.push.apple.com/abc") -> dict[str, Any]:
    public = ec.generate_private_key(ec.SECP256R1()).public_key()
    p256dh = public.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return {"endpoint": endpoint, "keys": {"p256dh": webpush.b64url(p256dh), "auth": webpush.b64url(b"0123456789abcdef")}}


def city(name: str = "Indianapolis", at: tuple[float, float] = INDY, **extra: Any) -> dict[str, Any]:
    return {"name": name, "state": "IN", "lat": at[0], "lon": at[1], **extra}


# --- identity -----------------------------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "header",
    [
        None,
        "",
        "Bearer",
        "Bearer not-a-uuid",
        "Basic " + GOOD_ID,
        "Bearer " + GOOD_ID.upper(),
        "Bearer " + V1_ID,
        "Bearer " + "0" * 36,
    ],
)
def test_missing_or_malformed_device_id_is_400(header):
    headers = {"authorization": header} if header is not None else {}
    event = {"requestContext": {"http": {"method": "GET"}}, "rawPath": "/settings", "headers": headers}
    assert api.handler(event, None)["statusCode"] == 400


ROUTES = [
    ("DELETE", "/device"),
    ("GET", "/settings"),
    ("PUT", "/settings"),
    ("PUT", "/subscription"),
    ("DELETE", "/subscription"),
    ("POST", "/test"),
    ("GET", "/cities"),
    ("POST", "/cities"),
    ("PATCH", "/cities/0123456789ab"),
    ("DELETE", "/cities/0123456789ab"),
]


@pytest.mark.parametrize("method, path", ROUTES)
def test_unknown_device_is_403_on_every_route_but_registration(method, path):
    status, body = call(method, path, {"alerts": True}, new_id())
    assert (status, body) == (403, {"error": "Unknown device"})


def test_registration_is_idempotent_and_stores_only_a_hash(table):
    d = new_id()
    status, body = call("PUT", "/device", device=d)
    assert (status, body) == (201, {"minSeverity": "Severe", "allClear": True, "notifications": False})
    assert call("PUT", "/device", device=d) == (200, body)
    stored = json.dumps(table.scan()["Items"], default=str)
    assert d not in stored and device_pk(d) in stored


def test_new_devices_per_day_are_capped(monkeypatch):
    monkeypatch.setenv("REGISTER_DAILY_LIMIT", "2")
    assert [call("PUT", "/device", device=new_id())[0] for _ in range(3)] == [201, 201, 429]
    known = new_id()
    monkeypatch.setenv("REGISTER_DAILY_LIMIT", "1000")
    assert call("PUT", "/device", device=known)[0] == 201
    monkeypatch.setenv("REGISTER_DAILY_LIMIT", "2")
    assert call("PUT", "/device", device=known)[0] == 200  # a known device is never turned away
    monkeypatch.setattr(api, "_now", lambda: NOW + 2 * DAY)
    assert call("PUT", "/device", device=new_id())[0] == 201  # a new day, a new count


def test_a_registration_that_loses_a_race_still_succeeds(table, monkeypatch):
    d = new_id()

    class Racy:
        """Sees no device on the first look; by the time of the put, a parallel request has registered it."""

        first = True

        def __getattr__(self, name):
            return getattr(table, name)

        def get_item(self, **kwargs):
            if Racy.first:
                Racy.first = False
                table.put_item(Item={"PK": device_pk(d), "SK": "PROFILE", "ttl": NOW + DAY})
                return {}
            return table.get_item(**kwargs)

    monkeypatch.setattr(api, "_table", lambda: Racy())
    assert call("PUT", "/device", device=d)[0] == 200


def test_unknown_routes_and_methods():
    d = new_id()
    assert call("GET", "/nope", device=d)[0] == 404
    assert call("GET", "/cities/zzzz", device=d)[0] == 404
    assert call("POST", "/settings", device=d)[0] == 405
    assert call("PUT", "/cities/0123456789ab", device=d)[0] == 405
    assert call("GET", "/", device=d)[0] == 404
    assert api.handler({}, None)["statusCode"] == 404


def test_a_device_never_sees_or_changes_anothers_data(device):
    other = new_id()
    call("PUT", "/device", device=other)
    status, mine = call("POST", "/cities", city(), device)
    assert status == 201
    call("PUT", "/settings", {"minSeverity": "Extreme"}, device)
    call("PUT", "/subscription", push_subscription(), device)
    assert call("GET", "/cities", device=other) == (200, [])
    assert call("GET", "/settings", device=other)[1] == {"minSeverity": "Severe", "allClear": True, "notifications": False}
    assert call("PATCH", f"/cities/{mine['id']}", {"alerts": False}, other)[0] == 404
    assert call("DELETE", f"/cities/{mine['id']}", device=other)[0] == 204
    call("DELETE", "/device", device=other)
    assert [c["id"] for c in call("GET", "/cities", device=device)[1]] == [mine["id"]]
    assert call("GET", "/settings", device=device)[1] == {"minSeverity": "Extreme", "allClear": True, "notifications": True}


def test_deleting_a_device_removes_everything_it_had(table, device):
    call("POST", "/cities", city(), device)
    call("POST", "/cities", city("Chicago", CHICAGO), device)
    call("PUT", "/subscription", push_subscription(), device)
    assert call("DELETE", "/device", device=device) == (204, None)
    assert table.query(KeyConditionExpression=Key("PK").eq(device_pk(device)))["Items"] == []
    assert call("GET", "/settings", device=device)[0] == 403


def alert_record(table: Any, alert_id: str, *devices: str) -> dict[str, str]:
    """An open alert as the poller stores it, already sent to these devices."""
    key = {"PK": f"ALERT#{alert_id}", "SK": "STATE"}
    sent = {device_pk(d): {"severity": "Severe", "urgency": "Immediate", "sent": NOW, "ends": NOW + DAY} for d in devices}
    table.put_item(Item={**key, "sent": sent, "gsi1pk": "ALERTS", "gsi1sk": alert_id})
    return key


def test_deleting_a_device_takes_it_out_of_the_alert_records_and_nobody_else(table, device):
    other = new_id()
    call("PUT", "/device", device=other)
    call("POST", "/cities", city(), other)
    both = alert_record(table, "A1", device, other)
    mine = alert_record(table, "A2", device)
    assert call("DELETE", "/device", device=device) == (204, None)
    assert set(table.get_item(Key=both)["Item"]["sent"]) == {device_pk(other)}
    assert table.get_item(Key=mine)["Item"]["sent"] == {}
    assert device_pk(device) not in str(table.scan()["Items"])
    assert len(call("GET", "/cities", device=other)[1]) == 1


def test_every_page_of_alert_records_is_cleaned(table, device, monkeypatch):
    keys = [alert_record(table, f"A{i}", device) for i in range(3)]
    query = table.query
    monkeypatch.setattr(table, "query", lambda **kw: query(**kw, **({"Limit": 1} if "IndexName" in kw else {})))
    assert call("DELETE", "/device", device=device)[0] == 204
    assert all(table.get_item(Key=k)["Item"]["sent"] == {} for k in keys)


def test_a_delete_that_fails_part_way_can_be_asked_again(table, device, monkeypatch):
    call("POST", "/cities", city(), device)

    def broken() -> Any:
        raise RuntimeError("throttled")

    with monkeypatch.context() as m:
        m.setattr(table, "batch_writer", broken)
        assert call("DELETE", "/device", device=device)[0] == 500
    assert call("DELETE", "/device", device=device)[0] == 204
    assert table.query(KeyConditionExpression=Key("PK").eq(device_pk(device)))["Items"] == []


def test_deleting_a_device_frees_exactly_one_slot(table, device):
    call("PUT", "/device", device=new_id())
    call("DELETE", "/device", device=device)
    assert table.get_item(Key={"PK": "STATS#devices", "SK": "COUNT"})["Item"]["n"] == 1


def test_a_city_added_while_the_device_is_being_deleted_is_not_kept(table, device, monkeypatch):
    profile = table.get_item(Key={"PK": device_pk(device), "SK": "PROFILE"})["Item"]
    assert call("DELETE", "/device", device=device)[0] == 204
    monkeypatch.setattr(api, "_profile", lambda pk: profile)  # the request had passed the check before the delete
    assert call("POST", "/cities", city(), device)[0] == 409
    assert table.query(KeyConditionExpression=Key("PK").eq(device_pk(device)))["Items"] == []


def test_a_city_written_just_before_the_profile_goes_is_swept_up(table, device, monkeypatch):
    forget = api._forget_alert_records

    def add_meanwhile(t: Any, pk: str) -> None:
        assert call("POST", "/cities", city(), device)[0] == 201
        forget(t, pk)

    monkeypatch.setattr(api, "_forget_alert_records", add_meanwhile)
    assert call("DELETE", "/device", device=device)[0] == 204
    assert table.query(KeyConditionExpression=Key("PK").eq(device_pk(device)))["Items"] == []


def test_other_transaction_failures_are_not_reported_as_a_deleted_device(table, device, monkeypatch):
    client = table.meta.client

    def conflict(**kwargs: Any) -> None:
        raise client.exceptions.TransactionCanceledException(
            {"Error": {"Code": "TransactionCanceledException"}, "CancellationReasons": [{"Code": "TransactionConflict"}]},
            "TransactWriteItems",
        )

    monkeypatch.setattr(client, "transact_write_items", conflict)
    assert call("POST", "/cities", city(), device)[0] == 500


def test_cities_are_deleted_before_the_alert_records(table, device, monkeypatch):
    """Otherwise a poller run in between would see a watched city with no record, and send the warning again."""
    call("POST", "/cities", city(), device)
    seen: list[list[Any]] = []

    def check(t: Any, pk: str) -> None:
        seen.append(t.query(KeyConditionExpression=Key("PK").eq(pk) & Key("SK").begins_with("CITY#"))["Items"])

    monkeypatch.setattr(api, "_forget_alert_records", check)
    assert call("DELETE", "/device", device=device)[0] == 204
    assert seen == [[]]


# --- request bodies -----------------------------------------------------------------------------------------------------


def test_request_size_is_capped(device):
    assert call("PUT", "/settings", raw=json.dumps({"allClear": True, "pad": "x" * 5000}), device=device)[0] == 413
    huge = "x" * 20000
    assert call("PUT", "/settings", raw=huge, device=device)[0] == 413
    exactly = json.dumps({"name": "n"}).ljust(4096)
    assert call("POST", "/cities", raw=exactly, device=device)[0] == 400  # within the cap, rejected for its content
    over = json.dumps({"name": "n"}).ljust(4097)
    assert call("POST", "/cities", raw=over, device=device)[0] == 413


@pytest.mark.parametrize("raw", ["", "not json", "[1, 2]", '"text"', "null", "{"])
def test_body_must_be_a_json_object(device, raw):
    assert call("PUT", "/settings", raw=raw, device=device)[0] == 400


def test_base64_bodies_are_decoded_and_checked(device):
    def send(raw: str) -> int:
        event = {
            "requestContext": {"http": {"method": "PUT"}},
            "rawPath": "/settings",
            "headers": {"authorization": f"Bearer {device}"},
            "body": raw,
            "isBase64Encoded": True,
        }
        return api.handler(event, None)["statusCode"]

    assert send(base64.b64encode(b'{"allClear": false}').decode()) == 200
    assert send("***not base64***") == 400
    assert send(base64.b64encode(b"\xff\xfe").decode()) == 400
    assert send(base64.b64encode(b" " * 5000 + b'{"allClear": false}').decode()) == 413


# --- settings and subscription ------------------------------------------------------------------------------------------


def test_settings_roundtrip(device):
    assert call("PUT", "/settings", {"minSeverity": "Minor"}, device)[0] == 200
    assert call("PUT", "/settings", {"minSeverity": "Moderate", "allClear": False}, device) == (
        200,
        {"minSeverity": "Moderate", "allClear": False, "notifications": False},
    )
    assert call("GET", "/settings", device=device)[1]["minSeverity"] == "Moderate"
    assert call("PUT", "/settings", {"allClear": True}, device)[1] == {
        "minSeverity": "Moderate",
        "allClear": True,
        "notifications": False,
    }


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"minSeverity": "Unknown"},
        {"minSeverity": "severe"},
        {"minSeverity": 3},
        {"minSeverity": None},
        {"allClear": "yes"},
        {"allClear": 1},
        {"other": 1},
        {"minSeverity": "Severe", "x": 1},
    ],
)
def test_settings_validation(device, body):
    assert call("PUT", "/settings", body, device)[0] == 400
    assert call("GET", "/settings", device=device)[1]["minSeverity"] == "Severe"


def test_subscription_is_validated_and_stored(table, device):
    sub = push_subscription()
    status, body = call("PUT", "/subscription", {**sub, "expirationTime": None}, device)
    assert (status, body) == (200, {"notifications": True})
    stored = table.get_item(Key={"PK": device_pk(device), "SK": "PROFILE"})["Item"]["subscription"]
    assert stored == sub
    assert call("GET", "/settings", device=device)[1]["notifications"] is True
    assert call("DELETE", "/subscription", device=device) == (200, {"notifications": False})
    assert call("GET", "/settings", device=device)[1]["notifications"] is False


def test_subscription_validation(device):
    good = push_subscription()
    bad_keys = [
        None,
        {},
        {"p256dh": good["keys"]["p256dh"]},
        {**good["keys"], "extra": "x"},
        {**good["keys"], "auth": "short"},
        {**good["keys"], "p256dh": webpush.b64url(b"\x04" * 10)},
        {**good["keys"], "auth": "not base64 !!"},
        {**good["keys"], "auth": 5},
        {**good["keys"], "p256dh": "A" * 200},
    ]
    for keys in bad_keys:
        assert call("PUT", "/subscription", {"endpoint": good["endpoint"], "keys": keys}, device)[0] == 400, keys
    for endpoint in [
        None,
        5,
        "",
        "http://web.push.apple.com/x",
        "https://169.254.169.254/x",
        "https://evil.example/web.push.apple.com",
        "https://web.push.apple.com/" + "a" * 1000,
    ]:
        assert call("PUT", "/subscription", {"endpoint": endpoint, "keys": good["keys"]}, device)[0] == 400, endpoint
    assert call("PUT", "/subscription", {**good, "extra": 1}, device)[0] == 400
    assert call("GET", "/settings", device=device)[1]["notifications"] is False


# --- test push ----------------------------------------------------------------------------------------------------------


def test_test_push_needs_a_subscription(device):
    assert call("POST", "/test", device=device)[0] == 409


def test_test_push_sends_once_a_minute(device, monkeypatch):
    sent = []
    monkeypatch.setattr(api, "notify", lambda table, profile, message, **kw: sent.append((profile["PK"], message, kw)) or "sent")
    call("PUT", "/subscription", push_subscription(), device)
    assert call("POST", "/test", device=device) == (200, {"sent": True})
    assert call("POST", "/test", device=device)[0] == 429
    assert len(sent) == 1 and sent[0][0] == device_pk(device) and sent[0][1]["kind"] == "test" and sent[0][2]["urgency"] == "high"
    monkeypatch.setattr(api, "_now", lambda: NOW + 61)
    assert call("POST", "/test", device=device)[0] == 200


@pytest.mark.parametrize("outcome, status", [("gone", 410), ("failed", 502), ("none", 502)])
def test_test_push_failures(device, monkeypatch, outcome, status):
    monkeypatch.setattr(api, "notify", lambda *a, **k: outcome)
    call("PUT", "/subscription", push_subscription(), device)
    assert call("POST", "/test", device=device)[0] == status


# --- cities -------------------------------------------------------------------------------------------------------------


def test_add_list_and_remove_cities(table, device):
    status, indy = call("POST", "/cities", city(), device)
    assert status == 201 and indy == {
        "id": indy["id"],
        "name": "Indianapolis",
        "state": "IN",
        "lat": 39.7684,
        "lon": -86.1581,
        "alerts": True,
    }
    call("POST", "/cities", city("Chicago", CHICAGO, alerts=False), device)
    status, listed = call("GET", "/cities", device=device)
    assert status == 200 and [c["name"] for c in listed] == ["Indianapolis", "Chicago"] and listed[1]["alerts"] is False
    item = table.get_item(Key={"PK": device_pk(device), "SK": f"CITY#{indy['id']}"})["Item"]
    assert item["point"] == "39.7684,-86.1581" and item["gsi1pk"] == "CITIES" and item["ttl"] == NOW + 90 * DAY
    assert call("DELETE", f"/cities/{indy['id']}", device=device) == (204, None)
    assert call("DELETE", f"/cities/{indy['id']}", device=device) == (204, None)
    assert [c["name"] for c in call("GET", "/cities", device=device)[1]] == ["Chicago"]


def test_cities_are_ordered_by_when_they_were_added(device, monkeypatch):
    for minute, (name, at) in enumerate([("Indianapolis", INDY), ("Chicago", CHICAGO)]):
        monkeypatch.setattr(api, "_now", lambda m=minute: NOW + m)
        call("POST", "/cities", city(name, at), device)
    monkeypatch.setattr(api, "_now", lambda: NOW + 5)
    assert [c["name"] for c in call("GET", "/cities", device=device)[1]] == ["Indianapolis", "Chicago"]


def test_the_same_point_is_one_city(device):
    first = call("POST", "/cities", city(), device)[1]
    again = call("POST", "/cities", city("Indy", (39.76841, -86.15809)), device)[1]
    assert first["id"] == again["id"] and again["name"] == "Indy"
    assert len(call("GET", "/cities", device=device)[1]) == 1


def test_at_most_ten_cities(device):
    for n in range(10):
        assert call("POST", "/cities", city(f"City {n}", (30.0 + n, -90.0)), device)[0] == 201
    assert call("POST", "/cities", city("Eleven", (45.0, -90.0)), device)[0] == 409
    assert call("POST", "/cities", city("City 3 renamed", (33.0, -90.0)), device)[0] == 201  # changing one is not adding one
    assert len(call("GET", "/cities", device=device)[1]) == 10


@pytest.mark.parametrize(
    "at",
    [
        (10.0, -86.0),
        (17.4, -86.0),
        (72.1, -86.0),
        (39.0, 10.0),
        (39.0, -64.0 + 0.1),
        (39.0, -180.1),
        (0, 0),
        (51.5, -0.12),
        (48.85, 2.35),
    ],
)
def test_coordinates_must_be_in_the_united_states(device, at):
    assert call("POST", "/cities", city(at=at), device)[0] == 400


@pytest.mark.parametrize("lat", ["39.7", None, True, [39.7], {"x": 1}])
def test_coordinates_must_be_numbers(device, lat):
    assert call("POST", "/cities", {**city(), "lat": lat}, device)[0] == 400
    assert call("POST", "/cities", {**city(), "lon": lat}, device)[0] == 400


@pytest.mark.parametrize("literal", ["NaN", "Infinity", "-Infinity"])
def test_non_finite_numbers_are_rejected(device, literal):
    raw = '{"name": "x", "lat": ' + literal + ', "lon": -86.1}'
    assert call("POST", "/cities", raw=raw, device=device)[0] == 400


@pytest.mark.parametrize(
    "patch",
    [
        {"name": ""},
        {"name": "   "},
        {"name": "x" * 81},
        {"name": 5},
        {"name": None},
        {"name": "bad\nname"},
        {"name": "ok", "state": "Indiana"},
        {"name": "ok", "state": "in"},
        {"name": "ok", "state": 5},
        {"alerts": "yes"},
        {"unknown": 1},
    ],
)
def test_city_field_validation(device, patch):
    body = {**city(), **patch}
    assert call("POST", "/cities", body, device)[0] == 400
    assert call("GET", "/cities", device=device)[1] == []


def test_state_is_optional_and_name_is_trimmed(device):
    status, body = call("POST", "/cities", {"name": "  Sandy Hook ", "lat": 40.4, "lon": -74.0}, device)
    assert status == 201 and body["name"] == "Sandy Hook" and body["state"] == ""


def test_alerts_flag_per_city_controls_the_poller_index(table, device):
    cid = call("POST", "/cities", city(), device)[1]["id"]

    def indexed() -> list[str]:
        items = table.query(IndexName="ByKind", KeyConditionExpression=Key("gsi1pk").eq("CITIES"))["Items"]
        return [i["SK"] for i in items]

    assert indexed() == [f"CITY#{cid}"]
    assert call("PATCH", f"/cities/{cid}", {"alerts": False}, device)[1]["alerts"] is False and indexed() == []
    assert call("PATCH", f"/cities/{cid}", {"alerts": True}, device)[1]["alerts"] is True and indexed() == [f"CITY#{cid}"]
    for body in ({}, {"alerts": "no"}, {"alerts": False, "name": "x"}):
        assert call("PATCH", f"/cities/{cid}", body, device)[0] == 400
    assert call("PATCH", "/cities/ffffffffffff", {"alerts": True}, device)[0] == 404
    assert table.get_item(Key={"PK": device_pk(device), "SK": "CITY#ffffffffffff"}).get("Item") is None  # no phantom city


# --- inactivity expiry --------------------------------------------------------------------------------------------------


def test_activity_extends_the_90_day_expiry_of_the_device_and_its_cities(table, device):
    cid = call("POST", "/cities", city(), device)[1]["id"]
    pk = device_pk(device)
    stale = NOW + 10 * DAY
    for sk in ("PROFILE", f"CITY#{cid}"):
        table.update_item(
            Key={"PK": pk, "SK": sk},
            UpdateExpression="SET #t = :t",
            ExpressionAttributeNames={"#t": "ttl"},
            ExpressionAttributeValues={":t": stale},
        )
    call("GET", "/settings", device=device)
    assert table.get_item(Key={"PK": pk, "SK": "PROFILE"})["Item"]["ttl"] == NOW + 90 * DAY
    assert table.get_item(Key={"PK": pk, "SK": f"CITY#{cid}"})["Item"]["ttl"] == NOW + 90 * DAY


def test_recent_activity_costs_no_extra_writes(table, device):
    pk = device_pk(device)
    table.update_item(
        Key={"PK": pk, "SK": "PROFILE"},
        UpdateExpression="SET #t = :t",
        ExpressionAttributeNames={"#t": "ttl"},
        ExpressionAttributeValues={":t": NOW + 89 * DAY + 100},
    )
    call("GET", "/settings", device=device)
    assert table.get_item(Key={"PK": pk, "SK": "PROFILE"})["Item"]["ttl"] == NOW + 89 * DAY + 100


def test_a_device_deleted_during_the_refresh_is_not_resurrected(table, device, monkeypatch):
    pk = device_pk(device)
    table.update_item(
        Key={"PK": pk, "SK": "PROFILE"},
        UpdateExpression="SET #t = :t",
        ExpressionAttributeNames={"#t": "ttl"},
        ExpressionAttributeValues={":t": NOW + DAY},
    )
    profile = table.get_item(Key={"PK": pk, "SK": "PROFILE"})["Item"]
    real_query = table.query

    def query(**kwargs):
        result = real_query(**kwargs)
        table.delete_item(Key={"PK": pk, "SK": "PROFILE"})  # gone between the listing and the update
        return result

    monkeypatch.setattr(table, "query", query)
    api._touch(profile, NOW)
    assert table.get_item(Key={"PK": pk, "SK": "PROFILE"}).get("Item") is None


def test_settings_and_subscription_writes_cannot_resurrect_a_deleted_device(table, device, monkeypatch):
    """The device is deleted between the identity check and the write: the write fails closed (403), nothing is created."""
    pk = device_pk(device)
    real = api._profile

    def vanishing(pk_: str) -> dict:
        found = real(pk_)
        table.delete_item(Key={"PK": pk, "SK": "PROFILE"})
        return found

    monkeypatch.setattr(api, "_profile", vanishing)
    assert call("PUT", "/settings", {"allClear": False}, device)[0] == 403
    assert call("PUT", "/subscription", push_subscription(), device)[0] == 403
    assert call("DELETE", "/subscription", device=device)[0] == 403
    assert table.query(KeyConditionExpression=Key("PK").eq(pk))["Items"] == []


# --- failure handling ---------------------------------------------------------------------------------------------------


def test_unexpected_errors_are_500_without_details_in_response_or_log(device, monkeypatch, caplog):
    def boom(*args, **kwargs):
        raise RuntimeError(f"secret detail for {device}")

    monkeypatch.setattr(api, "_profile", boom)
    status, body = call("GET", "/settings", device=device)
    assert (status, body) == (500, {"error": "Something went wrong"})
    assert "RuntimeError" in caplog.text and device not in caplog.text and "secret" not in caplog.text


def test_table_is_built_from_the_environment(monkeypatch):
    seen = []

    class Resource:
        def Table(self, name):  # noqa: N802 - boto3's name
            seen.append(name)
            return "table"

    monkeypatch.setattr(api.boto3, "resource", lambda service: Resource())
    monkeypatch.setenv("TABLE_NAME", "weather-x")
    assert ORIGINAL_TABLE.__wrapped__() == "table" and seen == ["weather-x"]
