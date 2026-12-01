import { ApiError, createApi, type Api } from './api';
import { browserStorage } from './cities';
import { config } from './config';
import { cityStore } from './data';
import { browserEnv, createPushFlag, disablePush, enablePush, pushSupport, refreshPush, type Browser, type EnableResult, type Support } from './push';
import { startCitySync, syncCities } from './sync';

/** The browser-side wiring of push: one device ID, one API client, one "alerts are on" flag, one city sync. */

const DEVICE_KEY = 'weather.device.v1';
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const pushFlag = createPushFlag(browserStorage());

/** Random, made here, kept here. The server stores only its hash; losing it just means registering again. */
function deviceId(): string {
  const storage = browserStorage();
  try {
    const saved = storage?.getItem(DEVICE_KEY);
    if (saved && UUID_V4.test(saved)) return saved;
  } catch {
    // fall through to a fresh one
  }
  const id = crypto.randomUUID();
  try {
    storage?.setItem(DEVICE_KEY, id);
  } catch {
    // Storage blocked: this session's ID is lost on close, which only costs a re-registration.
  }
  return id;
}

let api: Api | null | undefined;
/** The API client, or null when this build has no API address. Made on first use, so nothing is generated until needed. */
export function getApi(): Api | null {
  if (api === undefined) api = config.apiOrigin ? createApi(fetch.bind(globalThis), config.apiOrigin, deviceId()) : null;
  return api;
}

/** Whether this build can offer alerts at all (it needs the API address and the VAPID public key). */
export const alertsConfigured = (): boolean => Boolean(config.apiOrigin && config.vapidKey);

export function support(): Support {
  return pushSupport(browserEnv());
}

export function permission(): NotificationPermission {
  return 'Notification' in window ? Notification.permission : 'denied';
}

const browser: Browser = {
  requestPermission: () => Notification.requestPermission(),
  // `ready` never settles when the worker failed to register, so give up after a while instead of spinning forever.
  registration: () =>
    Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('The notification service did not start')), 10_000)),
    ]),
};

const sync = startCitySync(
  cityStore,
  () => pushFlag.get(),
  async (cities) => {
    const a = getApi();
    if (a) await syncCities(a, cities);
  },
);

/** Alerts are on only when the person turned them on here and the browser still allows notifications. */
export function alertsOn(): boolean {
  return pushFlag.get() && permission() === 'granted';
}

export async function enableAlerts(): Promise<EnableResult> {
  const a = getApi();
  if (!a || !config.vapidKey) throw new Error('Alerts are not set up in this build');
  const result = await enablePush(browser, a, config.vapidKey);
  if (result === 'enabled') {
    pushFlag.set(true);
    sync.now();
  }
  return result;
}

export async function disableAlerts(): Promise<void> {
  const a = getApi();
  if (!a) return;
  await disablePush(browser, a);
  pushFlag.set(false);
}

/** A message a person can act on; the server's own wording is used only for its limits (429/503), which are written for people. */
export function explain(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 0) return 'Could not reach the alert service. Check your connection and try again.';
    if (e.status === 429 || e.status === 503 || e.status === 409) return e.message;
  }
  return 'Something went wrong. Please try again.';
}

/** Called once at launch: registers the service worker, then keeps an enabled device's subscription and cities current. */
export function startPush(): void {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').then(
    () => {
      const a = getApi();
      if (!pushFlag.get() || !a || !config.vapidKey) return;
      void refreshPush(browser, a, config.vapidKey, permission()).catch(() => undefined);
      sync.now();
    },
    () => undefined, // an unsupported or blocked worker only means no push
  );
}
