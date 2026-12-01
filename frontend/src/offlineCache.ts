import type { Store } from './cities';
import type { WeatherAlert } from './weather/alerts';
import type { Forecast } from './weather/types';

/**
 * The last good forecast per saved city and the last active alerts, kept in localStorage (never in the service worker)
 * so the app can show them with no connection. Bounded: only saved cities, nothing older than a day, a size cap.
 */

export const OFFLINE_KEY = 'weather.offline.v1';
/** Bump when `Forecast` or `WeatherAlert` change shape: data saved by another version is discarded, never rendered. */
export const SCHEMA = 1;
/** Older data is not shown: the offline state appears instead of stale numbers. */
export const MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Serialized size cap, well under the ~5 MB a browser allows per site. The oldest entries go first. */
export const MAX_BYTES = 1_500_000;

interface Entry<T> {
  at: number;
  data: T;
}
interface Snapshot {
  v?: number;
  forecasts: Record<string, Entry<Forecast>>;
  alerts: Record<string, Entry<WeatherAlert[]>>;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const nums = (o: Record<string, unknown>, ...keys: string[]) => keys.every((k) => typeof o[k] === 'number');

/** Checks the fields the screens read, so a saved forecast of an older shape can never crash a render. */
function validForecast(f: unknown): f is Forecast {
  if (!isObject(f) || typeof f.fetchedAt !== 'number' || !isObject(f.current) || !nums(f.current, 'temp', 'feels', 'code')) return false;
  const hour = (h: unknown) => isObject(h) && typeof h.time === 'string' && nums(h, 'temp', 'feels', 'code');
  const day = (d: unknown) => isObject(d) && typeof d.date === 'string' && nums(d, 'hi', 'lo', 'code');
  return Array.isArray(f.hours) && f.hours.every(hour) && Array.isArray(f.allHours) && f.allHours.every(hour) && Array.isArray(f.days) && f.days.every(day);
}

function validAlerts(a: unknown): a is WeatherAlert[] {
  return Array.isArray(a) && a.every((x) => isObject(x) && typeof x.id === 'string' && typeof x.event === 'string' && typeof x.severity === 'string' && (x.ends === null || typeof x.ends === 'number'));
}

/** True while an entry is young enough to show (a clock set back makes `at` look like the future: also rejected). */
export function isFresh(at: number, now: number): boolean {
  return Number.isFinite(at) && at <= now + 60_000 && now - at <= MAX_AGE_MS;
}

function parse(raw: string | null, now: number): Snapshot {
  const empty: Snapshot = { forecasts: {}, alerts: {} };
  if (!raw) return empty;
  try {
    const p: unknown = JSON.parse(raw);
    if (!isObject(p) || p.v !== SCHEMA) return empty;
    const out: Snapshot = { forecasts: {}, alerts: {} };
    for (const [id, e] of Object.entries(isObject(p.forecasts) ? p.forecasts : {})) {
      if (isObject(e) && typeof e.at === 'number' && isFresh(e.at, now) && validForecast(e.data)) out.forecasts[id] = { at: e.at, data: e.data };
    }
    for (const [id, e] of Object.entries(isObject(p.alerts) ? p.alerts : {})) {
      if (isObject(e) && typeof e.at === 'number' && isFresh(e.at, now) && validAlerts(e.data)) out.alerts[id] = { at: e.at, data: e.data };
    }
    return out;
  } catch {
    return empty;
  }
}

/** Drops entries for cities that are no longer saved, then the oldest entries until the serialized form fits `maxBytes`. */
export function bound(snap: Snapshot, savedIds: readonly string[], maxBytes = MAX_BYTES): Snapshot {
  const keep = new Set(savedIds);
  const next: Snapshot = { forecasts: {}, alerts: {} };
  for (const [id, e] of Object.entries(snap.forecasts)) if (keep.has(id)) next.forecasts[id] = e;
  for (const [id, e] of Object.entries(snap.alerts)) if (keep.has(id)) next.alerts[id] = e;
  while (JSON.stringify(next).length > maxBytes) {
    const all = [
      ...Object.entries(next.forecasts).map(([id, e]) => ({ kind: 'forecasts' as const, id, at: e.at })),
      ...Object.entries(next.alerts).map(([id, e]) => ({ kind: 'alerts' as const, id, at: e.at })),
    ];
    // Forecasts are the big part: drop the oldest forecast first, alerts only when there is nothing else to drop.
    const pool = all.some((x) => x.kind === 'forecasts') ? all.filter((x) => x.kind === 'forecasts') : all;
    const oldest = pool.sort((a, b) => a.at - b.at)[0];
    if (!oldest) break;
    Reflect.deleteProperty(next[oldest.kind], oldest.id);
  }
  return next;
}

export function createOfflineCache(storage: Store | null, savedIds: () => string[], clock: () => number = Date.now) {
  function read(): Snapshot {
    try {
      return parse(storage?.getItem(OFFLINE_KEY) ?? null, clock());
    } catch {
      return { forecasts: {}, alerts: {} };
    }
  }
  function write(snap: Snapshot) {
    try {
      storage?.setItem(OFFLINE_KEY, JSON.stringify({ v: SCHEMA, ...bound(snap, savedIds()) }));
    } catch {
      // Storage full or blocked: the app still works, it just has nothing to show offline.
    }
  }
  return {
    forecast: (id: string): Entry<Forecast> | undefined => read().forecasts[id],
    alerts: (id: string): Entry<WeatherAlert[]> | undefined => read().alerts[id],
    saveForecast(id: string, data: Forecast) {
      const snap = read();
      snap.forecasts[id] = { at: data.fetchedAt, data };
      write(snap);
    },
    saveAlerts(id: string, data: WeatherAlert[]) {
      const snap = read();
      snap.alerts[id] = { at: clock(), data };
      write(snap);
    },
    /** Forgets everything for cities that are no longer saved (call after the list changes). */
    prune: () => write(read()),
  };
}

export type OfflineCache = ReturnType<typeof createOfflineCache>;

/** "3:42 PM" today, "Mon 3:42 PM" on another day (data is never older than a day, so a weekday is unambiguous). */
export function formatAt(at: number, now: number, locale?: string): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date(now).toDateString() ? time : `${d.toLocaleDateString(locale, { weekday: 'short' })} ${time}`;
}

/**
 * The calm line shown when a refresh failed and older data is on screen. It always says alerts were not checked:
 * the app must never suggest "no alerts" when it could not look.
 */
export function offlineText(online: boolean, dataAt: number, now: number, locale?: string): string {
  const lead = online ? "Can't reach the weather service." : 'Offline.';
  return `${lead} Showing data from ${formatAt(dataAt, now, locale)}. Alerts could not be checked.`;
}

/** For the Alerts screen: what was last known, or that nothing could be checked. */
export function alertsOfflineText(online: boolean, checkedAt: number | undefined, now: number, locale?: string): string {
  const lead = online ? "Can't reach the alert service." : 'Offline.';
  return checkedAt === undefined ? `${lead} Alerts could not be checked.` : `${lead} Alerts could not be checked. Last checked ${formatAt(checkedAt, now, locale)}.`;
}
