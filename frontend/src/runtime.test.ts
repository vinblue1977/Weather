// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const unsubscribe = vi.fn(async () => true);

/** A fresh copy of the wiring, in a build that has an alert service, with alerts already on. */
async function load(answer: () => Promise<Response>) {
  vi.resetModules();
  vi.doMock('./config', () => ({ config: { apiOrigin: 'https://api.example.com', vapidKey: undefined } }));
  vi.stubGlobal('fetch', vi.fn(answer));
  localStorage.setItem('weather.push.v1', '1');
  localStorage.setItem('weather.device.v1', '3b241101-e2bb-4255-8caf-4136c566a962');
  localStorage.setItem('weather.cities.v1', 'kept');
  return import('./runtime');
}

beforeEach(() => {
  const registration = { pushManager: { getSubscription: async () => ({ unsubscribe }) } };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { ready: Promise.resolve(registration) } });
});

afterEach(() => {
  localStorage.clear();
  unsubscribe.mockClear();
  vi.unstubAllGlobals();
  vi.doUnmock('./config');
});

describe('deleteMyData', () => {
  it('turns alerts off, drops the subscription and the device ID once the server confirms, and keeps the cities', async () => {
    const runtime = await load(async () => new Response(null, { status: 204 }));
    const before = runtime.getApi();
    await runtime.deleteMyData();
    expect(runtime.pushFlag.get()).toBe(false);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('weather.device.v1')).toBe('');
    expect(localStorage.getItem('weather.cities.v1')).toBe('kept');
    expect(runtime.getApi()).not.toBe(before);
    expect(localStorage.getItem('weather.device.v1')).not.toBe('3b241101-e2bb-4255-8caf-4136c566a962');
  });

  it('changes nothing here when the server does not confirm', async () => {
    const runtime = await load(() => Promise.reject(new TypeError('Failed to fetch')));
    await expect(runtime.deleteMyData()).rejects.toMatchObject({ status: 0 });
    expect(runtime.pushFlag.get()).toBe(true);
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(localStorage.getItem('weather.device.v1')).toBe('3b241101-e2bb-4255-8caf-4136c566a962');
  });
});
