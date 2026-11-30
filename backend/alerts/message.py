"""The notification for one alert: serious wording, one `tag` per alert thread so a phone replaces instead of stacking."""

import hashlib
from datetime import datetime
from typing import Any

URL = "/#alerts"  # where tapping the notification opens the app


def tag_for(thread: str) -> str:
    """Same thread (an alert and its NWS updates) => same tag. Also fits the push `Topic` header (32 URL-safe characters)."""
    return "wx" + hashlib.sha256(thread.encode()).hexdigest()[:24]


def _until(alert: dict[str, Any]) -> str:
    """ "In effect until 4:30 PM" in the alert's own local time (NWS timestamps carry the local UTC offset)."""
    try:
        when = datetime.fromisoformat(alert["end_text"])
    except KeyError, ValueError:
        return ""
    return f"In effect until {when.strftime('%I:%M %p').lstrip('0')}."


def _places(cities: list[str]) -> str:
    names = sorted(set(cities))
    return ", ".join(names[:2]) + (f" and {len(names) - 2} more" if len(names) > 2 else "")


def _sentences(*parts: str) -> str:
    texts = [p.strip() for p in parts if p and p.strip()]
    return " ".join(t if t[-1] in ".!?" else t + "." for t in texts)


def _rating(alert: dict[str, Any]) -> str:
    known = [v for v in (alert["severity"], alert["urgency"]) if v != "Unknown"]
    return f"{', '.join(known)}." if known else ""


def build(kind: str, alert: dict[str, Any], thread: str, cities: list[str]) -> dict[str, Any]:
    """kind: new | upgrade | update | cancel. `alert` is nws.parse's output (or the stored copy, for cancel)."""
    event, where, area = alert["event"], _places(cities), alert["area"]
    if kind == "new":
        title, body = f"{event} for {where}", _sentences(_rating(alert), area, _until(alert))
    elif kind == "upgrade":
        title, body = (
            f"Upgraded: {event} for {where}",
            _sentences(f"Now {_rating(alert)}" if _rating(alert) else "", area, _until(alert)),
        )
    elif kind == "update":
        title, body = (
            f"Updated: {event} for {where}",
            _sentences("The National Weather Service updated this alert.", area, _until(alert)),
        )
    elif kind == "cancel":
        title, body = (
            f"All clear: {event} for {where}",
            f"The National Weather Service cancelled the {event}" + (f" for {area}." if area else "."),
        )
    else:
        raise ValueError(kind)
    return {
        "title": title[:100],
        "body": body[:220],
        "tag": tag_for(thread),
        "url": URL,
        "kind": kind,
        "severity": alert["severity"],
    }


def delivery(alert: dict[str, Any], kind: str, thread: str, now: int) -> dict[str, Any]:
    """Push-service delivery options. Extreme or immediate alerts: high urgency and a long TTL (until the alert ends,
    at most a day), so a phone that is off for a while still gets them. Everything else waits at most an hour."""
    topic = tag_for(thread)
    if kind != "cancel" and (alert["severity"] == "Extreme" or alert["urgency"] == "Immediate"):
        return {"urgency": "high", "ttl": max(3600, min(86400, alert["ends"] - now)), "topic": topic}
    return {"urgency": "normal", "ttl": 3600, "topic": topic}
