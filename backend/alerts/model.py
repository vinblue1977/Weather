"""Table layout and severity vocabulary shared by the API and the alert poller.

One table, keys PK/SK:
  DEVICE#<sha256 of the device ID> / PROFILE      settings, push subscription, activity
  DEVICE#<sha256 of the device ID> / CITY#<id>    one saved city (lat/lon rounded to 4 decimals)
  ALERT#<NWS alert id>             / STATE        what was sent for one alert, and to whom
  STATS#<yyyymmdd>                 / REGISTRATIONS  device sign-ups that day (abuse cap); / IP#<sha256 of the source IP>
  STATS#devices                    / COUNT          registered devices (cap)
A sparse index (`ByKind`: gsi1pk/gsi1sk) holds the cities with alerts on (gsi1pk "CITIES") and the open alerts
(gsi1pk "ALERTS"), so the poller reads them with one query each instead of scanning the table.
"""

import hashlib
from typing import Any

INDEX = "ByKind"
KIND_CITIES = "CITIES"
KIND_ALERTS = "ALERTS"
KIND_DEVICES = "DEVICES"  # profiles, so registered devices can be counted when the counter needs checking

INACTIVE_DEVICE_DAYS = 90
MAX_CITIES = 10
# Personal scale. An alert's record holds one entry (about 150 bytes) per device it was sent to, and DynamoDB items are
# limited to 400 KB, so this keeps the busiest alert's record near 75 KB, far from the limit.
MAX_DEVICES = 500

# NWS severity and urgency, as ranks. Anything NWS leaves "Unknown" ranks lowest.
SEVERITY_RANK = {"Unknown": 0, "Minor": 1, "Moderate": 2, "Severe": 3, "Extreme": 4}
URGENCY_RANK = {"Unknown": 0, "Past": 0, "Future": 1, "Expected": 2, "Immediate": 3}
MIN_SEVERITIES = ("Minor", "Moderate", "Severe", "Extreme")  # what a device may choose as its threshold
DEFAULT_MIN_SEVERITY = "Severe"


def device_pk(device_id: str) -> str:
    """The server keeps only this hash of the device's secret ID."""
    return "DEVICE#" + hashlib.sha256(device_id.encode()).hexdigest()


def forget_sent(table: Any, alert_key: dict[str, str], pk: str) -> None:
    """Removes one device from an alert's record of who was sent it, if the record still exists."""
    try:
        table.update_item(
            Key=alert_key,
            UpdateExpression="REMOVE sent.#device",
            ConditionExpression="attribute_exists(PK)",
            ExpressionAttributeNames={"#device": pk},
        )
    except table.meta.client.exceptions.ConditionalCheckFailedException:
        pass  # the alert was closed meanwhile


def point_key(lat: float, lon: float) -> str:
    """NWS wants at most 4 decimals in a point; two cities that round to the same point share one query."""
    return f"{lat:.4f},{lon:.4f}"


def city_id(lat: float, lon: float) -> str:
    return hashlib.sha256(point_key(lat, lon).encode()).hexdigest()[:12]
