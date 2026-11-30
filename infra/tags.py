"""The tags every AWS resource carries. Applied once to the whole CDK app, so new resources inherit them."""

from aws_cdk import Tags
from constructs import Construct

# Keys are lowercase. Activate them as cost allocation tags in the Billing console.
REQUIRED_TAGS: dict[str, str] = {
    "project": "weather",
    "application": "weather-pwa",
    "environment": "production",
    "managed-by": "cdk",
    "repository": "vinblue1977/Weather",
}


def apply_tags(scope: Construct) -> None:
    for key, value in REQUIRED_TAGS.items():
        Tags.of(scope).add(key, value)
