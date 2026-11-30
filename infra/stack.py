"""The Weather stack. Starts with the data table; Lambdas, API, hosting and the alert poller arrive in later PRs."""

from aws_cdk import CfnOutput, RemovalPolicy, Stack
from aws_cdk import aws_dynamodb as dynamodb
from cdk_nag import NagSuppressions
from constructs import Construct

from infra.web import Web


class WeatherStack(Stack):
    def __init__(self, scope: Construct, construct_id: str, **kwargs) -> None:
        super().__init__(scope, construct_id, **kwargs)

        # One table for everything: devices, their cities and settings, and the alerts already sent.
        # Free tier only: fixed provisioned capacity (the always-free allowance is 25 read + 25 write units per account),
        # no point-in-time recovery (billed per GB) and no autoscaling (its target-tracking alarms bill past 10).
        self.table = dynamodb.Table(
            self,
            "Table",
            partition_key=dynamodb.Attribute(name="PK", type=dynamodb.AttributeType.STRING),
            sort_key=dynamodb.Attribute(name="SK", type=dynamodb.AttributeType.STRING),
            billing_mode=dynamodb.BillingMode.PROVISIONED,
            read_capacity=5,
            write_capacity=5,
            deletion_protection=True,
            removal_policy=RemovalPolicy.RETAIN,
            time_to_live_attribute="ttl",
        )
        NagSuppressions.add_resource_suppressions(
            self.table,
            [
                {
                    "id": "AwsSolutions-DDB3",
                    "reason": (
                        "Point-in-time recovery bills per GB and is outside the free tier. "
                        "The data (cities, settings, sent-alert markers) is recreatable."
                    ),
                },
            ],
        )
        CfnOutput(self, "TableName", value=self.table.table_name)

        Web(self, "Web")  # private S3 + CloudFront site (infra/web.py, docs/hosting.md)
