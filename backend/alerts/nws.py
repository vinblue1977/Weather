"""National Weather Service alerts client: active alerts for one point, tolerant of NWS being flaky."""

import email.utils
import json
import logging
import random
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
MAX_ATTEMPTS = 3
BACKOFF_BASE = 0.5  # seconds before the 2nd attempt; doubles each time, then jittered to 50-100 %
BACKOFF_MAX = 4.0
RETRY_AFTER_CAP = 5.0  # a longer Retry-After fails the point at once: the next minute's run tries again
# Seconds for all attempts and waits of one point. Points queued behind the 8 workers can still be cut off by
# poller.FETCH_BUDGET (20 s) as before; the Lambda timeout is 45 s.
POINT_BUDGET = 15.0
MIN_REQUEST_TIME = 1.0  # no request is started with less than this left of the budget


class NwsError(Exception):
    """NWS could not be reached or answered with an error even after retries."""


def _get(url: str, timeout: float = TIMEOUT) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/geo+json"})  # noqa: S310
    with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310 - fixed https host
        return response.read(2_000_000)


def _features(data: Any) -> list[dict[str, Any]]:
    """The alert features of a response body. A body of the wrong shape fails this point (NwsError), nothing else."""
    if not isinstance(data, dict):
        raise NwsError("NWS answered with an unexpected body")
    features = data.get("features", [])
    if not isinstance(features, list):
        raise NwsError("NWS answered with an unexpected body")
    return [f for f in features if isinstance(f, dict)]  # one malformed entry must not hide the others


def _retry_after(error: Exception) -> float | None:
    """The server's Retry-After in seconds (a number, or an HTTP-date counted from now), or None if absent or junk."""
    if not isinstance(error, urllib.error.HTTPError) or error.headers is None:
        return None
    value = str(error.headers.get("Retry-After", "")).strip()
    try:
        return max(0.0, float(value))
    except ValueError:
        pass
    try:
        return max(0.0, email.utils.parsedate_to_datetime(value).timestamp() - time.time())
    except ValueError:
        return None


def _describe(error: Exception | None) -> str:
    """What failed, for the error and the log: the HTTP status, or the exception type. No URL, no point."""
    return f"HTTP {error.code}" if isinstance(error, urllib.error.HTTPError) else type(error).__name__


def _delay(attempt: int, error: Exception) -> float:
    """Seconds to wait before the next attempt: exponential backoff with jitter, or Retry-After if longer."""
    backoff = min(BACKOFF_MAX, BACKOFF_BASE * 2**attempt)
    delay = backoff * (0.5 + random.random() / 2)  # noqa: S311 - jitter, not security
    return max(delay, _retry_after(error) or 0.0)


def fetch_point(point: str) -> list[dict[str, Any]]:
    """Active alerts at "lat,lon" (as GeoJSON features). Raises NwsError once the retries are used up.

    Only transient failures are retried (timeouts, connection errors, 429, 5xx, a body that is not JSON), at most
    MAX_ATTEMPTS times and within POINT_BUDGET seconds. A point NWS does not cover (400/404) is not an error: it simply
    has no alerts. Any other 4xx, or a reply that is not the expected JSON object, fails this point at once.
    """
    url = f"{URL}?{urllib.parse.urlencode({'point': point}, safe=',')}"
    start = time.monotonic()
    last: Exception | None = None
    attempts = 0
    for attempt in range(MAX_ATTEMPTS):
        if attempt:
            error = last or NwsError()
            if (_retry_after(error) or 0.0) > RETRY_AFTER_CAP:
                break  # NWS asked for a longer pause than we take: do not hammer it
            wait = _delay(attempt - 1, error)
            if time.monotonic() - start + wait + MIN_REQUEST_TIME > POINT_BUDGET:
                break  # no time for another wait and request
            time.sleep(wait)
        attempts += 1
        remaining = POINT_BUDGET - (time.monotonic() - start)
        try:
            features = _features(json.loads(_get(url, max(MIN_REQUEST_TIME, min(TIMEOUT, remaining)))))
        except urllib.error.HTTPError as exc:
            if exc.code in (400, 404):
                features = []
            elif exc.code != 429 and exc.code < 500:
                raise NwsError(f"NWS answered {exc.code}") from exc
            else:
                last = exc
                continue
        except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:  # ValueError: a body that is not JSON
            last = exc
            continue
        if attempts > 1:
            log.warning("NWS point recovered after %d attempts (last error %s)", attempts, _describe(last))
        return features
    log.warning("NWS point abandoned after %d attempt(s) (last error %s)", attempts, _describe(last))
    raise NwsError(f"NWS unavailable: {_describe(last)}")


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
