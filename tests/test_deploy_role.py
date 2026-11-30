"""The GitHub deploy role: trusts one repo's production environment and can only assume the CDK bootstrap roles."""

import json
from collections.abc import Mapping
from pathlib import Path
from typing import Any

import aws_cdk as cdk
import pytest
from aws_cdk import aws_lambda as lambda_
from aws_cdk.assertions import Annotations, Match, Template
from cdk_nag import AwsSolutionsChecks

from infra.deploy_role import DeployRole
from infra.tags import REQUIRED_TAGS, apply_tags

REPO = "owner@1/repo@2"
ACCOUNT = "123456789012"
PROVIDER = "token.actions.githubusercontent.com"
CDK_CONTEXT = {k: v for k, v in json.loads(Path("cdk.json").read_text())["context"].items() if k.startswith("@")}


def _stack(context: dict | None = None, invoke: bool = False) -> cdk.Stack:
    """A bare stack with only the role (and, when asked, one function to invoke), tagged and nag-checked like the app."""
    app = cdk.App(context={**CDK_CONTEXT, **({"githubRepo": REPO} if context is None else context)})
    stack = cdk.Stack(app, "Test", env=cdk.Environment(account=ACCOUNT, region="us-east-2"))
    functions = []
    if invoke:
        functions = [
            lambda_.Function(
                stack,
                "Fn",
                runtime=lambda_.Runtime.PYTHON_3_14,
                handler="x.handler",
                code=lambda_.Code.from_inline("def handler(e, c): pass"),
            )
        ]
    DeployRole(stack, "DeployRole", invoke_functions=functions)  # pyright: ignore[reportArgumentType]
    apply_tags(app)
    cdk.Aspects.of(app).add(AwsSolutionsChecks())
    return stack


def _role(template: Template) -> Mapping[str, Any]:
    (role,) = template.find_resources("AWS::IAM::Role").values()
    return role


def test_trust_is_one_repo_production_environment_on_the_existing_provider() -> None:
    template = Template.from_stack(_stack())
    trust = _role(template)["Properties"]["AssumeRolePolicyDocument"]["Statement"]
    assert trust == [
        {
            "Action": "sts:AssumeRoleWithWebIdentity",
            "Effect": "Allow",
            "Principal": {"Federated": f"arn:aws:iam::{ACCOUNT}:oidc-provider/{PROVIDER}"},
            "Condition": {
                "StringEquals": {
                    f"{PROVIDER}:aud": "sts.amazonaws.com",
                    f"{PROVIDER}:sub": f"repo:{REPO}:environment:production",
                }
            },
        }
    ]
    assert _role(template)["Properties"]["MaxSessionDuration"] == 3600
    template.resource_count_is("Custom::AWSCDKOpenIdConnectProvider", 0)  # the provider is never created here
    template.resource_count_is("AWS::IAM::OIDCProvider", 0)


def test_only_permission_is_assuming_the_cdk_bootstrap_roles() -> None:
    template = Template.from_stack(_stack())
    (policy,) = template.find_resources("AWS::IAM::Policy").values()
    assert policy["Properties"]["PolicyDocument"]["Statement"] == [
        {
            "Action": "sts:AssumeRole",
            "Effect": "Allow",
            "Resource": f"arn:aws:iam::{ACCOUNT}:role/cdk-hnb659fds-*-role-{ACCOUNT}-us-east-2",
        }
    ]


def test_smoke_test_may_invoke_only_the_functions_it_is_given() -> None:
    template = Template.from_stack(_stack(invoke=True))
    statements = [
        s for p in template.find_resources("AWS::IAM::Policy").values() for s in p["Properties"]["PolicyDocument"]["Statement"]
    ]
    invoke = [s for s in statements if s["Action"] == "lambda:InvokeFunction"]
    assert len(invoke) == 1
    assert invoke[0]["Resource"] != "*"
    assert {s["Action"] for s in statements} == {"sts:AssumeRole", "lambda:InvokeFunction"}


def test_role_is_tagged_and_passes_cdk_nag() -> None:
    stack = _stack()
    template = Template.from_stack(stack)
    tags = {t["Key"]: t["Value"] for t in _role(template)["Properties"]["Tags"]}
    assert tags == REQUIRED_TAGS  # IAM roles are taggable, so they inherit the app's tags
    assert Annotations.from_stack(stack).find_error("*", Match.string_like_regexp("AwsSolutions-.*")) == []
    template.has_output("GitHubDeployRoleArn", {})


@pytest.mark.parametrize("context", [{}, {"githubRepo": ""}])
def test_no_role_without_repo(context: dict) -> None:
    template = Template.from_stack(_stack(context))
    template.resource_count_is("AWS::IAM::Role", 0)
    assert "GitHubDeployRoleArn" not in template.to_json().get("Outputs", {})


@pytest.mark.parametrize("repo", ["not a repo", "owner/repo/extra", "owner@x/repo", "o@1/r@2:environment:x"])
def test_bad_repo_is_rejected(repo: str) -> None:
    with pytest.raises(ValueError, match="githubRepo"):
        _stack({"githubRepo": repo})


def test_cdk_json_sets_the_id_based_repo() -> None:
    repo = json.loads(Path("cdk.json").read_text())["context"]["githubRepo"]
    assert repo.startswith("vinblue1977@") and "/Weather@" in repo
