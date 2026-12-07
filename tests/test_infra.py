"""Infrastructure tests: the stack synthesizes, passes cdk-nag, and every taggable resource carries the required tags."""

import json
from pathlib import Path

import aws_cdk as cdk
import pytest
from aws_cdk.assertions import Annotations, Match, Template
from cdk_nag import AwsSolutionsChecks

from infra.stack import WeatherStack
from infra.tags import REQUIRED_TAGS, apply_tags
from infra.web import content_security_policy

# The same feature flags as a real synth, so tests render the template the way a deploy does.
CDK_CONTEXT = {k: v for k, v in json.loads(Path("cdk.json").read_text())["context"].items() if k.startswith("@")}
# Stand-ins so tests and `make synth` need no frontend build or built layer (a deploy uses frontend/dist and build/layer).
CDK_CONTEXT["siteDir"] = "tests/fixtures/site"
CDK_CONTEXT["layerDir"] = "tests/fixtures/layer"


def _build(**context: str) -> tuple[WeatherStack, Template]:
    app = cdk.App(context={**CDK_CONTEXT, **context})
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
    """25 read and 25 write units are always free per account, indexes included; stay under 15 so later tables fit too."""
    _, template = _build()
    reads = writes = 0
    for table in template.find_resources("AWS::DynamoDB::Table").values():
        properties = table["Properties"]
        for throughput in [
            properties["ProvisionedThroughput"],
            *(g["ProvisionedThroughput"] for g in properties.get("GlobalSecondaryIndexes", [])),
        ]:
            reads += throughput["ReadCapacityUnits"]
            writes += throughput["WriteCapacityUnits"]
    assert 0 < reads <= 15
    assert 0 < writes <= 15


def _tags(raw: object) -> dict[str, str] | None:
    """A resource's Tags as a dict, whether CloudFormation takes a list of Key/Value pairs or a map; None if it has no Tags."""
    if isinstance(raw, list):
        # CDK adds its own bookkeeping tags (aws-cdk:...) to buckets that a BucketDeployment owns.
        return {t["Key"]: t["Value"] for t in raw if not t["Key"].startswith("aws-cdk:")}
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


# ---- hosting


def _distribution_config(template: Template) -> dict:
    (dist,) = template.find_resources("AWS::CloudFront::Distribution").values()
    return dist["Properties"]["DistributionConfig"]


def _headers_policies(template: Template) -> dict[str, dict]:
    return {
        lid: r["Properties"]["ResponseHeadersPolicyConfig"]
        for lid, r in template.find_resources("AWS::CloudFront::ResponseHeadersPolicy").items()
    }


def _csp(config: dict) -> dict[str, list[str]]:
    value = config["SecurityHeadersConfig"]["ContentSecurityPolicy"]["ContentSecurityPolicy"]
    return {d.split()[0]: d.split()[1:] for d in value.split("; ")}


def test_site_bucket_is_private_encrypted_and_ssl_only() -> None:
    _, template = _build()
    template.has_resource_properties(
        "AWS::S3::Bucket",
        {
            "PublicAccessBlockConfiguration": {
                "BlockPublicAcls": True,
                "BlockPublicPolicy": True,
                "IgnorePublicAcls": True,
                "RestrictPublicBuckets": True,
            },
            "BucketEncryption": {
                "ServerSideEncryptionConfiguration": [{"ServerSideEncryptionByDefault": {"SSEAlgorithm": "AES256"}}]
            },
            "VersioningConfiguration": Match.absent(),
            "LoggingConfiguration": Match.absent(),
            "LifecycleConfiguration": {
                "Rules": [{"Status": "Enabled", "AbortIncompleteMultipartUpload": {"DaysAfterInitiation": 1}}]
            },
        },
    )
    # enforce_ssl: a bucket policy denying requests that are not over TLS.
    template.has_resource_properties(
        "AWS::S3::BucketPolicy",
        {
            "PolicyDocument": {
                "Statement": Match.array_with(
                    [Match.object_like({"Effect": "Deny", "Condition": {"Bool": {"aws:SecureTransport": "false"}}})]
                )
            }
        },
    )


def test_bucket_is_reachable_only_through_cloudfront_oac() -> None:
    _, template = _build()
    template.resource_count_is("AWS::CloudFront::OriginAccessControl", 1)
    template.has_resource_properties(
        "AWS::CloudFront::OriginAccessControl",
        {"OriginAccessControlConfig": Match.object_like({"OriginAccessControlOriginType": "s3", "SigningBehavior": "always"})},
    )
    (origin,) = _distribution_config(template)["Origins"]
    assert origin["S3OriginConfig"]["OriginAccessIdentity"] == ""
    assert "OriginAccessControlId" in origin
    statements = [
        s
        for r in template.find_resources("AWS::S3::BucketPolicy").values()
        for s in r["Properties"]["PolicyDocument"]["Statement"]
    ]
    allows = [s for s in statements if s["Effect"] == "Allow"]
    cloudfront_allows = [s for s in allows if s["Principal"].get("Service") == "cloudfront.amazonaws.com"]
    assert cloudfront_allows
    assert all("AWS:SourceArn" in s["Condition"]["StringEquals"] for s in cloudfront_allows)  # this distribution only
    assert not any(s["Principal"] == "*" for s in allows)


def test_distribution_is_https_only_on_the_default_domain_and_costs_nothing_extra() -> None:
    _, template = _build()
    config = _distribution_config(template)
    assert config["DefaultCacheBehavior"]["ViewerProtocolPolicy"] == "redirect-to-https"
    assert config["DefaultCacheBehavior"]["AllowedMethods"] == ["GET", "HEAD"]
    # TLS 1.2 minimum is only settable with a custom domain and certificate; the default domain has no such option.
    assert "ViewerCertificate" not in config  # CloudFormation then uses the default *.cloudfront.net certificate
    assert config["DefaultRootObject"] == "index.html"
    assert "CustomErrorResponses" not in config  # hash routing: no 404-to-index.html rewrite
    assert config["PriceClass"] == "PriceClass_100"
    for absent in ("Aliases", "Logging", "WebACLId"):
        assert absent not in config
    for kind in (
        "AWS::WAFv2::WebACL",
        "AWS::CloudFront::RealtimeLogConfig",
        "AWS::CloudFront::Function",
        "AWS::Route53::HostedZone",
        "AWS::CertificateManager::Certificate",
        "AWS::KMS::Key",
        "AWS::Budgets::Budget",
    ):
        template.resource_count_is(kind, 0)


def test_content_security_policy_and_security_headers() -> None:
    _, template = _build()
    policies = _headers_policies(template)
    assert len(policies) == 2
    for config in policies.values():
        csp = _csp(config)
        assert csp["default-src"] == ["'self'"]
        assert csp["script-src"] == ["'self'"]
        assert csp["style-src"] == ["'self'"]
        assert csp["font-src"] == ["'self'"]
        assert csp["img-src"] == [
            "'self'",
            "data:",
            "blob:",
            "https://mapservices.weather.noaa.gov",
            "https://basemaps.cartocdn.com",
        ]
        assert csp["connect-src"][0] == "'self'"
        assert sorted(csp["connect-src"][1:]) == [
            "https://api.open-meteo.com",
            "https://api.weather.gov",
            "https://api.zippopotam.us",
            "https://geocoding-api.open-meteo.com",
        ]
        assert csp["frame-ancestors"] == ["'none'"]
        assert csp["base-uri"] == ["'self'"]
        assert csp["form-action"] == ["'self'"]
        assert csp["object-src"] == ["'none'"]
        assert "unsafe" not in str(csp)
        sec = config["SecurityHeadersConfig"]
        assert sec["StrictTransportSecurity"]["AccessControlMaxAgeSec"] >= 31536000
        assert sec["ContentTypeOptions"] == {"Override": True}
        assert sec["FrameOptions"]["FrameOption"] == "DENY"
        assert sec["ReferrerPolicy"]["ReferrerPolicy"] == "strict-origin-when-cross-origin"
        custom = {h["Header"]: h["Value"] for h in config["CustomHeadersConfig"]["Items"]}
        assert "geolocation=(self)" in custom["Permissions-Policy"]
        assert "camera=()" in custom["Permissions-Policy"]


def test_api_origin_context_extends_connect_src_and_rejects_injection() -> None:
    origin = "https://abc123.lambda-url.us-east-2.on.aws"
    _, template = _build(apiOrigin=origin)
    for config in _headers_policies(template).values():
        assert origin in _csp(config)["connect-src"]
    for bad in ("https://evil.example; script-src *", "http://insecure.example", "https://a.example/path"):
        with pytest.raises(ValueError, match="apiOrigin"):
            content_security_policy(bad)


def test_cache_behaviors() -> None:
    _, template = _build()
    config = _distribution_config(template)
    resources = template.to_json()["Resources"]

    def cache_control(behavior: dict) -> str | None:
        policy = resources[behavior["ResponseHeadersPolicyId"]["Ref"]]["Properties"]["ResponseHeadersPolicyConfig"]
        values = [h["Value"] for h in policy["CustomHeadersConfig"]["Items"] if h["Header"] == "Cache-Control"]
        return values[0] if values else None

    assert cache_control(config["DefaultCacheBehavior"]) == "no-cache"  # index.html, manifest, sw.js, icons
    (assets,) = config["CacheBehaviors"]
    assert assets["PathPattern"] == "/assets/*"
    # Never stamped by the policy: a policy also applies to error responses, and a cached 404 for a year would stick.
    assert cache_control(assets) is None


def test_assets_get_immutable_cache_control_on_the_objects_and_are_uploaded_first() -> None:
    _, template = _build()
    deployments = template.find_resources("Custom::CDKBucketDeployment")
    by_prune = {r["Properties"].get("Prune", True): (lid, r["Properties"]) for lid, r in deployments.items()}
    assert len(deployments) == 2
    assets_id, assets = by_prune[False]
    site_id, site = by_prune[True]
    assert assets["SystemMetadata"]["cache-control"] == "public, max-age=31536000, immutable"
    assert assets["Exclude"] == ["*"] and assets["Include"] == ["assets/*"]
    assert site["SystemMetadata"]["cache-control"] == "no-cache"
    assert site["Exclude"] == ["assets/*"]  # excluded from upload and from pruning, so assets are never deleted
    assert "DistributionId" in site and "DistributionId" not in assets  # one invalidation, after both uploads
    assert assets_id in deployments[site_id]["DependsOn"]  # assets first: index.html never points at a missing file


def test_missing_site_folder_gives_a_clear_error() -> None:
    with pytest.raises(FileNotFoundError, match="Build the frontend first"):
        _build(siteDir="does/not/exist")


def test_site_outputs_and_deploy_invalidates_everything() -> None:
    _, template = _build()
    outputs = template.to_json()["Outputs"]
    assert {"SiteUrl", "SiteOrigin"} <= outputs.keys()
    origin_parts = outputs["SiteOrigin"]["Value"]["Fn::Join"][1]
    assert origin_parts[0] == "https://"
    assert len(origin_parts) == 2  # https:// + the domain: no trailing slash
    template.has_resource_properties("Custom::CDKBucketDeployment", {"DistributionPaths": ["/*"]})


def test_deploy_helper_is_small_and_its_logs_are_short_lived() -> None:
    _, template = _build()
    template.has_resource_properties("AWS::Logs::LogGroup", {"RetentionInDays": 7})
    # Only the BucketDeployment helper: other Lambdas in the stack (the alert poller and API) size themselves.
    helpers = {
        lid: r
        for lid, r in template.find_resources("AWS::Lambda::Function").items()
        if lid.startswith("CustomCDKBucketDeployment")
    }
    assert len(helpers) == 1
    for r in helpers.values():
        assert r["Properties"]["MemorySize"] <= 128


def test_site_resources_carry_the_required_tags() -> None:
    """The bucket, distribution, deployment Lambda and its log group are each tagged, not just 'something is'."""
    _, template = _build()
    for kind in ("AWS::S3::Bucket", "AWS::CloudFront::Distribution", "AWS::Lambda::Function", "AWS::Logs::LogGroup"):
        resources = template.find_resources(kind)
        assert resources, kind
        for logical_id, resource in resources.items():
            assert _tags(resource["Properties"].get("Tags")) == REQUIRED_TAGS, f"{kind} {logical_id} is not tagged"


def test_every_log_group_keeps_a_week_and_every_function_has_one() -> None:
    _, template = _build()
    groups = template.find_resources("AWS::Logs::LogGroup")
    assert len(groups) == 3  # the poller, the API and the site-deploy helper (infra/web.py): no implicit, never-expiring groups
    assert all(g["Properties"]["RetentionInDays"] == 7 for g in groups.values())
    for fn in template.find_resources("AWS::Lambda::Function").values():
        if "Handler" in fn["Properties"] and fn["Properties"]["Handler"].startswith(("alerts.", "api.")):
            assert fn["Properties"]["LoggingConfig"]["LogGroup"]


def test_tags_cover_the_new_resource_types() -> None:
    """The tag check above is generic; this pins that the resources we add really are among the tagged ones."""
    _, template = _build()
    for kind in (
        "AWS::Lambda::Function",
        "AWS::Logs::LogGroup",
        "AWS::CloudWatch::Alarm",
        "AWS::Events::Rule",
        "AWS::SNS::Topic",
        "AWS::DynamoDB::Table",
    ):
        resources = template.find_resources(kind)
        assert resources, kind
        for logical_id, resource in resources.items():
            assert _tags(resource["Properties"].get("Tags")) == REQUIRED_TAGS, f"{kind} {logical_id}"


def test_exactly_one_alarm_and_it_watches_the_poller() -> None:
    _, template = _build()
    alarms = template.find_resources("AWS::CloudWatch::Alarm")
    assert len(alarms) == 1
    alarm = next(iter(alarms.values()))["Properties"]
    assert alarm["EvaluationPeriods"] == alarm["DatapointsToAlarm"] == 3
    assert alarm["TreatMissingData"] == "breaching"  # no invocations at all is a failure too
    assert alarm["AlarmActions"]
    template.resource_count_is("AWS::SNS::Topic", 1)
    template.resource_count_is("AWS::Budgets::Budget", 0)


def test_alert_email_comes_from_context_only() -> None:
    _, template = _build()
    template.resource_count_is("AWS::SNS::Subscription", 0)
    _, template = _build(alertEmail="owner@example.com")
    template.has_resource_properties("AWS::SNS::Subscription", {"Protocol": "email", "Endpoint": "owner@example.com"})
    assert "@" not in Path("infra/stack.py").read_text().replace("@aws-cdk", "").replace("@dataclass", "")


def test_poller_runs_every_minute_without_overlap() -> None:
    _, template = _build()
    template.has_resource_properties("AWS::Events::Rule", {"ScheduleExpression": "rate(1 minute)", "State": "ENABLED"})
    template.has_resource_properties(
        "AWS::Lambda::Function",
        {
            "Handler": "alerts.handler.handler",
            "Runtime": "python3.14",
            "Architectures": ["arm64"],
            "ReservedConcurrentExecutions": 1,
            "Timeout": Match.any_value(),
        },
    )
    poller = next(
        f
        for f in template.find_resources("AWS::Lambda::Function").values()
        if f["Properties"].get("Handler") == "alerts.handler.handler"
    )
    assert poller["Properties"]["Timeout"] <= 50
    template.has_resource_properties("AWS::Lambda::EventInvokeConfig", {"MaximumRetryAttempts": 0})


def test_function_url_is_open_but_contained() -> None:
    _, template = _build()
    template.resource_count_is("AWS::ApiGateway::RestApi", 0)
    template.resource_count_is("AWS::ApiGatewayV2::Api", 0)
    template.has_resource_properties("AWS::Lambda::Url", {"AuthType": "NONE"})  # no login: the handler checks the device ID
    template.has_resource_properties(
        "AWS::Lambda::Function", {"Handler": "api.handler.handler", "ReservedConcurrentExecutions": 5, "Timeout": 10}
    )
    assert (
        "Cors" not in next(iter(template.find_resources("AWS::Lambda::Url").values()))["Properties"]
    )  # default: no origin allowed


def test_cors_is_limited_to_the_site_origin() -> None:
    _, template = _build(siteOrigin="https://weather.example.com")
    template.has_resource_properties(
        "AWS::Lambda::Url",
        {"Cors": Match.object_like({"AllowOrigins": ["https://weather.example.com"], "AllowCredentials": Match.absent()})},
    )
    for bad in ("*", "https://weather.example.com/", "weather.example.com", "http://evil.example.com"):
        with pytest.raises(ValueError, match="siteOrigin"):
            _build(siteOrigin=bad)


def test_roles_are_least_privilege() -> None:
    """Our own roles (poller, API) have exact actions and resources. CDK's BucketDeployment helper (infra/web.py) is the one
    exception: it needs S3 wildcards and CloudFront invalidation, which its scoped cdk-nag suppressions explain."""
    _, template = _build()
    policies = template.find_resources("AWS::IAM::Policy")
    helper = [lid for lid in policies if lid.startswith("CustomCDKBucketDeployment")]
    assert len(helper) == 1, "expected exactly the BucketDeployment helper to be excluded"
    statements = [
        s for lid, policy in policies.items() if lid not in helper for s in policy["Properties"]["PolicyDocument"]["Statement"]
    ]
    actions = {a for s in statements for a in ([s["Action"]] if isinstance(s["Action"], str) else s["Action"])}
    assert not [a for a in actions if a.endswith("*")]
    assert (
        "dynamodb:Scan" not in actions and "ssm:GetParameters" not in actions and not any(a.startswith("kms:") for a in actions)
    )
    assert all(s["Resource"] != "*" for s in statements)
    assert any(
        s["Action"] == "ssm:GetParameter" and "parameter/weather/vapid-private-key" in json.dumps(s["Resource"])
        for s in statements
    )
    # Two roles reach the index: the poller, and the API, which may only query it.
    on_index = [s for s in statements if "/index/ByKind" in json.dumps(s["Resource"])]
    assert len(on_index) == 2
    assert [s["Action"] for s in on_index].count("dynamodb:Query") == 1
    # Only the API checks a condition on another item (a city is written only while its device exists).
    assert sum("dynamodb:ConditionCheckItem" in s["Action"] for s in statements) == 1


def test_index_name_matches_the_backend() -> None:
    from alerts.model import INDEX

    _, template = _build()
    template.has_resource_properties(
        "AWS::DynamoDB::Table", {"GlobalSecondaryIndexes": [Match.object_like({"IndexName": INDEX})]}
    )


def test_missing_layer_is_a_clear_error() -> None:
    with pytest.raises(FileNotFoundError, match="make layer"):
        _build(layerDir="build/does-not-exist")


def test_no_customer_managed_keys_or_other_paid_extras() -> None:
    _, template = _build()
    for kind in ("AWS::KMS::Key", "AWS::ApplicationAutoScaling::ScalableTarget", "AWS::WAFv2::WebACL", "AWS::SSM::Parameter"):
        template.resource_count_is(kind, 0)
