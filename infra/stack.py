"""The Weather stack: data table, the API (a Lambda function URL) and the severe-weather alert poller.

Free tier only: no API Gateway (its free tier ends after 12 months; a function URL is free), no autoscaling, no
point-in-time recovery, no customer-managed KMS keys, one CloudWatch alarm, one-week log retention.
"""

import re
from pathlib import Path

from aws_cdk import CfnOutput, Duration, RemovalPolicy, Stack
from aws_cdk import aws_cloudwatch as cloudwatch
from aws_cdk import aws_cloudwatch_actions as cw_actions
from aws_cdk import aws_dynamodb as dynamodb
from aws_cdk import aws_events as events
from aws_cdk import aws_events_targets as targets
from aws_cdk import aws_iam as iam
from aws_cdk import aws_lambda as lambda_
from aws_cdk import aws_logs as logs
from aws_cdk import aws_sns as sns
from aws_cdk import aws_sns_subscriptions as subs
from cdk_nag import NagPackSuppression, NagSuppressions
from constructs import Construct

from infra.deploy_role import DeployRole
from infra.push import VAPID_PARAM, grant_vapid
from infra.web import Web

INDEX = "ByKind"  # repeated from backend/alerts/model.py (the CDK app does not import backend code); a test keeps them equal
SITE_ORIGIN = re.compile(r"https://[A-Za-z0-9.-]+(:\d+)?|http://localhost(:\d+)?")
READ_WRITE = ["GetItem", "PutItem", "UpdateItem", "DeleteItem", "Query"]


class WeatherStack(Stack):
    def __init__(self, scope: Construct, construct_id: str, **kwargs) -> None:
        super().__init__(scope, construct_id, **kwargs)

        # One table for everything: devices, their cities and settings, and the alerts already sent.
        # Free tier only: fixed provisioned capacity (the always-free allowance is 25 read + 25 write units per account),
        # no point-in-time recovery (billed per GB) and no autoscaling (its target-tracking alarms bill past 10).
        # Table 5/5 plus the index 2/2 = 7/7 units, so later tables still fit under the allowance.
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
        # Sparse index for the poller: the cities with alerts on and the open alerts, one query each instead of a scan.
        self.table.add_global_secondary_index(
            index_name=INDEX,
            partition_key=dynamodb.Attribute(name="gsi1pk", type=dynamodb.AttributeType.STRING),
            sort_key=dynamodb.Attribute(name="gsi1sk", type=dynamodb.AttributeType.STRING),
            projection_type=dynamodb.ProjectionType.ALL,
            read_capacity=2,
            write_capacity=2,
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
        topic = self._alert_topic()
        # Locked runtime dependencies (layer/requirements-layer.txt), built by `make layer`.
        layer_dir = self.node.try_get_context("layerDir") or "build/layer"
        if not Path(layer_dir).is_dir():
            raise FileNotFoundError(f"Lambda layer not found at {layer_dir}; run `make layer` first")
        self.layer = lambda_.LayerVersion(
            self,
            "Deps",
            code=lambda_.Code.from_asset(layer_dir),
            compatible_runtimes=[lambda_.Runtime.PYTHON_3_14],
            compatible_architectures=[lambda_.Architecture.ARM_64],
            description="Locked runtime dependencies (layer/requirements-layer.txt)",
        )
        self.poller = self._poller(topic)
        self.api = self._api()
        # GitHub Actions deploy role, only when the githubRepo context is set
        DeployRole(self, "DeployRole", invoke_functions=[self.api, self.poller])  # pyright: ignore[reportArgumentType]

    def _function(self, name: str, handler: str, timeout: int, concurrency: int, **kwargs) -> lambda_.Function:
        """An arm64 Lambda with one-week logs, the shared layer and read access to the Web Push key."""
        fn = lambda_.Function(
            self,
            name,
            runtime=lambda_.Runtime.PYTHON_3_14,
            architecture=lambda_.Architecture.ARM_64,
            handler=handler,
            code=lambda_.Code.from_asset("backend", exclude=["**/__pycache__"]),
            memory_size=256,
            timeout=Duration.seconds(timeout),
            reserved_concurrent_executions=concurrency,
            environment={
                "TABLE_NAME": self.table.table_name,
                "VAPID_KEY_PARAM": VAPID_PARAM,
                "VAPID_SUBJECT": "https://github.com/vinblue1977/Weather",
            },
            layers=[self.layer],  # pyright: ignore[reportArgumentType]
            log_group=logs.LogGroup(
                self, f"{name}Logs", retention=logs.RetentionDays.ONE_WEEK, removal_policy=RemovalPolicy.DESTROY
            ),
            **kwargs,
        )
        grant_vapid(fn)
        NagSuppressions.add_resource_suppressions(
            fn,
            [
                NagPackSuppression(
                    id="AwsSolutions-L1",
                    reason=(
                        "Pinned to Python 3.14, the version the code, tests and layer wheels (make layer) are built "
                        "and checked on; move to the newer runtime together with them"
                    ),
                ),
                NagPackSuppression(
                    id="AwsSolutions-IAM4",
                    reason="AWSLambdaBasicExecutionRole only allows writing this function's logs",
                    applies_to=["Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"],
                ),
            ],
            apply_to_children=True,
        )
        return fn

    def _grant_table(self, fn: lambda_.Function, actions: list[str], *, index: bool = False) -> None:
        """Only the DynamoDB actions the function uses, on this table (and the one index, where it queries it)."""
        resources = [self.table.table_arn]
        if index:
            resources.append(f"{self.table.table_arn}/index/{INDEX}")
        fn.add_to_role_policy(iam.PolicyStatement(actions=[f"dynamodb:{a}" for a in actions], resources=resources))

    def _poller(self, topic: sns.Topic) -> lambda_.Function:
        """Every minute: ask NWS about each saved city and push new, changed and cancelled severe-weather alerts."""
        fn = self._function(
            "Poller",
            "alerts.handler.handler",
            timeout=45,  # under the 1-minute schedule; NWS requests stop after 20 s (FETCH_BUDGET), 15 s per point
            concurrency=1,  # runs never overlap, so two runs cannot both announce the same alert
            retry_attempts=0,  # a throttled or failed minute is skipped, not queued behind the next one
        )
        self._grant_table(fn, [*READ_WRITE, "BatchGetItem"], index=True)
        rule = events.Rule(self, "PollerSchedule", schedule=events.Schedule.rate(Duration.minutes(1)))
        rule.add_target(targets.LambdaFunction(fn, retry_attempts=0))  # pyright: ignore[reportArgumentType]
        # The only alarm. It fires when the poller errors, or does not run at all, for 15 minutes in a row: a silent
        # poller means missed warnings. NWS being down for every city counts as an error too.
        metrics = {"e": fn.metric_errors(period=Duration.minutes(5)), "i": fn.metric_invocations(period=Duration.minutes(5))}
        broken = cloudwatch.MathExpression(
            expression="FILL(e,0) + IF(FILL(i,0) < 1, 1, 0)", using_metrics=metrics, period=Duration.minutes(5)
        )
        broken.create_alarm(
            self,
            "PollerBroken",
            threshold=1,
            evaluation_periods=3,
            datapoints_to_alarm=3,
            comparison_operator=cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
            treat_missing_data=cloudwatch.TreatMissingData.BREACHING,
            alarm_description="The severe-weather alert poller is failing or not running; warnings are being missed",
        ).add_alarm_action(cw_actions.SnsAction(topic))  # pyright: ignore[reportArgumentType]
        CfnOutput(self, "PollerFunction", value=fn.function_name)
        return fn

    def _api(self) -> lambda_.Function:
        """The app's API as a Lambda function URL: free, unlike API Gateway after its first year."""
        fn = self._function("Api", "api.handler.handler", timeout=10, concurrency=5)
        # ConditionCheckItem: a city is written in a transaction that first checks the device still exists.
        self._grant_table(fn, [*READ_WRITE, "BatchWriteItem", "ConditionCheckItem"])
        # Query only on the index: the open alerts (to delete a device's data) and the device count at the cap.
        index_arn = f"{self.table.table_arn}/index/{INDEX}"
        fn.add_to_role_policy(iam.PolicyStatement(actions=["dynamodb:Query"], resources=[index_arn]))
        origin: str = self.node.try_get_context("siteOrigin") or ""
        if origin and not SITE_ORIGIN.fullmatch(origin):
            raise ValueError("siteOrigin must be an origin such as https://example.com (no path, no trailing slash)")
        # The URL has no login by design (a device proves itself with a secret ID in the Authorization header, which the
        # handler checks on every route but registration). Blast radius: the reserved concurrency above caps parallel
        # invocations at 5 (extra requests are throttled, so a flood cannot run up Lambda or DynamoDB use); the handler caps
        # body size, validates every field, limits sign-ups per day and test pushes per device; the role can only touch this
        # table and read one SSM parameter. CORS allows only the site's origin; with none configured, browsers are refused.
        url = fn.add_function_url(
            auth_type=lambda_.FunctionUrlAuthType.NONE,
            cors=lambda_.FunctionUrlCorsOptions(
                allowed_origins=[origin],
                allowed_methods=[getattr(lambda_.HttpMethod, m) for m in ("GET", "POST", "PUT", "PATCH", "DELETE")],
                allowed_headers=["authorization", "content-type"],
                max_age=Duration.hours(1),
            )
            if origin
            else None,
        )
        CfnOutput(self, "ApiUrl", value=url.url)
        CfnOutput(self, "ApiFunction", value=fn.function_name)
        return fn

    def _alert_topic(self) -> sns.Topic:
        topic = sns.Topic(self, "AlertTopic", enforce_ssl=True)
        alert_email: str = self.node.try_get_context("alertEmail") or ""  # never committed: pass `-c alertEmail=...` at deploy
        if alert_email:
            topic.add_subscription(subs.EmailSubscription(alert_email))  # pyright: ignore[reportArgumentType]
        NagSuppressions.add_resource_suppressions(
            topic,
            [
                NagPackSuppression(
                    id="AwsSolutions-SNS2",
                    reason=(
                        "AWS-managed keys only: the aws/sns key cannot be used by CloudWatch alarms, and a customer-managed "
                        "key costs $1/month. Alarm messages hold no secrets and the topic requires TLS"
                    ),
                )
            ],
        )
        return topic
