"""Static hosting: a private S3 bucket served only through CloudFront (Origin Access Control).

Free tier only: default *.cloudfront.net domain (no Route 53, ACM or custom domain), price class 100, no WAF, no
CloudFront logging, no Lambda@Edge or CloudFront Functions, no S3 versioning or access-log bucket.
See docs/hosting.md.
"""

import re
from pathlib import Path

from aws_cdk import CfnOutput, Duration, RemovalPolicy, Stack
from aws_cdk import aws_cloudfront as cloudfront
from aws_cdk import aws_cloudfront_origins as origins
from aws_cdk import aws_logs as logs
from aws_cdk import aws_s3 as s3
from aws_cdk import aws_s3_deployment as s3deploy
from cdk_nag import NagPackSuppression, NagSuppressions, RegexAppliesTo
from constructs import Construct

DEFAULT_SITE_DIR = "frontend/dist"

# The only third-party hosts the app may call. Keep this list exact; tests assert it.
CONNECT_HOSTS = (
    "https://api.open-meteo.com",
    "https://geocoding-api.open-meteo.com",
    "https://api.zippopotam.us",
    "https://api.weather.gov",  # active alerts for the saved cities (read-only, CORS-enabled)
)
# Extension point for later features: add the host here and update the CSP test in tests/test_infra.py together.
# Map tiles are plain <img> loads, so they need img-src only: NOAA/NWS radar (WMS) and CARTO Dark Matter base map.
# The map is built in the app (no library from a CDN), so script-src and style-src stay 'self'.
# img-src also allows the `blob:` scheme, a deliberate widening: the recoloured radar tiles (frontend/src/map/RadarTile.tsx) are
# in-memory images made by the app itself. Without it the browser blocks them and the plain NOAA tile shows. script-src, style-src
# and connect-src stay 'self'/listed hosts, so this adds almost no exposure; tests/test_infra.py pins the list.
IMG_HOSTS: tuple[str, ...] = (
    "https://mapservices.weather.noaa.gov",
    "https://basemaps.cartocdn.com",
)

# One bare https origin: DNS labels (letters, digits and inner hyphens) joined by dots, at least two of them, and an optional
# port. No spaces or semicolons that could smuggle in another directive, and no "https://." or "https://-".
_LABEL = r"[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?"
_ORIGIN = re.compile(rf"https://{_LABEL}(?:\.{_LABEL})+(?::[0-9]{{1,5}})?")

PERMISSIONS_POLICY = (
    "geolocation=(self), camera=(), microphone=(), payment=(), usb=(), bluetooth=(), "
    "serial=(), hid=(), accelerometer=(), gyroscope=(), magnetometer=(), interest-cohort=()"
)

DEPLOY_MEMORY_MB = 128  # the helper Lambda's size; CDK also puts it in the helper's construct id
IMMUTABLE = "public, max-age=31536000, immutable"
REVALIDATE = "no-cache"  # always revalidate (cheap 304s), so a deploy shows up at once


def content_security_policy(api_origin: str | None) -> str:
    connect = ["'self'", *CONNECT_HOSTS]
    if api_origin:
        if not _ORIGIN.fullmatch(api_origin):
            raise ValueError(f"apiOrigin must be a bare https origin (https://host), got {api_origin!r}")
        connect.append(api_origin)  # the alert/push API function URL
    return "; ".join(
        [
            "default-src 'self'",
            "script-src 'self'",
            "style-src 'self'",
            "font-src 'self'",
            "img-src " + " ".join(["'self'", "data:", "blob:", *IMG_HOSTS]),
            "connect-src " + " ".join(connect),
            "manifest-src 'self'",
            "object-src 'none'",
            "frame-ancestors 'none'",
            "base-uri 'self'",
            "form-action 'self'",
            "upgrade-insecure-requests",
        ]
    )


class Web(Construct):
    def __init__(
        self, scope: Construct, construct_id: str, *, site_dir: str | None = None, api_origin: str | None = None
    ) -> None:
        super().__init__(scope, construct_id)
        stack = Stack.of(self)
        site_dir = str(site_dir or self.node.try_get_context("siteDir") or DEFAULT_SITE_DIR)
        if not Path(site_dir).is_dir():
            raise FileNotFoundError(
                f"Site folder {site_dir!r} not found. Build the frontend first (`npm --prefix frontend run build`), "
                "or pass -c siteDir=<folder> (tests and `make synth` use tests/fixtures/site)."
            )
        api_origin = api_origin or self.node.try_get_context("apiOrigin")
        csp = content_security_policy(api_origin)

        # Private bucket: reachable only through the distribution. S3-managed keys (SSE-S3), no versioning (the site is
        # rebuilt from source), no access-log bucket. Retained on teardown so a stack delete never fails on a full bucket.
        bucket = s3.Bucket(
            self,
            "SiteBucket",
            block_public_access=s3.BlockPublicAccess.BLOCK_ALL,
            encryption=s3.BucketEncryption.S3_MANAGED,
            enforce_ssl=True,
            minimum_tls_version=1.2,
            object_ownership=s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
            lifecycle_rules=[s3.LifecycleRule(abort_incomplete_multipart_upload_after=Duration.days(1))],
            removal_policy=RemovalPolicy.RETAIN,
        )

        def headers_policy(construct_id: str, cache_control: str | None) -> cloudfront.ResponseHeadersPolicy:
            """The security headers, plus a Cache-Control value when given (a policy applies to error responses too)."""
            custom = [cloudfront.ResponseCustomHeader(header="Permissions-Policy", value=PERMISSIONS_POLICY, override=True)]
            if cache_control:
                custom.append(cloudfront.ResponseCustomHeader(header="Cache-Control", value=cache_control, override=True))
            return cloudfront.ResponseHeadersPolicy(
                self,
                construct_id,
                security_headers_behavior=cloudfront.ResponseSecurityHeadersBehavior(
                    content_security_policy=cloudfront.ResponseHeadersContentSecurityPolicy(
                        content_security_policy=csp, override=True
                    ),
                    strict_transport_security=cloudfront.ResponseHeadersStrictTransportSecurity(
                        access_control_max_age=Duration.days(365), include_subdomains=True, override=True
                    ),
                    content_type_options=cloudfront.ResponseHeadersContentTypeOptions(override=True),
                    frame_options=cloudfront.ResponseHeadersFrameOptions(
                        frame_option=cloudfront.HeadersFrameOption.DENY, override=True
                    ),
                    referrer_policy=cloudfront.ResponseHeadersReferrerPolicy(
                        referrer_policy=cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN, override=True
                    ),
                ),
                custom_headers_behavior=cloudfront.ResponseCustomHeadersBehavior(custom_headers=custom),
            )

        origin = origins.S3BucketOrigin.with_origin_access_control(bucket)  # pyright: ignore[reportArgumentType]

        def behavior(policy: cloudfront.ResponseHeadersPolicy) -> cloudfront.BehaviorOptions:
            return cloudfront.BehaviorOptions(
                origin=origin,
                viewer_protocol_policy=cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
                allowed_methods=cloudfront.AllowedMethods.ALLOW_GET_HEAD,
                cache_policy=cloudfront.CachePolicy.CACHING_OPTIMIZED,
                compress=True,
                response_headers_policy=policy,
            )

        # Everything outside /assets/ (index.html, manifest, sw.js later, icons) revalidates on every load.
        # Vite names files under /assets/ by content hash, so they never change: cache them for a year. That header is set
        # on the S3 objects at upload (below), not by the headers policy: a policy also stamps error responses, and a 403/404
        # for a not-yet-uploaded asset would then be cached by browsers for a year.
        # No error_responses: the app uses hash routing, so there are no deep links to rewrite, and mapping 404 to
        # index.html would answer a missing /assets/x.js or /sw.js with HTML and a 200 (a broken update that looks fine).
        distribution = cloudfront.Distribution(
            self,
            "Site",
            default_behavior=behavior(headers_policy("HeadersRevalidate", REVALIDATE)),
            additional_behaviors={"/assets/*": behavior(headers_policy("HeadersAssets", None))},
            default_root_object="index.html",
            price_class=cloudfront.PriceClass.PRICE_CLASS_100,
            http_version=cloudfront.HttpVersion.HTTP2_AND_3,
        )

        # Site files from the build output, then invalidate everything so a deploy shows up at once.
        # The helper Lambda is small (128 MB is plenty for a few hundred KB) and its log group is short-lived.
        deploy_logs = logs.LogGroup(
            self, "DeployLogs", retention=logs.RetentionDays.ONE_WEEK, removal_policy=RemovalPolicy.DESTROY
        )
        # Two uploads from the same folder, assets first so index.html never points at a file that is not there yet:
        #  1. /assets/*: Cache-Control immutable on the objects. Not pruned, so the previous build's hashed files stay
        #     until the next deploy has finished (a few KB each; clients holding the old index.html keep working).
        #  2. Everything else: revalidated on every load, pruned, and the distribution is invalidated once at the end.
        assets = s3deploy.BucketDeployment(
            self,
            "DeployAssets",
            destination_bucket=bucket,
            sources=[s3deploy.Source.asset(site_dir)],
            exclude=["*"],
            include=["assets/*"],
            prune=False,
            cache_control=[s3deploy.CacheControl.from_string(IMMUTABLE)],
            memory_limit=DEPLOY_MEMORY_MB,
            log_group=deploy_logs,
        )
        site = s3deploy.BucketDeployment(
            self,
            "DeploySite",
            destination_bucket=bucket,
            sources=[s3deploy.Source.asset(site_dir)],
            exclude=["assets/*"],
            cache_control=[s3deploy.CacheControl.from_string(REVALIDATE)],
            distribution=distribution,
            distribution_paths=["/*"],
            memory_limit=DEPLOY_MEMORY_MB,
            log_group=deploy_logs,
        )
        site.node.add_dependency(assets)

        site_origin = f"https://{distribution.distribution_domain_name}"
        self.bucket = bucket
        self.distribution = distribution
        self.site_origin = site_origin
        CfnOutput(stack, "SiteUrl", value=f"{site_origin}/", description="The app's address (default CloudFront domain)")
        CfnOutput(stack, "SiteOrigin", value=site_origin, description="Origin for CORS allow-lists (no trailing slash)")
        self._suppress(bucket, distribution)

    def _suppress(self, bucket: s3.Bucket, distribution: cloudfront.Distribution) -> None:
        NagSuppressions.add_resource_suppressions(
            bucket,
            [
                NagPackSuppression(
                    id="AwsSolutions-S1",
                    reason="Single static site with public, rebuildable content; a server access log bucket costs money.",
                )
            ],
        )
        NagSuppressions.add_resource_suppressions(
            distribution,
            [
                NagPackSuppression(id="AwsSolutions-CFR1", reason="No geo restriction: the app is for anyone, anywhere."),
                NagPackSuppression(
                    id="AwsSolutions-CFR2",
                    reason="AWS WAF costs money (web ACL and per-request fees); the site is static and read-only.",
                ),
                NagPackSuppression(
                    id="AwsSolutions-CFR3",
                    reason="Access logging needs a log bucket that costs money; CloudFront's free metrics suffice.",
                ),
                NagPackSuppression(
                    id="AwsSolutions-CFR4",
                    reason=(
                        "A TLS 1.2 minimum cannot be set on the default *.cloudfront.net certificate; "
                        "it needs a custom domain and ACM certificate (see docs/hosting.md)."
                    ),
                ),
            ],
        )
        # The BucketDeployment helper is CDK-owned and one per stack (shared by both deployments); scope to it, not to the
        # whole stack. Found by its construct id prefix, so a CDK change to the id's hash or size suffix cannot break this.
        stack = Stack.of(self)
        helpers = [c for c in stack.node.children if c.node.id.startswith("Custom::CDKBucketDeployment")]
        if len(helpers) != 1:
            raise RuntimeError(f"Expected one BucketDeployment helper, found {len(helpers)}")
        helper = f"/{helpers[0].node.path}"
        logs_policy = "Policy::arn:<AWS::Partition>:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
        wildcards = [
            RegexAppliesTo(regex=r"/^Action::s3:(GetBucket|GetObject|List|Abort|DeleteObject)\*$/g"),  # sync into the site bucket
            RegexAppliesTo(regex=r"/^Resource::<.*SiteBucket.*\.Arn>/\*$/g"),  # objects in the site bucket
            RegexAppliesTo(
                regex=r"/^Resource::arn:(aws|<AWS::Partition>):s3:::cdk-[a-z0-9]+-assets-.+\/\*$/g"
            ),  # CDK's asset bucket
            "Resource::*",  # cloudfront:CreateInvalidation/GetInvalidation do not support resource-level permissions
        ]
        NagSuppressions.add_resource_suppressions_by_path(
            stack,
            [f"{helper}/ServiceRole/Resource", f"{helper}/ServiceRole/DefaultPolicy/Resource"],
            [
                NagPackSuppression(
                    id="AwsSolutions-IAM4",
                    reason="CDK's BucketDeployment helper Lambda uses the AWS basic-execution policy (writes its own logs only).",
                    applies_to=[logs_policy],
                ),
                NagPackSuppression(
                    id="AwsSolutions-IAM5",
                    reason=(
                        "CDK's BucketDeployment helper needs object-level wildcards on the site bucket, "
                        "reads from CDK's asset bucket, and invalidation of this distribution."
                    ),
                    applies_to=wildcards,
                ),
            ],
        )
        NagSuppressions.add_resource_suppressions_by_path(
            stack,
            helper,
            [
                NagPackSuppression(
                    id="AwsSolutions-L1",
                    reason="The runtime of CDK's BucketDeployment helper Lambda is chosen by the CDK library, not this repo.",
                )
            ],
        )
