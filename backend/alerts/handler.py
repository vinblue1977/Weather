"""Lambda entry point for the EventBridge rule (every minute)."""

import logging
import os
import time
from typing import Any

import boto3

from alerts import nws, poller

logging.getLogger().setLevel(logging.INFO)
log = logging.getLogger(__name__)

SAFETY_MARGIN = 10.0  # seconds: longer than one push request can take (5 s timeout) plus saving its state


def handler(event: Any, context: Any) -> dict[str, int]:
    dynamodb: Any = boto3.resource("dynamodb")
    table = dynamodb.Table(os.environ["TABLE_NAME"])
    # No push starts in the last seconds of the Lambda's time, so every push that did start is recorded before it ends.
    remaining = context.get_remaining_time_in_millis() / 1000 if hasattr(context, "get_remaining_time_in_millis") else 40.0
    deadline = time.monotonic() + max(0.0, remaining - SAFETY_MARGIN)
    stats = poller.run(table, nws.fetch_point, int(time.time()), deadline=deadline)
    if stats["sent"] or stats["cancelled"] or stats["failed"]:  # quiet runs write no log line
        log.info("poll: points=%(points)d failed=%(failed)d sent=%(sent)d cancelled=%(cancelled)d", stats)
    return stats
