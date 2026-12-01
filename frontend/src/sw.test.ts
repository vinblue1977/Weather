import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import source from '../public/sw.js?raw';
import { stampWorker } from './swManifest';

type Handler = (event: unknown) => void;

/** Runs the real service worker file against a fake worker scope and returns what it registered. `stamped` is what the build writes in. */
function load(stamped?: { id: string; paths: string[] }) {
  const handlers = new Map<string, Handler>();
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const windows: { focus: ReturnType<typeof vi.fn>; navigate: ReturnType<typeof vi.fn> }[] = [];
  const openWindow = vi.fn().mockResolvedValue(null);
  const store = new Map<string, Map<string, string>>();
  const caches = {
    keys: vi.fn(async () => [...store.keys()]),
    delete: vi.fn(async (name: string) => store.delete(name)),
    open: vi.fn(async (name: string) => {
      const entries = store.get(name) ?? new Map<string, string>();
      store.set(name, entries);
      return { addAll: vi.fn(async (reqs: Request[]) => reqs.forEach((r) => entries.set(new URL(r.url, 'https://site.test').pathname, 'cached'))) };
    }),
    match: vi.fn(async (path: string, opts: { cacheName: string }) => {
      const hit = store.get(opts.cacheName)?.get(path);
      return hit === undefined ? undefined : new Response(`${hit}:${path}`);
    }),
  };
  const scope = {
    caches,
    location: { origin: 'https://site.test' },
    addEventListener: (type: string, fn: Handler) => void handlers.set(type, fn),
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn().mockResolvedValue(undefined), matchAll: vi.fn(async () => windows), openWindow },
    registration: { showNotification: vi.fn(async (title: string, options: Record<string, unknown>) => void shown.push({ title, options })) },
  };
  // The file under test is our own, loaded as text so it can run against a fake `self`.
  // eslint-disable-next-line no-new-func
  new Function('self', stamped ? stampWorker(source, stamped.id, stamped.paths) : source)(scope);
  return { handlers, shown, windows, openWindow, scope, store };
}

/** Delivers a push and waits for the promise the worker handed to waitUntil. */
async function push(w: ReturnType<typeof load>, data: unknown, raw?: string) {
  const waits: Promise<unknown>[] = [];
  w.handlers.get('push')?.({
    data: raw !== undefined || data !== undefined ? { json: () => (raw !== undefined ? JSON.parse(raw) : data) } : null,
    waitUntil: (p: Promise<unknown>) => waits.push(p),
  });
  await Promise.all(waits);
}

async function click(w: ReturnType<typeof load>, url: unknown) {
  const close = vi.fn();
  const waits: Promise<unknown>[] = [];
  w.handlers.get('notificationclick')?.({ notification: { close, data: url === undefined ? undefined : { url } }, waitUntil: (p: Promise<unknown>) => waits.push(p) });
  await Promise.all(waits);
  return close;
}

describe('service worker', () => {
  let w: ReturnType<typeof load>;
  beforeEach(() => {
    w = load();
  });

  it('takes over at once', async () => {
    const waits: Promise<unknown>[] = [];
    w.handlers.get('install')?.({});
    w.handlers.get('activate')?.({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
    expect(w.scope.skipWaiting).toHaveBeenCalled();
    expect(w.scope.clients.claim).toHaveBeenCalled();
  });

  it('shows the server wording unchanged, with one tag per alert thread', async () => {
    await push(w, { title: 'Tornado Warning for Raleigh, NC', body: 'Extreme, Immediate. Wake. In effect until 4:45 PM.', tag: 'wxabc', url: '/#alerts', kind: 'new', severity: 'Extreme' });
    expect(w.shown).toHaveLength(1);
    expect(w.shown[0]?.title).toBe('Tornado Warning for Raleigh, NC');
    expect(w.shown[0]?.options).toMatchObject({
      body: 'Extreme, Immediate. Wake. In effect until 4:45 PM.',
      tag: 'wxabc',
      renotify: true,
      requireInteraction: true,
      data: { url: '/#alerts' },
    });
  });

  it('does not make an update or an all-clear sound again, or demand a tap', async () => {
    await push(w, { title: 'Updated: Flood Warning', body: 'x', tag: 'wx1', kind: 'update', severity: 'Severe' });
    await push(w, { title: 'All clear: Tornado Warning', body: 'x', tag: 'wx2', kind: 'cancel', severity: 'Extreme' });
    expect(w.shown[0]?.options).toMatchObject({ renotify: false, requireInteraction: false });
    expect(w.shown[1]?.options).toMatchObject({ renotify: false, requireInteraction: false });
  });

  it('still shows a notification when the payload is missing or unreadable (browsers require one)', async () => {
    await push(w, undefined);
    await push(w, undefined, '{not json');
    await push(w, 'a string');
    expect(w.shown.map((s) => s.title)).toEqual(['Weather alert', 'Weather alert', 'Weather alert']);
    expect(w.shown[0]?.options.tag).toBeUndefined();
    expect(w.shown[0]?.options.renotify).toBe(false); // renotify without a tag is an error in browsers
  });

  it('caps what it shows and ignores fields of the wrong type', async () => {
    await push(w, { title: 'T'.repeat(500), body: 'B'.repeat(500), tag: 5, kind: {}, severity: [] });
    expect((w.shown[0]?.title ?? '').length).toBe(100);
    expect(String(w.shown[0]?.options.body).length).toBe(220);
    expect(w.shown[0]?.options.tag).toBeUndefined();
  });

  it('only ever opens a path on its own site', async () => {
    for (const bad of ['https://evil.example/', '//evil.example/', '/\\evil', `${'java'}script:alert(1)`, 42]) {
      await push(w, { title: 't', url: bad });
    }
    expect(w.shown.map((s) => (s.options.data as { url: string }).url)).toEqual(Array(5).fill('/#/alerts'));
  });

  it('on a tap, closes the notification and opens the app when it is not open', async () => {
    const close = await click(w, '/#alerts');
    expect(close).toHaveBeenCalled();
    expect(w.openWindow).toHaveBeenCalledWith('/#alerts');
  });

  it('on a tap, brings an open window forward and sends it to the alert', async () => {
    const win = { focus: vi.fn().mockResolvedValue(undefined), navigate: vi.fn().mockResolvedValue(undefined) };
    w.windows.push(win);
    await click(w, '/#alerts');
    expect(win.focus).toHaveBeenCalled();
    expect(win.navigate).toHaveBeenCalledWith('/#alerts');
    expect(w.openWindow).not.toHaveBeenCalled();
  });

  it('on a tap, still works where a worker cannot navigate a window', async () => {
    const win = { focus: vi.fn().mockResolvedValue(undefined), navigate: vi.fn().mockRejectedValue(new Error('unsupported')) };
    w.windows.push(win);
    await expect(click(w, undefined)).resolves.toBeDefined();
    expect(win.focus).toHaveBeenCalled();
    expect(win.navigate).toHaveBeenCalledWith('/#/alerts');
  });

  it('has no fetch handler in an unstamped (dev) copy, so it only does push', () => {
    expect(w.handlers.has('fetch')).toBe(false);
  });
});

describe('service worker shell cache', () => {
  const paths = ['/assets/app-1.js', '/assets/outfit-latin-400.woff2', '/index.html', '/manifest.webmanifest'];

  // In a worker, `new Request('/x')` resolves against the worker's own address; Node needs it spelled out.
  beforeEach(() => {
    vi.stubGlobal('Request', class { readonly url: string; constructor(path: string) { this.url = new URL(path, 'https://site.test').href; } });
  });
  afterEach(() => vi.unstubAllGlobals());

  async function lifecycle(w: ReturnType<typeof load>, type: 'install' | 'activate') {
    const waits: Promise<unknown>[] = [];
    w.handlers.get(type)?.({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
  }
  /** Sends a request through the fetch handler; resolves to the response promise, or null when the worker declined it. */
  function request(w: ReturnType<typeof load>, url: string, init: { method?: string; mode?: string } = {}) {
    let answer: Promise<Response> | null = null;
    w.handlers.get('fetch')?.({
      request: { url, method: init.method ?? 'GET', mode: init.mode ?? 'no-cors' },
      respondWith: (p: Promise<Response>) => void (answer = p),
    });
    return answer as Promise<Response> | null;
  }

  it('keys the cache on the build and keeps only the current one on activate', async () => {
    const w = load({ id: 'b2', paths });
    w.store.set('shell-b1', new Map());
    w.store.set('somebody-elses', new Map());
    await lifecycle(w, 'install');
    expect([...w.store.keys()].sort()).toEqual(['shell-b1', 'shell-b2', 'somebody-elses']);
    expect([...(w.store.get('shell-b2')?.keys() ?? [])].sort()).toEqual(paths);
    await lifecycle(w, 'activate');
    expect([...w.store.keys()].sort()).toEqual(['shell-b2', 'somebody-elses']);
    expect(w.scope.clients.claim).toHaveBeenCalled();
    expect(w.scope.skipWaiting).toHaveBeenCalled();
  });

  it('serves a shell file from the cache, and the cached index for a navigation when the network is down', async () => {
    const w = load({ id: 'b1', paths });
    await lifecycle(w, 'install');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    expect(await (await request(w, 'https://site.test/assets/app-1.js'))?.text()).toBe('cached:/assets/app-1.js');
    expect(await (await request(w, 'https://site.test/', { mode: 'navigate' }))?.text()).toBe('cached:/index.html');
  });

  it('never answers data: other origins, non-GET and unlisted paths go straight to the network', async () => {
    const w = load({ id: 'b1', paths });
    await lifecycle(w, 'install');
    const urls = [
      'https://api.open-meteo.com/v1/forecast?latitude=1',
      'https://api.weather.gov/alerts/active?point=1,2',
      'https://tilecache.rainviewer.com/v2/radar/1/256/1/1/1/2_1.png',
      'https://abc.lambda-url.us-east-1.on.aws/settings',
      'https://site.test/assets/not-in-the-list.js',
      'https://site.test/sw.js',
    ];
    for (const url of urls) expect(request(w, url)).toBeNull();
    expect(request(w, 'https://site.test/assets/app-1.js', { method: 'POST' })).toBeNull();
    expect(request(w, 'https://other.test/', { mode: 'navigate' })).toBeNull();
  });

  it('only ever writes the build-time shell list to a cache (no runtime caching of responses)', () => {
    expect(source).not.toMatch(/\.put\(|cache\.add\(/);
    expect(source.match(/addAll\(/g)).toHaveLength(1);
    expect(source).not.toMatch(/https?:\/\//);
  });
});
