# Push alerts in the app

How the PWA turns on severe-weather notifications. The server side is in `backend/` (see `backend/api/handler.py` for the endpoints).

## What the app does

- **Service worker** (`frontend/public/sw.js`, served at `/sw.js`): receives a Web Push message and always shows a notification (browsers require one). The wording comes from the server unchanged. A tap opens the app on the Alerts screen. It also keeps the app shell for offline use and caches no data (see `docs/offline.md`).
- **Enable alerts** (Alerts screen, or the switch in Settings): asks for notification permission, registers the device (`PUT /device`), subscribes with the VAPID public key and sends the subscription (`PUT /subscription`). Nothing reaches the server until the person taps it.
- **Cities**: while alerts are on, the saved cities (kept in `localStorage`) are mirrored to the server (`GET/POST/PATCH/DELETE /cities`) a second after any change and at every launch. The phone is the source of truth; the server's copy is replaced to match.
- **Settings**: lowest severity (`PUT /settings`), all-clear messages, a test notification (`POST /test`, once a minute) and a per-city alerts switch.
- **Alerts screen and the banner on Today** read the active alerts for the saved cities straight from `api.weather.gov` (allowed in the CSP), so they work whether or not push is on.
- The device ID is a random UUID made on the phone (`weather.device.v1` in `localStorage`); it is the only credential, and the server stores a hash of it.

Turning alerts off removes the push subscription only. The device record and its saved cities stay on the server and expire after 90 days without use, unless the person deletes them.

## Delete my data

Alerts screen, "Your data", "Delete my data" (with a confirm step; it works with alerts on or off and needs a connection). It calls `DELETE /device`, authenticated like every device call, which removes:

- the device's profile (settings and push subscription) and its cities;
- the device's entry in each open alert's record of who was sent it.

Only after the server confirms does the app turn alerts off, discard the device ID (turning alerts on again makes a new one) and drop the browser's push subscription. Saved cities and the offline forecast cache stay on the device. If the request fails, the app says deletion is not confirmed and leaves alerts as they were; trying again is safe.

Limits:

- Sign-up abuse counters (a count per day, and per SHA-256 of the source IP address) are not linked to a device and are not deleted; they expire after 3 days.
- If the alert poller is mid-run, or an alert record was written a moment earlier, the device's hash can reappear or be missed in that record. A later poller run removes it, normally the next one; if that write fails it is tried again on following runs while the record is listed. Alert records expire a day after the alert ends in any case.
- Other open windows of the app follow along once the deletion is confirmed: they show alerts as off and do not use the deleted ID again. While it is still running their controls are not locked, so using alerts in a second window at that very moment can register the old ID once more.

On iPhone and iPad, web push works only for an app added to the Home Screen and opened from there; the screens say so.

## Build-time configuration

Both values are baked into the JavaScript by Vite. They are public (the VAPID **public** key and the API's URL); never put the private key anywhere in the app or the repo.

| Variable | Value | Where it comes from |
| --- | --- | --- |
| `VITE_API_ORIGIN` | the API function URL, no trailing slash | the `ApiUrl` stack output; already the `API_ORIGIN` variable of the `production` environment |
| `VITE_VAPID_PUBLIC_KEY` | the VAPID public key, URL-safe base64 (87 characters) | printed by `scripts/gen_vapid_key.py` when the key pair was made |

A missing or malformed value is ignored: the app still builds and works, but "Enable alerts" says it is not set up (no key) or is hidden behind that message (no API address).

### Deploys (GitHub Actions)

Set the key once as a variable of the `production` environment (it is public, so a variable, not a secret):

```sh
gh variable set VAPID_PUBLIC_KEY --env production --repo vinblue1977/Weather --body '<public key>'
```

The deploy job passes it, and `API_ORIGIN`, to the frontend build. A change to a variable does not start a deploy: run `gh workflow run ci.yml --ref main` afterwards.

### Local development

Put the values in `frontend/.env.local` (git-ignored through `.env*` rules; never commit it):

```
VITE_API_ORIGIN=https://<id>.lambda-url.us-east-2.on.aws
VITE_VAPID_PUBLIC_KEY=<public key>
```

The API only allows CORS from the deployed site's origin, so calls from `localhost` are refused unless you deploy with `-c siteOrigin=http://localhost:5173`. `npm run dev` with `?mock` shows demo alerts for Raleigh without any of this.

### If the public key is lost

Rotate it: generate a new pair with `scripts/gen_vapid_key.py`, store the new private key in SSM, and set the new public key as above. Subscriptions made with the old key stop working; the app notices the key changed and subscribes again at the next launch while alerts are on.

## Testing on a phone

1. Open the site, add it to the Home Screen (iPhone), open it from there.
2. Save a city, then Alerts, Enable alerts, allow notifications.
3. Settings, Send a test notification.
