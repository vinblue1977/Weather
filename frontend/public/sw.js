// Service worker: shows severe-weather notifications sent by the alert poller (backend/alerts/message.py).
// It has no fetch handler and caches nothing; it exists only for Web Push. Plain JavaScript, served as-is at /sw.js.
// Payload: {title, body, tag, url, kind: new|upgrade|update|cancel, severity}. Wording comes from the server; it is shown unchanged.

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

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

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
