import { describe, expect, it, vi } from 'vitest';

import { createPushFlag, disablePush, enablePush, keyToBytes, pushSupport, refreshPush, type Env } from './push';

const KEY = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U'; // a public example key from web-push documentation; not ours
const SUB_JSON = { endpoint: 'https://push.example.com/abc', keys: { p256dh: 'x', auth: 'y' } };

function fakeSub(applicationServerKey: ArrayBuffer | null = keyToBytes(KEY).buffer) {
  return { options: { applicationServerKey }, toJSON: () => SUB_JSON, unsubscribe: vi.fn().mockResolvedValue(true) };
}

function fakeBrowser(permission: NotificationPermission, existing: ReturnType<typeof fakeSub> | null = null) {
  const created = fakeSub();
  const pushManager = {
    getSubscription: vi.fn().mockResolvedValue(existing),
    subscribe: vi.fn().mockResolvedValue(created),
  };
  return {
    pushManager,
    created,
    browser: {
      requestPermission: vi.fn().mockResolvedValue(permission),
      registration: vi.fn().mockResolvedValue({ pushManager }),
    },
  };
}

const env = (over: Partial<Env> = {}): Env => ({
  userAgent: 'Mozilla/5.0 (Linux; Android 15)',
  platform: 'Linux armv8l',
  maxTouchPoints: 5,
  standalone: false,
  hasServiceWorker: true,
  hasPushManager: true,
  hasNotification: true,
  ...over,
});

describe('keyToBytes', () => {
  it('decodes a URL-safe base64 VAPID key to 65 bytes starting with 0x04', () => {
    const bytes = keyToBytes(KEY);
    expect(bytes).toHaveLength(65);
    expect(bytes[0]).toBe(4);
  });
});

describe('pushSupport', () => {
  it('is fine in an ordinary browser that has the APIs', () => {
    expect(pushSupport(env())).toBe('ok');
  });
  it('asks iPhone and iPad users to add the app to the Home Screen first', () => {
    expect(pushSupport(env({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', hasPushManager: false }))).toBe('install');
    expect(pushSupport(env({ userAgent: 'Mozilla/5.0 (Macintosh)', platform: 'MacIntel', maxTouchPoints: 5, hasPushManager: false }))).toBe('install');
  });
  it('is fine on iOS once installed', () => {
    expect(pushSupport(env({ userAgent: 'Mozilla/5.0 (iPhone)', standalone: true }))).toBe('ok');
  });
  it('is unsupported when an API is missing', () => {
    expect(pushSupport(env({ hasPushManager: false }))).toBe('unsupported');
    expect(pushSupport(env({ hasNotification: false }))).toBe('unsupported');
    expect(pushSupport(env({ platform: 'MacIntel', maxTouchPoints: 0, hasServiceWorker: false }))).toBe('unsupported');
  });
});

describe('enablePush', () => {
  it('asks permission, registers the device, subscribes with the key and sends the subscription, in that order', async () => {
    const { browser, pushManager } = fakeBrowser('granted');
    const order: string[] = [];
    browser.requestPermission.mockImplementation(async () => (order.push('permission'), 'granted'));
    const api = {
      register: vi.fn(async () => void order.push('register')),
      putSubscription: vi.fn(async () => void order.push('subscription')),
    };
    pushManager.subscribe.mockImplementation(async () => (order.push('subscribe'), fakeSub()));
    expect(await enablePush(browser, api as never, KEY)).toBe('enabled');
    expect(order).toEqual(['permission', 'register', 'subscribe', 'subscription']);
    expect(pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: keyToBytes(KEY) });
    expect(api.putSubscription).toHaveBeenCalledWith(SUB_JSON);
  });

  it('does nothing else when permission is refused', async () => {
    const { browser, pushManager } = fakeBrowser('denied');
    const api = { register: vi.fn(), putSubscription: vi.fn() };
    expect(await enablePush(browser, api as never, KEY)).toBe('denied');
    expect(api.register).not.toHaveBeenCalled();
    expect(pushManager.subscribe).not.toHaveBeenCalled();
  });

  it('reuses a subscription made with the same key', async () => {
    const existing = fakeSub();
    const { browser, pushManager } = fakeBrowser('granted', existing);
    const api = { register: vi.fn(), putSubscription: vi.fn() };
    await enablePush(browser, api as never, KEY);
    expect(pushManager.subscribe).not.toHaveBeenCalled();
    expect(existing.unsubscribe).not.toHaveBeenCalled();
  });

  it('keeps a subscription whose key the browser does not expose', async () => {
    const existing = fakeSub(null);
    const { browser, pushManager } = fakeBrowser('granted', existing);
    await enablePush(browser, { register: vi.fn(), putSubscription: vi.fn() } as never, KEY);
    expect(existing.unsubscribe).not.toHaveBeenCalled();
    expect(pushManager.subscribe).not.toHaveBeenCalled();
  });

  it('replaces a subscription made with a different key', async () => {
    const existing = fakeSub(new Uint8Array(65).buffer);
    const { browser, pushManager } = fakeBrowser('granted', existing);
    const api = { register: vi.fn(), putSubscription: vi.fn() };
    await enablePush(browser, api as never, KEY);
    expect(existing.unsubscribe).toHaveBeenCalled();
    expect(pushManager.subscribe).toHaveBeenCalled();
  });

  it('never sends a subscription when registration fails', async () => {
    const { browser } = fakeBrowser('granted');
    const api = { register: vi.fn().mockRejectedValue(new Error('429')), putSubscription: vi.fn() };
    await expect(enablePush(browser, api as never, KEY)).rejects.toThrow('429');
    expect(api.putSubscription).not.toHaveBeenCalled();
  });
});

describe('disablePush', () => {
  it('tells the server first, then drops the browser subscription', async () => {
    const existing = fakeSub();
    const { browser } = fakeBrowser('granted', existing);
    const api = { deleteSubscription: vi.fn().mockResolvedValue(null) };
    await disablePush(browser, api as never);
    expect(api.deleteSubscription).toHaveBeenCalled();
    expect(existing.unsubscribe).toHaveBeenCalled();
  });

  it('keeps the browser subscription when the server could not be told', async () => {
    const existing = fakeSub();
    const { browser } = fakeBrowser('granted', existing);
    const api = { deleteSubscription: vi.fn().mockRejectedValue(new Error('offline')) };
    await expect(disablePush(browser, api as never)).rejects.toThrow('offline');
    expect(existing.unsubscribe).not.toHaveBeenCalled();
  });
});

describe('refreshPush', () => {
  it('re-sends the current subscription at launch', async () => {
    const { browser } = fakeBrowser('granted', fakeSub());
    const api = { putSubscription: vi.fn() };
    await refreshPush(browser, api as never, KEY, 'granted');
    expect(api.putSubscription).toHaveBeenCalledWith(SUB_JSON);
  });

  it('does nothing when permission was withdrawn', async () => {
    const { browser } = fakeBrowser('denied');
    const api = { putSubscription: vi.fn() };
    await refreshPush(browser, api as never, KEY, 'denied');
    expect(browser.registration).not.toHaveBeenCalled();
    expect(api.putSubscription).not.toHaveBeenCalled();
  });
});

describe('push flag', () => {
  it('is off by default, persists, and tells listeners', () => {
    const data = new Map<string, string>();
    const storage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
    const flag = createPushFlag(storage);
    expect(flag.get()).toBe(false);
    const heard = vi.fn();
    flag.subscribe(heard);
    flag.set(true);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(createPushFlag(storage).get()).toBe(true);
    flag.set(false);
    expect(createPushFlag(storage).get()).toBe(false);
  });

  it('works for the session when storage is unavailable', () => {
    const flag = createPushFlag({ getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } });
    expect(flag.get()).toBe(false);
    flag.set(true);
    expect(flag.get()).toBe(true);
    expect(createPushFlag(null).get()).toBe(false);
  });
});

describe('the alerts-on flag across windows', () => {
  it('follows a change made in another window, and tells the screens', () => {
    let saved = '1';
    let notify: (e: { key: string | null }) => void = () => {};
    vi.stubGlobal('addEventListener', (_: string, fn: typeof notify) => (notify = fn));
    const flag = createPushFlag({ getItem: () => saved, setItem: () => {} });
    const seen: boolean[] = [];
    flag.subscribe(() => seen.push(flag.get()));
    saved = '0';
    notify({ key: 'weather.cities.v1' });
    expect(flag.get()).toBe(true);
    notify({ key: 'weather.push.v1' });
    expect(seen).toEqual([false]);
    vi.unstubAllGlobals();
  });
});
