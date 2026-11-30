"""Sends one notification to one device's push subscription and cleans up when the phone has dropped it."""

import functools
import logging
import os
import urllib.error
from typing import Any

import boto3

from push.webpush import Gone, send

log = logging.getLogger(__name__)


@functools.cache
def _private_key() -> str:
    param = boto3.client("ssm").get_parameter(Name=os.environ["VAPID_KEY_PARAM"], WithDecryption=True)
    return param["Parameter"]["Value"]


def remove_subscription(table: Any, pk: str) -> None:
    """The push service said 404/410: the subscription is dead, so forget it (cities and settings stay)."""
    try:
        table.update_item(
            Key={"PK": pk, "SK": "PROFILE"},
            UpdateExpression="REMOVE subscription",
            ConditionExpression="attribute_exists(PK)",
        )
    except table.meta.client.exceptions.ConditionalCheckFailedException:
        pass  # the device was deleted meanwhile


def notify(
    table: Any,
    device: dict[str, Any],
    message: dict[str, Any],
    *,
    ttl: int = 3600,
    urgency: str = "normal",
    topic: str | None = None,
) -> str:
    """Returns "sent", "gone" (subscription removed), "none" (the device has no subscription), "rejected" (the push
    service or the subscription is refused for good: a 3xx or 4xx other than 404/410/429, or unusable keys) or "failed"
    (worth trying again: timeouts, 5xx, 429)."""
    subscription = device.get("subscription")
    if not subscription:
        return "none"
    try:
        send(subscription, message, _private_key(), os.environ["VAPID_SUBJECT"], ttl=ttl, urgency=urgency, topic=topic)
    except Gone:
        remove_subscription(table, device["PK"])
        return "gone"
    except urllib.error.HTTPError as exc:
        log.warning("push failed: HTTP %s", exc.code)
        return "rejected" if 300 <= exc.code < 500 and exc.code != 429 else "failed"
    except ValueError as exc:  # an endpoint off the allow-list, or keys that are not a valid point
        log.warning("push failed: %s", type(exc).__name__)
        return "rejected"
    except Exception as exc:  # one bad device must not stop the others; messages can carry the endpoint, so log only the type
        log.warning("push failed: %s", type(exc).__name__)
        return "failed"
    return "sent"
