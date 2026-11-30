"""Builders for the tests: NWS alert features and devices in a fake table. Everything here is made up."""

from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from alerts.model import city_id, device_pk, point_key

NOW = 1_800_000_000  # an arbitrary "now" for the poller tests
CST = timezone(timedelta(hours=-6))
INDY = (39.7684, -86.1581)
CHICAGO = (41.8781, -87.6298)
DENVER = (39.7392, -104.9903)

SUBSCRIPTION = {"endpoint": "https://web.push.apple.com/device-1", "keys": {"p256dh": "A" * 87, "auth": "B" * 22}}


def iso(epoch: int) -> str:
    return datetime.fromtimestamp(epoch, CST).isoformat()


def feature(
    alert_id: str = "urn:oid:A1",
    *,
    event: str = "Tornado Warning",
    severity: str = "Extreme",
    urgency: str = "Immediate",
    sent: int = NOW - 60,
    ends: int = NOW + 3600,
    references: list[str] | None = None,
    **props: Any,
) -> dict[str, Any]:
    return {
        "id": f"https://api.weather.gov/alerts/{alert_id}",
        "properties": {
            "id": alert_id,
            "areaDesc": "Marion, IN",
            "sent": iso(sent),
            "expires": iso(ends),
            "ends": iso(ends),
            "status": "Actual",
            "messageType": "Alert",
            "severity": severity,
            "urgency": urgency,
            "event": event,
            "headline": f"{event} issued",
            "references": [{"identifier": r, "@id": f"https://api.weather.gov/alerts/{r}"} for r in references or []],
        }
        | props,
    }


def add_device(
    table: Any,
    device_id: str = "device-1",
    *,
    cities: list[tuple[str, tuple[float, float]]] | None = None,
    min_severity: str | None = None,
    all_clear: bool | None = None,
    subscribed: bool = True,
    alerts: bool = True,
) -> str:
    """A registered device with cities, as the API stores them. Returns its key."""
    pk = device_pk(device_id)
    profile: dict[str, Any] = {"PK": pk, "SK": "PROFILE", "ttl": NOW + 90 * 86400}
    if min_severity:
        profile["minSeverity"] = min_severity
    if all_clear is not None:
        profile["allClear"] = all_clear
    if subscribed:
        profile["subscription"] = {**SUBSCRIPTION, "endpoint": f"https://web.push.apple.com/{device_id}"}
    table.put_item(Item=profile)
    for name, (lat, lon) in cities or []:
        cid = city_id(lat, lon)
        item: dict[str, Any] = {
            "PK": pk,
            "SK": f"CITY#{cid}",
            "name": name,
            "lat": Decimal(str(lat)),
            "lon": Decimal(str(lon)),
            "point": point_key(lat, lon),
            "alerts": alerts,
            "ttl": NOW + 90 * 86400,
        }
        if alerts:
            item |= {"gsi1pk": "CITIES", "gsi1sk": f"{pk}#CITY#{cid}"}
        table.put_item(Item=item)
    return pk
