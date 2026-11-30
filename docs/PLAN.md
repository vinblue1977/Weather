# Weather PWA plan

## Context
Build an iPhone-first weather PWA (US only): multi-day forecast, wind/rain/snow, weather map, user-managed list of US cities, and frequent push alerts during severe weather. `Weather/` is empty and not a git repo. It will mirror `github.com/vinblue1977/TennisTracker` for CI, Claude rules and stack, so the same workflow (squash PRs, auto-merge, Dependabot, OIDC deploy) carries over. Mock comes first: nothing but a static mock is built until the user approves screenshots.

## Model repo: what to copy (adapt names, `tennis-tracker` -> `weather`)
- `CLAUDE.md`: PR rules (gh pr list first, one open PR, conventional titles, `make check`, `gh pr merge --auto --squash`, branch cleanup). Add the user's global rule: `/code-review` the local changes before the first push, findings shown in chat as a table. Drop the layer/Dependabot section only if no Lambda layer is used (we will use one for `cryptography`, so keep it).
- `.claude/settings.json`: read-only allowlist + ruff-format hook.
- `.github/workflows/`: `ci.yml` (scope, python, frontend, synth, checks, workflow-lint, dependency-review, changes, deploy via OIDC, smoke test, alert-on-failure), `pr-title.yml`, `dependabot-automerge.yml`; `.github/dependabot.yml`. Keep SHA-pinned actions and ubuntu-24.04.
- `Makefile` (install, check, lint, test, audit, frontend, privacy, lock, layer, synth, diff), `scripts/check_size.sh` (150 KB gz budget), `scripts/check_personal_data.sh`, `scripts/build_layer.sh`, `pyproject.toml` (ruff+bandit rules), `pyrightconfig.json`, hashed lockfiles via pip-tools, `cdk.json`, `layer/`.
- Stack (no login, so no Cognito or `infra/login`): AWS CDK (Python) with cdk-nag, DynamoDB single table, Python 3.14 arm64 Lambdas, S3+CloudFront site, preact frontend (Vite, Vitest, ESLint), `frontend/public/sw.js`.
- Reuse nearly verbatim: `backend/push/webpush.py` (RFC 8291/8292 on `cryptography`, push-host allowlist, `Gone`), `backend/push/notify.py`, `infra/push.py` (VAPID in SSM SecureString `/weather/vapid-private-key`), `frontend/src/components/Notifications.tsx` (iOS home-screen permission flow), `sw.js` push + notificationclick handlers, `mock.ts` demo-data pattern with `make frontend` guard that fails if mock leaks into the build.

## Step 0: Mock first (no app code yet)
1. In `Weather/mock/`, write static HTML/CSS screens at iPhone width: Home (current + hourly + 7-day, wind/rain/snow tiles), City list + "Add city" search, Map (radar + rain/snow/wind toggle), Alerts (active + history), Settings (notifications, severity threshold, per-city alert toggle).
2. Serve locally and screenshot each with the `playwright-iphone` MCP (browser_navigate, browser_take_screenshot).
3. Show screenshots to the user; iterate until approved. Only then continue.

## Features
- **Add US cities:** search by city or ZIP (Open-Meteo geocoding filtered to US; ZIP via zippopotam.us), pick result, saved per device in DynamoDB (`DEVICE#<id>` / `CITY#` items: name, state, lat, lon, alerts on/off). Reorder/remove, cap ~10 cities. GPS "current location" option.
- **Forecast:** Open-Meteo hourly + 7-day: temp, wind speed/gust/direction, rain (mm/in, probability), snowfall, with units toggle (mph/in default).
- **Map:** Leaflet + RainViewer radar tiles, toggles for rain/snow/wind overlay; alert polygons from NWS drawn on the map. Lazy-loaded to stay under the size budget.
- **Frequent updates:** foreground app refreshes forecast on open/`visibilitychange` and every 5 min (every 1 min while a city has an active alert); service worker never caches data (same rule as TennisTracker).
- **Severe-weather notifications:**
  - EventBridge rule every 1 minute -> poller Lambda queries NWS `alerts/active?point=lat,lon` once per unique saved city (deduped across users).
  - DynamoDB `ALERT#<id>` items record what was sent. Push on: new alert, upgrade in severity/urgency, update/extension, and cancellation ("all clear"). Same alert id => same notification `tag` so the phone replaces rather than stacks.
  - Min-severity setting (default Severe+Extreme; Moderate optional). Immediate/Extreme pushes use high urgency and long TTL; expired subscriptions are removed via `Gone`.
  - Poller failures raise a CloudWatch alarm -> SNS email (reuse `ALERT_EMAIL`), since a silent poller means missed warnings. NWS requires a descriptive User-Agent.

## No login: device identity and abuse protection
- Each install gets a random device ID (UUID in localStorage) sent as a bearer secret; the server stores only its hash. Cities, settings and the push subscription hang off that device. Clearing app data or reinstalling starts fresh (optional later: export/import code).
- The API is public, so: API Gateway throttling + usage limits, request size caps, strict input validation (US lat/lon bounds, max ~10 cities/device), push endpoint allowlist from `webpush.py`, no read of other devices' data, and a TTL on devices with no activity for 90 days. cdk-nag suppressions for the unauthenticated routes documented in the stack.
- Smoke test changes from "401 without sign-in" to "400/403 without a valid device ID" plus the Lambda direct-invoke check.

## Backend layout (mirrors TennisTracker)
`backend/api/` (cities, settings, push subscribe/test), `backend/alerts/` (poller, nws client, dedupe, message builder), `backend/push/` (copied), `infra/stack.py`, `infra/web.py`, `infra/push.py`. Tests in `tests/` with recorded NWS and Open-Meteo fixtures.

## Delivery sequence (one PR at a time, per repo rules)
0. Mock approved (above).
1. Bootstrap: `git init`, GitHub repo (confirm name and public/private with the user before creating), copy CI/Claude-rules files, empty CDK stack + frontend shell, branch protection (squash only, required `checks`), secrets (`AWS_DEPLOY_ROLE_ARN`, `ALERT_EMAIL`, `AUTOMERGE_TOKEN`, `PII_DENYLIST`), OIDC deploy role, VAPID key in SSM.
2. feat: forecast + city list/add.
3. feat: map.
4. feat: alert poller + push.
5. polish: offline shell, widget optional.
Each PR: `/code-review` locally first (user's rule), `make check`, push, conventional title, `gh pr merge --auto --squash`.

## Verification
- `make check` green locally and in CI (privacy, ruff/pyright, pytest, ESLint/types/Vitest/build, size limit, audit, cdk synth + cdk-nag).
- Poller: unit tests against recorded NWS payloads (new, upgrade, update, cancel, duplicate); `cdk deploy` smoke test as in TennisTracker (site 200, API 401, Lambda invoke has no FunctionError).
- UI: Playwright `playwright-iphone` screenshots of the built app compared against the approved mock.
- End to end on a real iPhone: install to Home Screen, add two cities, turn on notifications, trigger poller with a test alert, confirm push arrives, updates replace it, and cancellation sends all-clear.

## Open assumptions (will confirm when bootstrapping)
No login (device-based); repo name `Weather`/visibility; AWS region us-east-2 as in the model repo.
