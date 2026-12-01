import { beforeEach, describe, expect, it, vi } from 'vitest';

import source from '../public/sw.js?raw';

type Handler = (event: unknown) => void;

/** Runs the real service worker file against a fake worker scope and returns what it registered. */
function load() {
  const handlers = new Map<string, Handler>();
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const windows: { focus: ReturnType<typeof vi.fn>; navigate: ReturnType<typeof vi.fn> }[] = [];
  const openWindow = vi.fn().mockResolvedValue(null);
  const scope = {
    addEventListener: (type: string, fn: Handler) => void handlers.set(type, fn),
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn().mockResolvedValue(undefined), matchAll: vi.fn(async () => windows), openWindow },
    registration: { showNotification: vi.fn(async (title: string, options: Record<string, unknown>) => void shown.push({ title, options })) },
  };
  // The file under test is our own, loaded as text so it can run against a fake `self`.
  // eslint-disable-next-line no-new-func
  new Function('self', source)(scope);
  return { handlers, shown, windows, openWindow, scope };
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
});
