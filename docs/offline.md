# Offline access

The app opens with no network once it has been opened online before, and shows the last forecast it fetched. There are two separate caches with different owners.

## 1. The app shell (service worker)

`frontend/public/sw.js` keeps the files the app is made of: `index.html`, the hashed JS and CSS, the bundled Inter `.woff2` files, icons and the manifest.

- **Versioned per build.** `frontend/stamp-sw.mjs` (a Vite plugin, helpers in `src/swManifest.ts`) writes a build ID (a hash of every shell file's path and content) and the file list into `dist/sw.js`. The cache is named `shell-<build id>`. A deploy changes `sw.js`, the browser installs the new worker, which fills its own cache; on activate it deletes every other `shell-*` cache.
- **Updates.** (The production build is a single script with no lazy chunks, so an open old page needs no further files from the deleted cache.) The new worker takes over at once (`skipWaiting` and `clients.claim`). The page already open keeps its old script until the next launch; there is no "update available" prompt. The previous build's `/assets/*` files stay on the CDN until the following deploy (see `docs/hosting.md`), so the open page keeps working.
- **`sw.js` stays `no-cache`** at the CDN (default behaviour in `infra/web.py`, asserted in `tests/test_infra.py`), so updates are found.
- **Requests handled:** same-origin GETs for files in the list (cache first), and navigations (network first, then the cached `index.html` when offline). Everything else is left alone.
- **The worker never caches data.** Weather (Open-Meteo, backup NWS), alerts (api.weather.gov), the device API and radar tiles are cross-origin and are never touched; `src/sw.test.ts` checks this and that the worker has no runtime `put`/`add`.
- `npm run dev` leaves the build ID as `dev` and the list empty, so the worker does only push there.

## 2. The last good data (app code, localStorage)

`src/offlineCache.ts`, key `weather.offline.v1`, wired in `src/data.ts` and `src/hooks.ts`.

- After each successful fetch the forecast (and the active alerts, with the time they were checked) for that saved city is stored.
- **Bounds:** only saved cities (a removed city's data is deleted at once); entries older than 24 hours are not shown and are dropped on the next write; the whole value is capped at 1.5 MB (the oldest forecast goes first, alerts last). A full or blocked storage just means nothing is shown offline.
- **Expiry:** past 24 hours the offline state appears ("You're offline") with no stale numbers.
- **Alerts:** cached alerts go through `stillActive`, so one past its end time is never shown as active. "No active alerts" is shown only for an answer less than 15 minutes old and never when the check failed. Offline wording always says "Alerts could not be checked".
- Not used for demo data, and nothing here is sent anywhere.

## Screens offline

| Screen | Offline |
| --- | --- |
| Today | Last forecast, a grey notice "Offline. Showing data from 3:42 PM. Alerts could not be checked." |
| Cities | Last forecast per city, same notice; a city with nothing saved says "Offline" |
| Alerts | Cached active alerts (if any) plus "Alerts could not be checked. Last checked ...". Enabling alerts needs a connection |
| Settings | A notice; the switches that talk to the alert service are disabled and say they need a connection (a city's alerts switch is a local change, synced when back online, so it stays on) |
| Map | Its existing "offline" state (tiles are never cached) |

On reconnect (`online` event) and whenever the app comes to the front, data is fetched again and the notice clears.

## Testing on a phone

1. Deploy, open the app from the Home Screen online, and wait for the forecast to show. Open Cities once.
2. Close the app fully, turn on airplane mode, open it again: the shell loads and Today shows the notice with the time of the data.
3. Check Alerts (cannot be checked), Settings (switches disabled), Map (offline message).
4. Turn airplane mode off: within a few seconds the notice goes away and the time updates.
5. After a new deploy, open the app online once; the next launch uses the new build.
