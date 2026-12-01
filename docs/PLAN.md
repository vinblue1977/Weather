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
- **Map:** built differently from this first plan, see "Status" below: NWS MRMS radar over a CARTO dark basemap, no Leaflet, no RainViewer. Rain/snow/wind toggles and alert polygons were not built.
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

## Status (updated 2026-12-01, later)

### Built and deployed (all merged to `main`)
- **#1 to #7:** bootstrap and CI, forecast and saved cities, static hosting (private S3 + CloudFront, CSP), backend (alert poller, push, device API), deploy pipeline (GitHub OIDC, smoke test, daily access check).
- **#9, #11:** `docs/radar.md`, the radar and basemap choices.
- **#10:** frontend push flow: service worker, Enable alerts, saved-city sync to the API, Alerts and Settings screens, alert banner on Today (`docs/push.md`).
- **#12:** Map tab: NWS MRMS radar WMS over CARTO Dark Matter raster tiles, time slider and Play, city chips, loading/error/offline/outside-US states, a small hand-written tile map (no map library).
- **#13:** app icon changed to an amber lightning bolt.
- **#14:** the poller's timing tests made deterministic (a flaky CI failure).
- **#15:** larger text, pure black theme, bolt icon on black, no double-tap zoom.
- **#16:** this plan's status section.
- **#17:** text sizes back to the original except the 10-day forecast and the Tonight's tip card.
- **#18:** tap a forecast day to expand its hourly chart and details (the forecast request now covers all 10 days of hourly data, about 5x larger; the home screen still uses the next 48 hours).
- **#19:** the Today sub-line is one line: spaced items, dim words, bright figures, dot dividers (`Facts` component, `--dot` token).
- **#20:** offline access (`docs/offline.md`): the service worker caches the app shell in a versioned cache, and the last forecast per saved city and the last alerts are kept in localStorage for up to 24 hours with an "Offline. Showing data from ..." banner and "Alerts could not be checked". The service worker never caches data or map tiles.
- **#21:** the same spaced facts line in the Cities rows.

### Decisions since the first plan
- **US only.** Radar is the NWS MRMS WMS (free, no key, US coverage). RainViewer was rejected: free tier is personal and educational use only. Terms for the NWS WMS endpoints and for CARTO were not confirmed in writing.
- **CARTO basemap key:** a free non-commercial key, passed at build time from the `production` variable `CARTO_KEY` (`VITE_CARTO_KEY`). It is visible in the page, so it is restricted by Referer to the site in CARTO's dashboard. Without a key the app falls back to the keyless tile URL.
- **Theme:** pure black `#000` background with neutral grey cards (`--card #1c1c1e`), accents unchanged; `theme-color` and the manifest are `#000000`. This departs from the navy in the approved mock (`docs/design/mock/`) on the user's request; the mock was not updated.
- **Type scale:** everything is at its original size except the 10-day forecast (17px rows, 15px rain %) and the Tonight's tip card (16px text, 17px title). Sizes are in rem so the system text size applies. Double-tap zoom is off (`touch-action: manipulation`); pinch zoom stays on.
- **Nothing sensitive in the repo or code.** Keys and tokens come from GitHub `production` secrets and variables only. The privacy check fails on any email address, including third-party contacts.
- **Open-source map without a library:** keeps the bundle small (about 28 KB gzipped against the 150 KB limit).

### Open items
- **Push alerts are off in the deployed app.** `VAPID_PUBLIC_KEY` is not set, because the public key was lost and `aws login` was not possible. When ready: sign in with `aws login`, derive the public key from the private key in SSM (print only the public half), run `gh variable set VAPID_PUBLIC_KEY --env production`, then `gh workflow run ci.yml --ref main`. Rotating the pair is the fallback; no subscriptions exist yet.
- **Not tested on a real phone:** the Map, push delivery, offline mode (airplane-mode steps in `docs/offline.md`), the tappable forecast days, the one-line summary, the double-tap zoom fix and the black icon.
- **Untracked in the main checkout:** `uv.lock` and `scripts/setup_github_env.sh`. Commit them in their own reviewed PR, or delete them.
- **In flight:** Map search (search a US city or ZIP on the Map, with an "Add to my cities" action): built and reviewed locally, review fixes in progress, then pushed as its own PR.

### Not built, decide or schedule
- **Map:** Rain/Snow/Wind/Alerts toggles (radar already shows rain and snow together), pinch zoom, component tests for the map screens.
- **Alerts:** an Earlier/history section (needs a backend endpoint to store history).
- **Settings:** a Units section (low value for a US-only app).
- **Privacy:** a "delete my data" button that removes the device and its cities from the server. Turning alerts off today removes only the push subscription; the rest expires after 90 days.
- **Polish:** component tests (needs jsdom as a new dev dependency), real-device checks.
- **Housekeeping:** a read-only free-tier and budget check (needs an AWS sign-in), and removing leftover agent worktrees under `.claude/worktrees`.

### Working rules learned
- One code PR at a time; prepare the next in a worktree, commit locally, push when the first merges. Docs-only PRs are allowed alongside.
- Read the end of `make check` (the privacy step) before saying it passed, and check the exit code.
- Lint workflow files with actionlint before pushing.
- Merges made with `GITHUB_TOKEN` skip the push run; if a PR merges without one, run `gh workflow run ci.yml --ref main`.
- Timing tests use fake clocks or events, never wall-clock sleeps.
- Check `git status` after `git rebase` before running checks or reviews: a conflicted rebase leaves a half-merged tree.
- A merge that needs the branch to be up to date waits until `gh pr update-branch <n>` is run; do it as soon as another PR merges.
- The playwright-iphone browser is shared between agents: take the screenshot right after navigating and check the page URL.
