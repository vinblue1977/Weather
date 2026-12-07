import type { Api } from './api';
import type { Store } from './cities';

const FLAG = 'weather.push.v1';

/** "1" when the person turned alerts on here. The server holds the subscription; this only says we should keep it alive. */
export function createPushFlag(storage: Store | null) {
  const listeners = new Set<() => void>();
  const read = () => {
    try {
      return storage?.getItem(FLAG) === '1';
    } catch {
      return false;
    }
  };
  let on = read();
  // Another window turned alerts on or off (or deleted this device's data): showing the old answer here would leave
  // someone believing they will be warned.
  globalThis.addEventListener?.('storage', (e) => {
    const { key } = e as StorageEvent;
    if (key !== FLAG && key !== null) return;
    on = read();
    listeners.forEach((l) => l());
  });
  return {
    get: () => on,
    set(value: boolean) {
      on = value;
      try {
        storage?.setItem(FLAG, value ? '1' : '0');
      } catch {
        // Storage blocked: the flag lasts for this session only.
      }
      listeners.forEach((l) => l());
    },
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

export type PushFlag = ReturnType<typeof createPushFlag>;

/** The VAPID public key as the bytes `pushManager.subscribe` wants. */
export function keyToBytes(key: string): Uint8Array<ArrayBuffer> {
  const b64 = key.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(key.length / 4) * 4, '=');
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export type Support = 'ok' | 'install' | 'unsupported';

/** The slice of the browser we look at, so tests can fake it. */
export interface Env {
  userAgent: string;
  platform: string;
  maxTouchPoints: number;
  standalone: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasNotification: boolean;
}

export function browserEnv(): Env {
  const nav = navigator as Navigator & { standalone?: boolean };
  return {
    userAgent: nav.userAgent,
    platform: nav.platform,
    maxTouchPoints: nav.maxTouchPoints,
    standalone: nav.standalone === true || window.matchMedia('(display-mode: standalone)').matches,
    hasServiceWorker: 'serviceWorker' in navigator,
    hasPushManager: 'PushManager' in window,
    hasNotification: 'Notification' in window,
  };
}

/** iPhones and iPads only allow web push for an app added to the Home Screen; elsewhere a browser tab is fine. */
export function pushSupport(env: Env): Support {
  const ios = /iPhone|iPad|iPod/.test(env.userAgent) || (env.platform === 'MacIntel' && env.maxTouchPoints > 1);
  if (ios && !env.standalone) return 'install';
  return env.hasServiceWorker && env.hasPushManager && env.hasNotification ? 'ok' : 'unsupported';
}

export type EnableResult = 'enabled' | 'denied';

export interface Browser {
  requestPermission(): Promise<NotificationPermission>;
  registration(): Promise<Pick<ServiceWorkerRegistration, 'pushManager'>>;
}

/** Subscribes this browser, reusing a subscription made with the same key and replacing one made with another. */
async function subscribe(reg: Pick<ServiceWorkerRegistration, 'pushManager'>, key: string): Promise<PushSubscription> {
  const existing = await reg.pushManager.getSubscription();
  const wanted = keyToBytes(key);
  if (existing) {
    const have = existing.options.applicationServerKey;
    // Replace only a subscription known to use another key; one whose key the browser does not expose is kept.
    if (!have || sameBytes(new Uint8Array(have), wanted)) return existing;
    await existing.unsubscribe();
  }
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted });
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/**
 * "Enable alerts": ask permission (this must be the first await, so it still counts as a tap), register the device,
 * subscribe with the VAPID public key and hand the subscription to the server. Throws on a failed step; nothing is
 * kept on the server unless every step worked.
 */
export async function enablePush(browser: Browser, api: Pick<Api, 'register' | 'putSubscription'>, key: string): Promise<EnableResult> {
  const permission = await browser.requestPermission();
  if (permission !== 'granted') return 'denied';
  await api.register();
  const sub = await subscribe(await browser.registration(), key);
  await api.putSubscription(sub.toJSON());
  return 'enabled';
}

/** Turns push off: the server stops sending first, then this browser drops its subscription. */
export async function disablePush(browser: Pick<Browser, 'registration'>, api: Pick<Api, 'deleteSubscription'>): Promise<void> {
  await api.deleteSubscription();
  const sub = await (await browser.registration()).pushManager.getSubscription();
  await sub?.unsubscribe();
}

/**
 * On launch, when alerts are on: make sure the browser still has a subscription and the server has the current one
 * (a push service may rotate it). Does nothing when permission was withdrawn.
 */
export async function refreshPush(
  browser: Pick<Browser, 'registration'>,
  api: Pick<Api, 'putSubscription'>,
  key: string,
  permission: NotificationPermission,
): Promise<void> {
  if (permission !== 'granted') return;
  const sub = await subscribe(await browser.registration(), key);
  await api.putSubscription(sub.toJSON());
}
