"""National Weather Service alerts client: active alerts for one point, tolerant of NWS being flaky."""

import json
import logging
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from typing import Any

log = logging.getLogger(__name__)

URL = "https://api.weather.gov/alerts/active"
# NWS asks every client to identify itself. No personal contact details: the project page is the contact.
USER_AGENT = "weather-pwa (github.com/vinblue1977/Weather)"
TIMEOUT = 6
RETRY_DELAYS = (0.5, 1.5)  # seconds before the 2nd and 3rd attempt


class NwsError(Exception):
    """NWS could not be reached or answered with an error even after retries."""


def _get(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/geo+json"})  # noqa: S310
    with urllib.request.urlopen(request, timeout=TIMEOUT) as response:  # noqa: S310 - fixed https host
        return response.read(2_000_000)


def _features(data: Any) -> list[dict[str, Any]]:
    """The alert features of a response body. A body of the wrong shape fails this point (NwsError), nothing else."""
    if not isinstance(data, dict):
        raise NwsError("NWS answered with an unexpected body")
    features = data.get("features", [])
    if not isinstance(features, list):
        raise NwsError("NWS answered with an unexpected body")
    return [f for f in features if isinstance(f, dict)]  # one malformed entry must not hide the others


def fetch_point(point: str) -> list[dict[str, Any]]:
    """Active alerts at "lat,lon" (as GeoJSON features). Raises NwsError once the retries are used up.

    A point NWS does not cover (400/404) is not an error: it simply has no alerts. A reply that is not the expected
    JSON object is an error for this point only.
    """
    url = f"{URL}?{urllib.parse.urlencode({'point': point}, safe=',')}"
    last: Exception | None = None
    for attempt in range(len(RETRY_DELAYS) + 1):
        if attempt:
            time.sleep(RETRY_DELAYS[attempt - 1])
        try:
            return _features(json.loads(_get(url)))
        except urllib.error.HTTPError as exc:
            if exc.code in (400, 404):
                return []
            if exc.code != 429 and exc.code < 500:
                raise NwsError(f"NWS answered {exc.code}") from exc
            last = exc
        except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:  # ValueError: a body that is not JSON
            last = exc
    raise NwsError(f"NWS unavailable: {type(last).__name__}")


def _epoch(value: Any) -> int | None:
    if not isinstance(value, str):
        return None
    try:
        return int(datetime.fromisoformat(value).timestamp())
    except ValueError:
        return None


def _text(value: Any, limit: int) -> str:
    return value[:limit] if isinstance(value, str) else ""


def parse(feature: dict[str, Any], now: int) -> dict[str, Any] | None:
    """The fields we use from one alert, or None for what must not notify (tests, cancel messages, already over, malformed)."""
    props = feature.get("properties")
    if not isinstance(props, dict):
        return None
    alert_id = props.get("id") or feature.get("id")
    if not alert_id or not isinstance(alert_id, str) or props.get("status") not in (None, "Actual"):
        return None
    if props.get("messageType") == "Cancel":
        return None
    sent = _epoch(props.get("sent")) or now
    # The end time and its text come from the same field: `ends`, or `expires` when `ends` is missing or unreadable.
    ends = end_text = None
    for field in ("ends", "expires"):
        ends = _epoch(props.get(field))
        if ends is not None:
            end_text = props[field]
            break
    if ends is None or end_text is None or ends <= now:
        return None  # no end time to tell people, or it is over
    refs = props.get("references")
    severity, urgency = props.get("severity"), props.get("urgency")
    return {
        "id": alert_id,
        "event": _text(props.get("event"), 80) or "Weather alert",
        "severity": severity if severity in ("Minor", "Moderate", "Severe", "Extreme") else "Unknown",
        "urgency": urgency if urgency in ("Immediate", "Expected", "Future", "Past") else "Unknown",
        "area": _text(props.get("areaDesc"), 160),
        "headline": _text(props.get("headline"), 200),
        "sent": sent,
        "ends": ends,
        "end_text": end_text,  # keeps NWS's local UTC offset for the message
        "references": [r["identifier"] for r in refs if isinstance(r, dict) and isinstance(r.get("identifier"), str)]
        if isinstance(refs, list)
        else [],  # the ids this alert replaces
    }
