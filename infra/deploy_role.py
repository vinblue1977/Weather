"""The role GitHub Actions assumes (OIDC) to deploy this stack. docs/deploy.md has the setup.

Free (IAM costs nothing). Only created when the `githubRepo` context is set (cdk.json), in the id-based form
`<owner>@<owner id>/<repo>@<repo id>`: ids survive neither a rename nor a transfer-and-recreate by someone else.
The account's existing GitHub OIDC provider is referenced by ARN, never created here: another stack may own it,
and deleting a stack that created it would break every repository that signs in with it.
"""

import re
from collections.abc import Sequence

from aws_cdk import CfnOutput, DefaultStackSynthesizer, Duration, Stack
from aws_cdk import aws_iam as iam
from aws_cdk import aws_lambda as lambda_
from cdk_nag import NagPackSuppression, NagSuppressions, RegexAppliesTo
from constructs import Construct

GITHUB = "token.actions.githubusercontent.com"
ENVIRONMENT = "production"  # the GitHub environment (restricted to main in the repo settings) the role trusts
REPO = re.compile(r"[\w.-]+(@\d+)?/[\w.-]+(@\d+)?")


class DeployRole(Construct):
    def __init__(self, scope: Construct, construct_id: str, *, invoke_functions: Sequence[lambda_.IFunction] = ()) -> None:
        """`invoke_functions`: functions the deploy's smoke test may invoke directly (nothing else is allowed)."""
        super().__init__(scope, construct_id)
        self.role: iam.Role | None = None
        github_repo: str = self.node.try_get_context("githubRepo") or ""
        if not github_repo:
            return
        if not REPO.fullmatch(github_repo):
            raise ValueError("githubRepo must be owner/repo or owner@id/repo@id")
        stack = Stack.of(self)
        synthesizer = stack.synthesizer
        qualifier = (
            synthesizer.bootstrap_qualifier if isinstance(synthesizer, DefaultStackSynthesizer) else None
        ) or DefaultStackSynthesizer.DEFAULT_QUALIFIER
        provider_arn = f"arn:{stack.partition}:iam::{stack.account}:oidc-provider/{GITHUB}"
        role = iam.Role(
            self,
            "Role",
            description=f"GitHub Actions deploys from {github_repo} ({ENVIRONMENT} environment only)",
            max_session_duration=Duration.hours(1),
            assumed_by=iam.WebIdentityPrincipal(  # pyright: ignore[reportArgumentType]
                provider_arn,
                conditions={
                    "StringEquals": {
                        f"{GITHUB}:aud": "sts.amazonaws.com",
                        f"{GITHUB}:sub": f"repo:{github_repo}:environment:{ENVIRONMENT}",
                    }
                },
            ),
        )
        # Deploys go through the CDK bootstrap roles (deploy, file-publishing, image-publishing, lookup), which hold the
        # real permissions. This role can do nothing else.
        role.add_to_policy(
            iam.PolicyStatement(
                actions=["sts:AssumeRole"],
                resources=[
                    f"arn:{stack.partition}:iam::{stack.account}:role/cdk-{qualifier}-*-role-{stack.account}-{stack.region}"
                ],
            )
        )
        if invoke_functions:  # the smoke test calls the Lambdas themselves, so a broken layer or import fails the deploy
            role.add_to_policy(
                iam.PolicyStatement(actions=["lambda:InvokeFunction"], resources=[fn.function_arn for fn in invoke_functions])
            )
        NagSuppressions.add_resource_suppressions(
            role,
            [
                NagPackSuppression(
                    id="AwsSolutions-IAM5",
                    reason=(
                        "The only wildcard is the bootstrap role's name (deploy, file-publishing, image-publishing, lookup) "
                        "in sts:AssumeRole on this account and region's CDK bootstrap roles; the role has no other permissions"
                    ),
                    # Partition, account and region render as literals or tokens depending on flags and credentials.
                    applies_to=[RegexAppliesTo(regex=rf"/^Resource::arn:.+:iam::.+:role\/cdk-{qualifier}-\*-role-.+$/g")],
                )
            ],
            apply_to_children=True,
        )
        CfnOutput(stack, "GitHubDeployRoleArn", value=role.role_arn)
        self.role = role
