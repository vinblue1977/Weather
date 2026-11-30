"""Lambda entry point for the EventBridge rule (every minute)."""

import logging
import os
import time
from typing import Any

import boto3

from alerts import nws, poller

logging.getLogger().setLevel(logging.INFO)
log = logging.getLogger(__name__)


def handler(event: Any, context: Any) -> dict[str, int]:
    dynamodb: Any = boto3.resource("dynamodb")
    table = dynamodb.Table(os.environ["TABLE_NAME"])
    stats = poller.run(table, nws.fetch_point, int(time.time()))
    if stats["sent"] or stats["cancelled"] or stats["failed"]:  # quiet runs write no log line
        log.info("poll: points=%(points)d failed=%(failed)d sent=%(sent)d cancelled=%(cancelled)d", stats)
    return stats
