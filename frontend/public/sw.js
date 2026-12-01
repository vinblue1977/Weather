// Service worker: (1) shows severe-weather notifications sent by the alert poller (backend/alerts/message.py);
// (2) keeps the app shell (index.html, hashed JS/CSS, the bundled font, icons, manifest) so the app opens offline.
// It never caches data: no weather, alert, API or map-tile response goes through it (the app keeps its last good
// data itself, in localStorage). Plain JavaScript, served as-is at /sw.js, no-cache at the CDN.
// Payload: {title, body, tag, url, kind: new|upgrade|update|cancel, severity}. Wording comes from the server; it is shown unchanged.

// Stamped by the Vite build (frontend/vite.config.ts, src/swManifest.ts): a hash of the built files and their paths.
// Left as 'dev' and empty in `npm run dev`, where the worker only does push.
const BUILD = 'dev';
const PRECACHE = [];
const CACHE_PREFIX = 'shell-';
const CACHE = CACHE_PREFIX + BUILD;
const SHELL = new Set(PRECACHE);
const INDEX = '/index.html';

const FALLBACK_TITLE = 'Weather alert';
const ICON = '/icon-192.png';

/** Only same-site paths: a payload must never be able to open another site. */
function safeUrl(url) {
  return typeof url === 'string' && url.startsWith('/') && !url.startsWith('//') && !url.includes('\\') ? url : '/#/alerts';
}

function text(value, max) {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

/** The notification to show for a push payload (anything unreadable still yields one: browsers require it). */
function describe(data) {
  const d = data !== null && typeof data === 'object' ? data : {};
  const kind = text(d.kind, 10);
  const options = {
    body: text(d.body, 220),
    icon: ICON,
    // One tag per alert thread, so an update replaces the earlier notification instead of stacking.
    tag: text(d.tag, 64) || undefined,
    // A new alert or an upgrade should sound again even when it replaces a quieter one; updates and all-clears should not.
    renotify: Boolean(d.tag) && (kind === 'new' || kind === 'upgrade'),
    requireInteraction: d.severity === 'Extreme' && kind !== 'cancel',
    data: { url: safeUrl(d.url) },
  };
  return { title: text(d.title, 100) || FALLBACK_TITLE, options };
}

function readPayload(event) {
  try {
    return event.data ? event.data.json() : null;
  } catch {
    return null;
  }
}

// A new worker takes over at once. The page already open keeps running its old script until the next launch (no
// "update available" prompt); the old hashed files stay on the CDN until the following deploy.
self.addEventListener('install', (event) => {
  if (SHELL.size > 0) {
    // `reload` skips the browser's HTTP cache, so the shell is never assembled from files of two builds.
    event.waitUntil(self.caches.open(CACHE).then((cache) => cache.addAll(PRECACHE.map((path) => new Request(path, { cache: 'reload' })))));
  }
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Every earlier build's shell goes; nothing else is ever stored by this worker.
      for (const name of await self.caches.keys()) {
        if (name.startsWith(CACHE_PREFIX) && name !== CACHE) await self.caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

// Only same-origin GETs for the shell are answered. Everything else (weather, alerts, the device API, radar tiles,
// all cross-origin) is left alone and goes to the network as if there were no worker.
if (SHELL.size > 0) {
  self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;
    if (request.mode === 'navigate') {
      // Online: the live page. Offline: the cached shell, whose script then shows the last saved data.
      event.respondWith(fetch(request).catch(async () => (await self.caches.match(INDEX, { cacheName: CACHE })) || Response.error()));
    } else if (SHELL.has(url.pathname)) {
      event.respondWith(self.caches.match(url.pathname, { cacheName: CACHE }).then((hit) => hit || fetch(request)));
    }
  });
}

self.addEventListener('push', (event) => {
  const { title, options } = describe(readPayload(event));
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = safeUrl(event.notification.data && event.notification.data.url);
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (windows) => {
      const open = windows[0];
      if (!open) return self.clients.openWindow(url);
      try {
        await open.focus();
      } catch {
        // Focusing can be refused; still try to point the window at the alert.
      }
      try {
        await open.navigate(url);
      } catch {
        // Not every browser lets a worker navigate a window; the app is still in front.
      }
      return undefined;
    }),
  );
});
