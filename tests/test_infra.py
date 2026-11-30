"""Infrastructure tests: the stack synthesizes, passes cdk-nag, and every taggable resource carries the required tags."""

import json
from pathlib import Path

import aws_cdk as cdk
from aws_cdk.assertions import Annotations, Match, Template
from cdk_nag import AwsSolutionsChecks

from infra.stack import WeatherStack
from infra.tags import REQUIRED_TAGS, apply_tags

# The same feature flags as a real synth, so tests render the template the way a deploy does.
CDK_CONTEXT = {k: v for k, v in json.loads(Path("cdk.json").read_text())["context"].items() if k.startswith("@")}


def _build() -> tuple[WeatherStack, Template]:
    app = cdk.App(context=CDK_CONTEXT)
    stack = WeatherStack(app, "Weather", env=cdk.Environment(account="123456789012", region="us-east-2"))
    apply_tags(app)
    cdk.Aspects.of(app).add(AwsSolutionsChecks())
    return stack, Template.from_stack(stack)


def test_cdk_nag_has_no_errors() -> None:
    stack, _ = _build()
    assert Annotations.from_stack(stack).find_error("*", Match.string_like_regexp("AwsSolutions-.*")) == []


def test_table_is_protected_and_inside_the_free_tier() -> None:
    _, template = _build()
    template.has_resource("AWS::DynamoDB::Table", {"DeletionPolicy": "Retain"})
    template.has_resource_properties(
        "AWS::DynamoDB::Table",
        {
            "DeletionProtectionEnabled": True,
            "BillingMode": Match.absent(),  # provisioned: on-demand is not in the free tier
            "TimeToLiveSpecification": {"AttributeName": "ttl", "Enabled": True},
            "PointInTimeRecoverySpecification": Match.absent(),  # PITR bills per GB
        },
    )


def test_provisioned_capacity_fits_the_always_free_allowance() -> None:
    """25 read and 25 write units are always free per account; stay well under so later tables fit too."""
    _, template = _build()
    reads = writes = 0
    for table in template.find_resources("AWS::DynamoDB::Table").values():
        throughput = table["Properties"]["ProvisionedThroughput"]
        reads += throughput["ReadCapacityUnits"]
        writes += throughput["WriteCapacityUnits"]
    assert 0 < reads <= 25
    assert 0 < writes <= 25


def _tags(raw: object) -> dict[str, str] | None:
    """A resource's Tags as a dict, whether CloudFormation takes a list of Key/Value pairs or a map; None if it has no Tags."""
    if isinstance(raw, list):
        return {t["Key"]: t["Value"] for t in raw}
    if isinstance(raw, dict):
        return dict(raw)
    return None


def test_every_taggable_resource_has_the_required_tags() -> None:
    _, template = _build()
    tagged = 0
    for logical_id, resource in template.to_json()["Resources"].items():
        tags = _tags(resource.get("Properties", {}).get("Tags"))
        if tags is None:
            continue  # a resource type without tag support
        tagged += 1
        assert tags == REQUIRED_TAGS, f"{logical_id} is missing required tags: {REQUIRED_TAGS.items() - tags.items()}"
    assert tagged >= 1, "no tagged resources found: the tag check would pass vacuously"
