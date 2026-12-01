# Hosting

The PWA is static files in a private S3 bucket, served only through CloudFront (`infra/web.py`, the `Web` construct).

## Design

- **Bucket:** all public access blocked, SSE-S3 (AWS-managed keys, no KMS), TLS enforced, no versioning, no access-log bucket, incomplete multipart uploads expire after a day. Retained on stack deletion.
- **CloudFront:** Origin Access Control (the bucket policy allows this one distribution only), HTTP redirects to HTTPS, HTTP/2 and HTTP/3, price class 100, default `*.cloudfront.net` domain.
- **Caching:** `/assets/*` (Vite's content-hashed files) is `public, max-age=31536000, immutable`. Everything else (`index.html`, `manifest.webmanifest`, icons, `sw.js`) is `no-cache`, so a deploy shows up at once. `sw.js` must stay `no-cache`: it is the push and offline-shell service worker, and a cached copy would keep old workers (and an old shell cache) on devices. The worker caches only the built shell, per build, and never data (see `docs/offline.md`). `Cache-Control` is set on the S3 objects when they are uploaded, not by the response headers policy: a policy also stamps error responses, and a cached 404 for a missing asset would stick for a year.
- **Headers:** a response headers policy adds a strict CSP (`'self'` everywhere, `connect-src` limited to Open-Meteo, its geocoder, Zippopotam, `api.weather.gov` for active alerts and the API's function URL), HSTS, `nosniff`, `X-Frame-Options: DENY`, a referrer policy and a Permissions-Policy that allows geolocation for the app only.
- **No SPA fallback:** the app uses hash routing, so there are no deep links. Mapping 403/404 to `index.html` with a 200 would answer a missing asset or `sw.js` with HTML.
- **Deploy:** two `BucketDeployment`s upload `siteDir` (context, default `frontend/dist`): `assets/*` first (immutable, not pruned, so the previous build's hashed files stay until the next deploy), then everything else (pruned), followed by one `/*` invalidation. They share one small Lambda (128 MB, logs kept one week). Tests and `make synth` use `-c siteDir=tests/fixtures/site`, so they need no frontend build. A real deploy and `make diff` build the frontend first; a missing folder fails with a message saying so.
- **CSP and the build:** `make frontend` runs `scripts/check_csp_compat.sh`, which fails if the built `index.html` has inline script or style. Style set from JavaScript through the CSSOM (`element.style.x = ...`, which Preact uses) is allowed; `setAttribute('style', ...)` and `<style>` blocks are not. A map library that needs inline styles means revisiting the CSP.
- **Outputs:** `SiteUrl` (with trailing slash) and `SiteOrigin` (no slash, for CORS allow-lists).

## Context

- `-c siteDir=<dir>`: the folder to upload.
- `-c apiOrigin=https://<id>.lambda-url.<region>.on.aws`: adds the API function URL to `connect-src`. Must be a bare https origin; anything else fails the synth.

Later additions go in `infra/web.py` (`CONNECT_HOSTS`, `IMG_HOSTS`), with the CSP test updated at the same time. Radar tiles need `https://tilecache.rainviewer.com` in `IMG_HOSTS`.

## Free tier

CloudFront's always-free allowance covers 10 million requests and 1 TB out per month. S3 storage and requests for a site of a few hundred KB are well inside the allowance (after the 12-month free tier, a few cents a month at most). Not used because they cost money: WAF, access or real-time logs, Lambda@Edge, CloudFront Functions, Route 53, KMS, versioning.

Suppressed cdk-nag findings (each with its reason in code): S1 (no access log bucket), CFR1 (no geo restriction), CFR2 (no WAF), CFR3 (no logging), CFR4 (TLS floor not settable on the default domain), and IAM4, IAM5 and L1 for CDK's own BucketDeployment helper only.

## Adding a custom domain later

1. Request an ACM certificate in `us-east-1` (free) and create a Route 53 hosted zone (about $0.50 a month) or use an external DNS provider.
2. Pass `domain_names` and `certificate` to the `Distribution` and set `minimum_protocol_version=TLS_V1_2_2021`. This also lets you remove the CFR4 suppression.
3. Add an alias record to the distribution, and add the new origin to the API's CORS list.
