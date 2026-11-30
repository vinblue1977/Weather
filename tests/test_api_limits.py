"""Sign-up caps (per source address, per day, in total) and stricter push-key validation."""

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
from tests.test_api import NOW, call, push_subscription


@pytest.fixture(autouse=True)
def wired(table, monkeypatch):
    monkeypatch.setattr(api, "_table", lambda: table)
    monkeypatch.setattr(api, "_now", lambda: NOW)


def register(ip: str | None, device: str | None = None) -> int:
    event: dict[str, Any] = {
        "requestContext": {"http": {"method": "PUT", "sourceIp": ip} if ip else {"method": "PUT"}},
        "rawPath": "/device",
        "headers": {"authorization": f"Bearer {device or uuid.uuid4()}"},
    }
    return api.handler(event, None)["statusCode"]


def counter(table: Any, pk: str, sk: str) -> int:
    item = table.get_item(Key={"PK": pk, "SK": sk}).get("Item")
    return int(item["n"]) if item else 0


def test_one_address_gets_ten_sign_ups_a_day(table, monkeypatch):
    assert [register("203.0.113.7") for _ in range(11)] == [201] * 10 + [429]
    assert register("203.0.113.8") == 201  # another address is unaffected
    assert register("203.0.113.7") == 429
    assert counter(table, "STATS#devices", "COUNT") == 11  # the refused one left no count behind
    monkeypatch.setattr(api, "_now", lambda: NOW + 86400)
    assert register("203.0.113.7") == 201  # next UTC day


def test_the_global_daily_cap_still_applies_across_addresses(table, monkeypatch):
    monkeypatch.setenv("REGISTER_DAILY_LIMIT", "3")
    assert [register(f"198.51.100.{n}") for n in range(5)] == [201, 201, 201, 429, 429]
    assert counter(table, "STATS#devices", "COUNT") == 3


def test_only_a_hash_of_the_address_is_stored_and_logged(table, caplog):
    register("203.0.113.99")
    register("203.0.113.99", "not-a-device-id")
    stored = json.dumps(table.scan()["Items"], default=str)
    assert "203.0.113.99" not in stored and "IP#" in stored and "203.0.113.99" not in caplog.text


def test_a_missing_source_address_shares_one_bucket(table):
    assert [register(None) for _ in range(11)][-1] == 429


def test_a_lost_race_does_not_burn_a_slot(table, monkeypatch):
    device = str(uuid.uuid4())

    class Racy:
        first = True

        def __getattr__(self, name):
            return getattr(table, name)

        def get_item(self, **kwargs):
            if Racy.first:
                Racy.first = False
                table.put_item(Item={"PK": device_pk(device), "SK": "PROFILE", "ttl": NOW + 86400})
                return {}
            return table.get_item(**kwargs)

    monkeypatch.setattr(api, "_table", lambda: Racy())
    assert register("203.0.113.1", device) == 200
    day = "STATS#20270115"
    assert counter(table, day, "REGISTRATIONS") == 0 and counter(table, "STATS#devices", "COUNT") == 0
    assert [i["SK"] for i in table.query(KeyConditionExpression=Key("PK").eq(day))["Items"] if i["SK"].startswith("IP#")]
    assert all(int(i["n"]) == 0 for i in table.query(KeyConditionExpression=Key("PK").eq(day))["Items"])


def test_a_failed_profile_write_gives_the_counts_back(table, monkeypatch):
    class Broken:
        def __getattr__(self, name):
            return getattr(table, name)

        def put_item(self, **kwargs):
            if kwargs["Item"]["SK"] == "PROFILE":
                raise RuntimeError("write failed")
            return table.put_item(**kwargs)

    monkeypatch.setattr(api, "_table", lambda: Broken())
    assert register("203.0.113.5") == 500
    assert counter(table, "STATS#devices", "COUNT") == 0 and counter(table, "STATS#20270115", "REGISTRATIONS") == 0


def test_the_device_cap(table, monkeypatch):
    monkeypatch.setattr(api, "MAX_DEVICES", 2)
    first, second = str(uuid.uuid4()), str(uuid.uuid4())
    assert register("203.0.113.1", first) == 201 and register("203.0.113.2", second) == 201
    status = api.handler(
        {
            "requestContext": {"http": {"method": "PUT", "sourceIp": "203.0.113.3"}},
            "rawPath": "/device",
            "headers": {"authorization": f"Bearer {uuid.uuid4()}"},
        },
        None,
    )
    assert status["statusCode"] == 503 and "device limit" in json.loads(status["body"])["error"]
    assert register("203.0.113.1", first) == 200  # a known device is never turned away
    assert call("DELETE", "/device", device=first)[0] == 204  # deleting frees the slot
    assert register("203.0.113.3") == 201


def test_a_drifted_counter_is_corrected_by_a_real_count_before_refusing(table, monkeypatch):
    monkeypatch.setattr(api, "MAX_DEVICES", 3)
    assert register("203.0.113.1") == 201
    table.put_item(Item={"PK": "STATS#devices", "SK": "COUNT", "n": 3})  # devices expired by TTL never decremented it
    assert register("203.0.113.2") == 201
    assert counter(table, "STATS#devices", "COUNT") == 2


def test_a_full_service_is_confirmed_by_the_real_count(table, monkeypatch):
    monkeypatch.setattr(api, "MAX_DEVICES", 2)
    assert register("203.0.113.1") == 201 and register("203.0.113.2") == 201
    table.put_item(Item={"PK": "STATS#devices", "SK": "COUNT", "n": 7})
    assert register("203.0.113.3") == 503


def test_the_device_count_query_pages(table, monkeypatch):
    monkeypatch.setattr(api, "MAX_DEVICES", 1)
    first = str(uuid.uuid4())
    assert register("203.0.113.1", first) == 201
    real = table.query
    calls = []
    last_key = {"PK": device_pk(first), "SK": "PROFILE", "gsi1pk": "DEVICES", "gsi1sk": device_pk(first)}

    def paged(**kwargs):
        calls.append(kwargs.get("ExclusiveStartKey"))
        if kwargs.get("Select") == "COUNT" and len(calls) == 1:
            return {"Count": 1, "LastEvaluatedKey": last_key}  # page one counts the device, then asks for the next page
        return real(**kwargs)

    monkeypatch.setattr(
        api, "_table", lambda: type("T", (), {"__getattr__": lambda s, n: getattr(table, n), "query": staticmethod(paged)})()
    )
    assert register("203.0.113.2") == 503 and calls[1] == last_key


# --- push keys -----------------------------------------------------------------------------------------------------------


@pytest.fixture
def device() -> str:
    d = str(uuid.uuid4())
    assert call("PUT", "/device", device=d)[0] == 201
    return d


def test_p256dh_must_be_a_real_point_on_the_curve(device):
    good = push_subscription()
    off_curve = webpush.b64url(b"\x04" + b"\x01" * 64)  # 65 bytes, right prefix, not a point of P-256
    for p256dh in (off_curve, webpush.b64url(b"\x00" * 65), webpush.b64url(b"\x02" + b"\x01" * 64)):
        sub = {**good, "keys": {**good["keys"], "p256dh": p256dh}}
        assert call("PUT", "/subscription", sub, device)[0] == 400, p256dh
    assert call("GET", "/settings", device=device)[1]["notifications"] is False
    assert call("PUT", "/subscription", good, device)[0] == 200


def test_auth_must_be_16_bytes(device):
    good = push_subscription()
    for auth in (webpush.b64url(b"x" * 15), webpush.b64url(b"x" * 17), webpush.b64url(b"")):
        assert call("PUT", "/subscription", {**good, "keys": {**good["keys"], "auth": auth}}, device)[0] == 400


def test_a_new_subscription_resets_the_failure_count(table, device):
    pk = device_pk(device)
    table.update_item(
        Key={"PK": pk, "SK": "PROFILE"}, UpdateExpression="SET pushFailures = :n", ExpressionAttributeValues={":n": 4}
    )
    assert call("PUT", "/subscription", push_subscription(), device)[0] == 200
    assert "pushFailures" not in table.get_item(Key={"PK": pk, "SK": "PROFILE"})["Item"]


def test_valid_keys_helper():
    public = ec.generate_private_key(ec.SECP256R1()).public_key()
    point = public.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    auth = webpush.b64url(b"0123456789abcdef")
    assert webpush.valid_keys(webpush.b64url(point), auth)
    assert not webpush.valid_keys("!!!", auth) and not webpush.valid_keys(webpush.b64url(point), "!")
    assert not webpush.valid_keys(webpush.b64url(point[:-1]), auth)
