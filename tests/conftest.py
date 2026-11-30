from typing import Any

import boto3
import pytest
from moto import mock_aws


@pytest.fixture
def table(monkeypatch: pytest.MonkeyPatch):
    """A fake DynamoDB table shaped like the stack's (PK/SK, TTL attribute, the ByKind index)."""
    for name, value in {
        "AWS_DEFAULT_REGION": "us-east-2",
        "AWS_ACCESS_KEY_ID": "testing",
        "AWS_SECRET_ACCESS_KEY": "testing",
        "TABLE_NAME": "weather-test",
        "VAPID_KEY_PARAM": "/weather/vapid-private-key",
        "VAPID_SUBJECT": "https://example.com",
    }.items():
        monkeypatch.setenv(name, value)
    with mock_aws():
        dynamodb: Any = boto3.resource("dynamodb")
        t = dynamodb.create_table(
            TableName="weather-test",
            KeySchema=[{"AttributeName": "PK", "KeyType": "HASH"}, {"AttributeName": "SK", "KeyType": "RANGE"}],
            AttributeDefinitions=[{"AttributeName": n, "AttributeType": "S"} for n in ("PK", "SK", "gsi1pk", "gsi1sk")],
            BillingMode="PAY_PER_REQUEST",
            GlobalSecondaryIndexes=[
                {
                    "IndexName": "ByKind",
                    "KeySchema": [
                        {"AttributeName": "gsi1pk", "KeyType": "HASH"},
                        {"AttributeName": "gsi1sk", "KeyType": "RANGE"},
                    ],
                    "Projection": {"ProjectionType": "ALL"},
                }
            ],
        )
        yield t
