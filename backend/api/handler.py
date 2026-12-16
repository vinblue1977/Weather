"""The app's API, behind a Lambda function URL (no login).

A device identifies itself with a random UUID (made by the app, kept in its storage) sent as `Authorization: Bearer <id>`.
The server keeps only the SHA-256 of it, and every key it reads or writes derives from that hash, so a device can only
ever reach its own data. No or malformed ID: 400. A well-formed ID nobody registered: 403.

  PUT    /device              register (idempotent); 201 when new, 200 when it already existed
  DELETE /device              delete all data held for this device: settings, subscription, cities, alert records
  GET    /settings            {minSeverity, allClear, notifications}
  PUT    /settings            {minSeverity?: Minor|Moderate|Severe|Extreme, allClear?: bool}
  PUT    /subscription        a PushSubscription JSON: {endpoint, keys: {p256dh, auth}}
  DELETE /subscription        turn push off for this device
  POST   /test                send a test notification now (at most once a minute)
  GET    /cities              [{id, name, state, lat, lon, alerts}]
  POST   /cities              {name, state?, lat, lon, alerts?: bool}; at most 10, US coordinates only
  PATCH  /cities/{id}         {alerts: bool}
  DELETE /cities/{id}
"""

import base64
import binascii
import functools
import hashlib
import json
import logging
import math
import os
import re
import time
from collections.abc import Callable
from decimal import Decimal
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key

from alerts.model import (
    DEFAULT_MIN_SEVERITY,
    INACTIVE_DEVICE_DAYS,
    INDEX,
    KIND_ALERTS,
    KIND_CITIES,
    KIND_DEVICES,
    MAX_CITIES,
    MAX_DEVICES,
    MIN_SEVERITIES,
    city_id,
    device_pk,
    forget_sent,
    point_key,
)
from push.notify import notify
from push.webpush import allowed_endpoint, valid_keys

log = logging.getLogger(__name__)
logging.getLogger().setLevel(logging.INFO)

MAX_BODY = 4096  # bytes; the biggest legitimate body (a push subscription) is about 600
DAY = 86400
DEVICE_ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")  # a lowercase UUID v4
CITY_PATH = re.compile(r"/cities/([0-9a-f]{12})")
B64URL = re.compile(r"[A-Za-z0-9_-]{1,128}")
STATE = re.compile(r"[A-Z]{2}")
# Alaska to Puerto Rico and Hawaii, west of the Aleutians' date line crossing. A box, not a border: it only has to keep out junk.
LAT_RANGE = (17.5, 72.0)
LON_RANGE = (-180.0, -64.0)


class HttpError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


@functools.cache
def _table() -> Any:
    dynamodb: Any = boto3.resource("dynamodb")
    return dynamodb.Table(os.environ["TABLE_NAME"])


def _now() -> int:
    return int(time.time())


def _response(status: int, body: Any = None) -> dict[str, Any]:
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json", "Cache-Control": "no-store"},
        "body": "" if body is None else json.dumps(body, default=_json),
    }


def _json(value: Any) -> Any:
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    raise TypeError(type(value).__name__)


def _body(event: dict[str, Any]) -> dict[str, Any]:
    raw = event.get("body") or ""
    if len(raw) > MAX_BODY * 2:
        raise HttpError(413, "Request too large")
    if event.get("isBase64Encoded"):
        try:
            raw = base64.b64decode(raw, validate=True).decode()
        except binascii.Error, UnicodeDecodeError:
            raise HttpError(400, "Invalid body") from None
    if len(raw.encode()) > MAX_BODY:
        raise HttpError(413, "Request too large")
    try:
        body = json.loads(raw)
    except ValueError:
        raise HttpError(400, "Body must be JSON") from None
    if not isinstance(body, dict):
        raise HttpError(400, "Body must be a JSON object")
    return body


def _only(body: dict[str, Any], allowed: set[str]) -> None:
    if set(body) - allowed:
        raise HttpError(400, "Unknown field")


def _number(value: Any, low: float, high: float, what: str) -> float:
    if isinstance(value, bool) or not isinstance(value, int | float) or not math.isfinite(value) or not low <= value <= high:
        raise HttpError(400, f"{what} is outside the United States")
    return float(value)


def _flag(body: dict[str, Any], key: str, default: bool | None = None) -> bool:
    value = body.get(key, default)
    if not isinstance(value, bool):
        raise HttpError(400, f"{key} must be true or false")
    return value


def _device_id(event: dict[str, Any]) -> str:
    header = (event.get("headers") or {}).get("authorization", "")
    scheme, _, secret = header.partition(" ")
    if scheme.lower() != "bearer" or not DEVICE_ID.fullmatch(secret):
        raise HttpError(400, "Missing or malformed device ID")
    return secret


def _profile(pk: str) -> dict[str, Any]:
    item = _table().get_item(Key={"PK": pk, "SK": "PROFILE"}).get("Item")
    if item is None:
        raise HttpError(403, "Unknown device")
    return item


def _touch(profile: dict[str, Any], now: int) -> None:
    """Push the 90-day inactivity expiry out, at most once a day (the profile and its cities expire together)."""
    if int(profile.get("ttl", 0)) > now + (INACTIVE_DEVICE_DAYS - 1) * DAY:
        return
    table, ttl = _table(), now + INACTIVE_DEVICE_DAYS * DAY
    keys = table.query(KeyConditionExpression=Key("PK").eq(profile["PK"]), ProjectionExpression="PK, SK")["Items"]
    for key in keys:
        try:
            table.update_item(
                Key=key,
                UpdateExpression="SET #t = :t",
                ConditionExpression="attribute_exists(PK)",
                ExpressionAttributeNames={"#t": "ttl"},
                ExpressionAttributeValues={":t": ttl},
            )
        except table.meta.client.exceptions.ConditionalCheckFailedException:
            pass  # deleted meanwhile
    profile["ttl"] = ttl


def _settings(profile: dict[str, Any]) -> dict[str, Any]:
    return {
        "minSeverity": profile.get("minSeverity", DEFAULT_MIN_SEVERITY),
        "allClear": bool(profile.get("allClear", True)),
        "notifications": bool(profile.get("subscription")),
    }


def _city(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": item["SK"].removeprefix("CITY#"),
        "name": item["name"],
        "state": item.get("state", ""),
        "lat": float(item["lat"]),
        "lon": float(item["lon"]),
        "alerts": bool(item.get("alerts", True)),
    }


def _conflict(table: Any) -> type[Exception]:
    return table.meta.client.exceptions.ConditionalCheckFailedException


# --- routes -----------------------------------------------------------------------------------------------------------


DEVICES_COUNTER = ("STATS#devices", "COUNT")


def _bump(table: Any, key: tuple[str, str], limit: int, ttl: int | None) -> bool:
    """Count one more against a cap; False when the cap is reached. Counter items are one write each (5 WCU table)."""
    names = {"#t": "ttl"} if ttl else None
    try:
        table.update_item(
            Key={"PK": key[0], "SK": key[1]},
            UpdateExpression="SET n = if_not_exists(n, :zero) + :one" + (", #t = :t" if ttl else ""),
            ConditionExpression="attribute_not_exists(n) OR n < :max",
            **({"ExpressionAttributeNames": names} if names else {}),
            ExpressionAttributeValues={":zero": 0, ":one": 1, ":max": limit} | ({":t": ttl} if ttl else {}),
        )
    except _conflict(table):
        return False
    return True


def _release(table: Any, key: tuple[str, str]) -> None:
    """Give a count back (a sign-up that failed, or a device that was deleted)."""
    try:
        table.update_item(
            Key={"PK": key[0], "SK": key[1]},
            UpdateExpression="SET n = n - :one",
            ConditionExpression="n > :zero",
            ExpressionAttributeValues={":zero": 0, ":one": 1},
        )
    except _conflict(table):
        pass


def _reserve_device_slot(table: Any, limit: int) -> bool:
    """The counter drifts upward when DynamoDB's TTL expires a device, so at the cap it is checked against a real count
    (a cheap COUNT query on the sparse index, only when the cap looks reached) before anyone is turned away."""
    if _bump(table, DEVICES_COUNTER, limit, None):
        return True
    counted, kwargs = 0, {"IndexName": INDEX, "KeyConditionExpression": Key("gsi1pk").eq(KIND_DEVICES), "Select": "COUNT"}
    while True:
        page = table.query(**kwargs)
        counted += page["Count"]
        if "LastEvaluatedKey" not in page:
            break
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]
    if counted >= limit:
        return False
    table.put_item(Item={"PK": DEVICES_COUNTER[0], "SK": DEVICES_COUNTER[1], "n": counted})
    return _bump(table, DEVICES_COUNTER, limit, None)


def register(pk: str, profile: dict[str, Any], event: dict[str, Any], now: int) -> tuple[int, Any]:
    table = _table()
    existing = table.get_item(Key={"PK": pk, "SK": "PROFILE"}).get("Item")
    if existing is not None:
        _touch(existing, now)
        return 200, _settings(existing)
    # Sign-ups are capped per source address, per day and in total, so a script cannot fill the table (or the poller's
    # work) with fake devices. Only a hash of the address is stored, and it is never logged. Each count is taken first and
    # given back if the sign-up does not complete, so a lost race or a refusal does not burn a slot.
    day = f"STATS#{time.strftime('%Y%m%d', time.gmtime(now))}"
    source = (event.get("requestContext") or {}).get("http", {}).get("sourceIp") or "unknown"
    ip_key = (day, "IP#" + hashlib.sha256(str(source).encode()).hexdigest())
    day_key = (day, "REGISTRATIONS")
    expiry = now + 3 * DAY
    taken: list[tuple[str, str]] = []
    try:
        for key, limit, ttl, status, problem in (
            (ip_key, int(os.environ.get("REGISTER_IP_LIMIT", "10")), expiry, 429, "Too many new devices from this network today"),
            (
                day_key,
                int(os.environ.get("REGISTER_DAILY_LIMIT", "200")),
                expiry,
                429,
                "Too many new devices today; try again tomorrow",
            ),
            (DEVICES_COUNTER, MAX_DEVICES, None, 503, "This service is at its device limit"),
        ):
            reserved = _reserve_device_slot(table, limit) if key == DEVICES_COUNTER else _bump(table, key, limit, ttl)
            if not reserved:
                raise HttpError(status, problem)
            taken.append(key)
        profile = {
            "PK": pk,
            "SK": "PROFILE",
            "minSeverity": DEFAULT_MIN_SEVERITY,
            "allClear": True,
            "createdAt": now,
            "ttl": now + INACTIVE_DEVICE_DAYS * DAY,
            "gsi1pk": KIND_DEVICES,
            "gsi1sk": pk,
        }
        table.put_item(Item=profile, ConditionExpression="attribute_not_exists(PK)")
    except _conflict(table):  # a parallel request registered it first
        for key in taken:
            _release(table, key)
        return 200, _settings(_profile(pk))
    except Exception:
        for key in taken:
            _release(table, key)
        raise
    return 201, _settings(profile)


def _forget_alert_records(table: Any, pk: str) -> None:
    """The open alerts remember which devices were sent them (so nothing is sent twice): take this device out of each."""
    kwargs: dict[str, Any] = {"IndexName": INDEX, "KeyConditionExpression": Key("gsi1pk").eq(KIND_ALERTS)}
    while True:
        page = table.query(**kwargs)
        for state in page["Items"]:
            if pk in state.get("sent", {}):
                forget_sent(table, {"PK": state["PK"], "SK": state["SK"]}, pk)
        if "LastEvaluatedKey" not in page:
            return
        kwargs["ExclusiveStartKey"] = page["LastEvaluatedKey"]


def _delete_cities(table: Any, pk: str) -> None:
    mine = Key("PK").eq(pk) & Key("SK").begins_with("CITY#")
    keys = table.query(KeyConditionExpression=mine, ProjectionExpression="PK, SK", ConsistentRead=True)["Items"]
    with table.batch_writer() as batch:
        for key in keys:
            batch.delete_item(Key=key)


def delete_device(pk: str, profile: dict[str, Any], event: dict[str, Any], now: int) -> tuple[int, Any]:
    table = _table()
    # Cities first: without them the poller no longer counts this device, so removing it from the alert records cannot
    # make it send an open warning again. The profile goes last: if anything before it fails, the device is still known
    # and asking again finishes the job.
    _delete_cities(table, pk)
    _forget_alert_records(table, pk)
    if table.delete_item(Key={"PK": pk, "SK": "PROFILE"}, ReturnValues="ALL_OLD").get("Attributes"):
        _release(table, DEVICES_COUNTER)
    _delete_cities(table, pk)  # one added meanwhile; with the profile gone, no more can be
    return 204, None


def get_settings(pk: str, profile: dict[str, Any], event: dict[str, Any], now: int) -> tuple[int, Any]:
    return 200, _settings(profile)


def put_settings(pk: str, profile: dict[str, Any], event: dict[str, Any], now: int) -> tuple[int, Any]:
    body = _body(event)
    _only(body, {"minSeverity", "allClear"})
    if not body:
        raise HttpError(400, "Nothing to change")
    sets: dict[str, Any] = {}
    if "minSeverity" in body:
        if body["minSeverity"] not in MIN_SEVERITIES:
            raise HttpError(400, "minSeverity must be Minor, Moderate, Severe or Extreme")
        sets["minSeverity"] = body["minSeverity"]
    if "allClear" in body:
        sets["allClear"] = _flag(body, "allClear")
    table = _table()
    try:
        item = table.update_item(
            Key={"PK": pk, "SK": "PROFILE"},
            UpdateExpression="SET " + ", ".join(f"{k} = :{k}" for k in sets),
            ConditionExpression="attribute_exists(PK)",
            ExpressionAttributeValues={f":{k}": v for k, v in sets.items()},
            ReturnValues="ALL_NEW",
        )["Attributes"]
    except _conflict(table):
        raise HttpError(403, "Unknown device") from None
    return 200, _settings(item)


def put_subscription(pk: str, profile: dict[str, Any], event: dict[str, Any], now: int) -> tuple[int, Any]:
    body = _body(event)
    _only(body, {"endpoint", "keys", "expirationTime"})  # a browser's PushSubscription.toJSON() has these three
    endpoint, keys = body.get("endpoint"), body.get("keys")
    if not isinstance(endpoint, str) or len(endpoint) > 1000 or not allowed_endpoint(endpoint):
        raise HttpError(400, "Not a supported push service")
    if not isinstance(keys, dict) or set(keys) != {"p256dh", "auth"}:
        raise HttpError(400, "keys must hold p256dh and auth")
    p256dh, auth = keys["p256dh"], keys["auth"]
    if not all(isinstance(k, str) and B64URL.fullmatch(k) for k in (p256dh, auth)) or not valid_keys(p256dh, auth):
        raise HttpError(400, "Invalid push keys")  # not 65 bytes forming a P-256 point, or auth not 16 bytes
    table = _table()
    try:
        table.update_item(
            Key={"PK": pk, "SK": "PROFILE"},
            UpdateExpression="SET subscription = :s REMOVE pushFailures",
            ConditionExpression="attribute_exists(PK)",
            ExpressionAttributeValues={":s": {"endpoint": endpoint, "keys": {"p256dh": keys["p256dh"], "auth": keys["auth"]}}},
        )
    except _conflict(table):
        raise HttpError(403, "Unknown device") from None
    return 200, {"notifications": True}


def delete_subscription(pk: str, profile: dict[str, Any], event: dict[str, Any], now: int) -> tuple[int, Any]:
    table = _table()
    try:
        table.update_item(
            Key={"PK": pk, "SK": "PROFILE"}, UpdateExpression="REMOVE subscription", ConditionExpression="attribute_exists(PK)"
        )
    except _conflict(table):
        raise HttpError(403, "Unknown device") from None
    return 200, {"notifications": False}


def test_push(pk: str, profile: dict[str, Any], event: dict[str, Any], now: int) -> tuple[int, Any]:
    if not profile.get("subscription"):
        raise HttpError(409, "Notifications are not turned on for this device")
    table = _table()
    try:  # once a minute per device: this endpoint makes the server call a push service
        table.update_item(
            Key={"PK": pk, "SK": "PROFILE"},
            UpdateExpression="SET lastTest = :now",
            ConditionExpression="attribute_not_exists(lastTest) OR lastTest < :cut",
            ExpressionAttributeValues={":now": now, ":cut": now - 60},
        )
    except _conflict(table):
        raise HttpError(429, "Wait a minute before sending another test") from None
    message = {
        "title": "Test notification",
        "body": "Severe-weather alerts will arrive on this device.",
        "tag": "wx-test",
        "url": "/#alerts",
        "kind": "test",
    }
    outcome = notify(table, profile, message, ttl=300, urgency="high", topic="wxtest")
    if outcome == "gone":
        raise HttpError(410, "This device's push subscription has expired; turn notifications on again")
    if outcome != "sent":
        raise HttpError(502, "The push service did not accept the test")
    return 200, {"sent": True}


def list_cities(pk: str, profile: dict[str, Any], event: dict[str, Any], now: int) -> tuple[int, Any]:
    items = _table().query(KeyConditionExpression=Key("PK").eq(pk) & Key("SK").begins_with("CITY#"))["Items"]
    return 200, [_city(i) for i in sorted(items, key=lambda i: i.get("addedAt", 0))]


def add_city(pk: str, profile: dict[str, Any], event: dict[str, Any], now: int) -> tuple[int, Any]:
    body = _body(event)
    _only(body, {"name", "state", "lat", "lon", "alerts"})
    name, state = body.get("name"), body.get("state", "")
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 80 or not name.isprintable():
        raise HttpError(400, "name must be 1 to 80 printable characters")
    if state != "" and not (isinstance(state, str) and STATE.fullmatch(state)):
        raise HttpError(400, "state must be a two-letter code")
    lat = round(_number(body.get("lat"), *LAT_RANGE, "lat"), 4)
    lon = round(_number(body.get("lon"), *LON_RANGE, "lon"), 4)
    alerts = _flag(body, "alerts", True)
    table, cid = _table(), city_id(lat, lon)
    existing = table.query(KeyConditionExpression=Key("PK").eq(pk) & Key("SK").begins_with("CITY#"), ProjectionExpression="SK")[
        "Items"
    ]
    if f"CITY#{cid}" not in {i["SK"] for i in existing} and len(existing) >= MAX_CITIES:
        raise HttpError(409, f"At most {MAX_CITIES} cities")
    item: dict[str, Any] = {
        "PK": pk,
        "SK": f"CITY#{cid}",
        "name": name.strip(),
        "state": state,
        "lat": Decimal(str(lat)),
        "lon": Decimal(str(lon)),
        "point": point_key(lat, lon),
        "alerts": alerts,
        "addedAt": now,
        "ttl": now + INACTIVE_DEVICE_DAYS * DAY,
    }
    if alerts:
        item |= {"gsi1pk": KIND_CITIES, "gsi1sk": f"{pk}#CITY#{cid}"}
    _put_if_registered(table, item)
    return 201, _city(item)


def _put_if_registered(table: Any, item: dict[str, Any]) -> None:
    """Writes the item only while the device still exists, so a request that overlaps "Delete my data" leaves nothing."""
    client = table.meta.client
    try:
        client.transact_write_items(
            TransactItems=[
                {
                    "ConditionCheck": {
                        "TableName": table.name,
                        "Key": {"PK": item["PK"], "SK": "PROFILE"},
                        "ConditionExpression": "attribute_exists(PK)",
                    }
                },
                {"Put": {"TableName": table.name, "Item": item}},
            ]
        )
    except client.exceptions.TransactionCanceledException as exc:
        if exc.response.get("CancellationReasons", [{}])[0].get("Code") != "ConditionalCheckFailed":
            raise
        # Not 403: the app answers that by registering the device again.
        raise HttpError(409, "This device's data was deleted") from None


def patch_city(pk: str, profile: dict[str, Any], event: dict[str, Any], now: int, cid: str) -> tuple[int, Any]:
    body = _body(event)
    _only(body, {"alerts"})
    alerts = _flag(body, "alerts")
    table = _table()
    if alerts:
        update = "SET alerts = :a, gsi1pk = :k, gsi1sk = :s"
        values: dict[str, Any] = {":a": True, ":k": KIND_CITIES, ":s": f"{pk}#CITY#{cid}"}
    else:
        update, values = "SET alerts = :a REMOVE gsi1pk, gsi1sk", {":a": False}
    try:
        item = table.update_item(
            Key={"PK": pk, "SK": f"CITY#{cid}"},
            UpdateExpression=update,
            ConditionExpression="attribute_exists(PK)",
            ExpressionAttributeValues=values,
            ReturnValues="ALL_NEW",
        )["Attributes"]
    except _conflict(table):
        raise HttpError(404, "No such city") from None
    return 200, _city(item)


def delete_city(pk: str, profile: dict[str, Any], event: dict[str, Any], now: int, cid: str) -> tuple[int, Any]:
    _table().delete_item(Key={"PK": pk, "SK": f"CITY#{cid}"})
    return 204, None


# (method, path) -> handler. /device is the only route that works before the device exists.
ROUTES: dict[tuple[str, str], Callable[..., tuple[int, Any]]] = {
    ("PUT", "/device"): register,
    ("DELETE", "/device"): delete_device,
    ("GET", "/settings"): get_settings,
    ("PUT", "/settings"): put_settings,
    ("PUT", "/subscription"): put_subscription,
    ("DELETE", "/subscription"): delete_subscription,
    ("POST", "/test"): test_push,
    ("GET", "/cities"): list_cities,
    ("POST", "/cities"): add_city,
}
CITY_ROUTES = {"PATCH": patch_city, "DELETE": delete_city}


def _route(event: dict[str, Any]) -> dict[str, Any]:
    http = (event.get("requestContext") or {}).get("http") or {}
    method, path = http.get("method", ""), (event.get("rawPath") or "/").rstrip("/") or "/"
    extra: tuple[str, ...] = ()
    fn = ROUTES.get((method, path))
    if fn is None and (m := CITY_PATH.fullmatch(path)):
        fn, extra = CITY_ROUTES.get(method), (m.group(1),)
    if fn is None:
        known = {p for _, p in ROUTES} | ({path} if CITY_PATH.fullmatch(path) else set())
        raise HttpError(405 if path in known else 404, "No such route")
    device = _device_id(event)
    pk = device_pk(device)
    now = _now()
    profile = {} if fn is register else _profile(pk)  # every route but registration needs a known device
    if profile:
        _touch(profile, now)
    status, body = fn(pk, profile, event, now, *extra)
    return _response(status, body)


def handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    try:
        return _route(event)
    except HttpError as exc:
        return _response(exc.status, {"error": exc.message})
    except Exception as exc:  # never echo internals to the caller, and log only the type: messages can hold device data
        log.error("api error: %s", type(exc).__name__)
        return _response(500, {"error": "Something went wrong"})
