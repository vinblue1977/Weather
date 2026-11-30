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


def fetch_point(point: str) -> list[dict[str, Any]]:
    """Active alerts at "lat,lon" (as GeoJSON features). Raises NwsError once the retries are used up.

    A point NWS does not cover (400/404) is not an error: it simply has no alerts.
    """
    url = f"{URL}?{urllib.parse.urlencode({'point': point}, safe=',')}"
    last: Exception | None = None
    for attempt in range(len(RETRY_DELAYS) + 1):
        if attempt:
            time.sleep(RETRY_DELAYS[attempt - 1])
        try:
            features = json.loads(_get(url)).get("features", [])
            return features if isinstance(features, list) else []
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


def parse(feature: dict[str, Any], now: int) -> dict[str, Any] | None:
    """The fields we use from one alert, or None for what must not notify (tests, cancel messages, already over)."""
    props = feature.get("properties") or {}
    alert_id = props.get("id") or feature.get("id")
    if not alert_id or props.get("status") not in (None, "Actual") or props.get("messageType") == "Cancel":
        return None
    sent = _epoch(props.get("sent")) or now
    ends = _epoch(props.get("ends")) or _epoch(props.get("expires"))
    if ends is None or ends <= now:
        return None  # no end time to tell people, or it is over
    refs = props.get("references") or []
    return {
        "id": str(alert_id),
        "event": str(props.get("event") or "Weather alert")[:80],
        "severity": props.get("severity") if props.get("severity") in ("Minor", "Moderate", "Severe", "Extreme") else "Unknown",
        "urgency": props.get("urgency") or "Unknown",
        "area": str(props.get("areaDesc") or "")[:160],
        "headline": str(props.get("headline") or "")[:200],
        "sent": sent,
        "ends": ends,
        "end_text": str(props.get("ends") or props.get("expires")),  # keeps NWS's local UTC offset for the message
        "references": [str(r["identifier"]) for r in refs if isinstance(r, dict) and r.get("identifier")],  # the replaced ids
    }
