import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';

import type { City } from './cities';
import { cityStore, loadAlerts, loadForecast, offlineCache } from './data';
import { isFresh } from './offlineCache';
import { startRefresh } from './refresh';
import { alertsOn, deletion, pushFlag } from './runtime';
import type { WeatherAlert } from './weather/alerts';
import type { Forecast } from './weather/types';
import { upToDate } from './weather/upToDate';

/** The saved cities, kept in sync with the store. */
export function useCities() {
  const [state, setState] = useState(cityStore.get());
  useEffect(() => {
    setState(cityStore.get());
    return cityStore.subscribe(() => setState(cityStore.get()));
  }, []);
  return state;
}

/** Whether the device thinks it has a network. The `online` and `offline` events keep it current. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

// Last good forecasts: in memory, so switching screens does not flash a spinner, and in localStorage (offlineCache),
// so they survive closing the app. Data older than a day is never shown.
const memory = new Map<string, Forecast>();

function lastForecast(id: string, now = Date.now()): Forecast | undefined {
  const mem = memory.get(id);
  if (mem && isFresh(mem.fetchedAt, now)) return mem;
  memory.delete(id);
  const saved = offlineCache.forecast(id)?.data;
  if (saved) memory.set(id, saved);
  return saved;
}

export interface Loaded {
  data: Record<string, Forecast | undefined>;
  /** True when the latest fetch for a city failed and there is no older data to show. */
  failed: Record<string, boolean>;
  /** True when the latest refresh failed but older data is still shown. */
  stale: Record<string, boolean>;
  loading: boolean;
  retry: () => void;
}

/** Forecasts for some cities, refreshed on open, when the app becomes visible, and every 5 minutes while visible. */
export function useForecasts(cities: City[]): Loaded {
  const key = cities.map((c) => `${c.id}`).join('|');
  const list = useMemo(() => cities, [key]);
  const [data, setData] = useState<Record<string, Forecast | undefined>>(() => Object.fromEntries(list.map((c) => [c.id, lastForecast(c.id)])));
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const [stale, setStale] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const ctl = new AbortController();
    const run = () => {
      setLoading(true);
      void Promise.allSettled(list.map((c) => loadForecast(c.lat, c.lon, ctl.signal))).then((results) => {
        if (ctl.signal.aborted) return;
        const bad: Record<string, boolean> = {};
        const old: Record<string, boolean> = {};
        results.forEach((r, i) => {
          const c = list[i];
          if (!c) return;
          if (r.status === 'fulfilled') {
            memory.set(c.id, r.value);
            offlineCache.saveForecast(c.id, r.value);
          } else if (lastForecast(c.id)) old[c.id] = true;
          else bad[c.id] = true;
        });
        setData(Object.fromEntries(list.map((c) => [c.id, lastForecast(c.id)])));
        setFailed(bad);
        setStale(old);
        setLoading(false);
      });
    };
    const stop = startRefresh(run);
    return () => {
      stop();
      ctl.abort();
    };
  }, [list, nonce]);

  const retry = useCallback(() => setNonce((n) => n + 1), []);
  // Worked out on every render (each refresh causes one, failed or not), so a saved forecast moves on with the clock.
  const now = Date.now();
  const shown = Object.fromEntries(Object.entries(data).map(([id, f]) => [id, f && upToDate(f, now)]));
  return { data: shown, failed, stale, loading, retry };
}

/** Re-renders when alerts are turned on or off. */
export function useAlertsOn(): boolean {
  const [on, setOn] = useState(alertsOn());
  useEffect(() => {
    setOn(alertsOn());
    const update = () => setOn(alertsOn());
    // Permission can be withdrawn in system settings while the app is open; look again when it comes back to the front.
    document.addEventListener('visibilitychange', update);
    const off = pushFlag.subscribe(update);
    return () => {
      off();
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return on;
}

/** True while "Delete my data" is running, including when the screen was left and opened again. */
export function useDeleting(): boolean {
  const [deleting, setDeleting] = useState(deletion.get());
  useEffect(() => {
    setDeleting(deletion.get());
    return deletion.subscribe(() => setDeleting(deletion.get()));
  }, []);
  return deleting;
}

export interface ActiveAlerts {
  /** Alerts per city id; a city is missing until its first answer arrives. */
  byCity: Record<string, WeatherAlert[] | undefined>;
  /** True when the latest check failed for at least one city (older answers, if any, are still shown). */
  failed: boolean;
  /** When the oldest answer on screen was obtained (ms); undefined when there is none. */
  checkedAt: number | undefined;
  loading: boolean;
  retry: () => void;
}

const alertMemory = new Map<string, { at: number; alerts: WeatherAlert[] }>();

function lastAlerts(id: string, now = Date.now()) {
  const mem = alertMemory.get(id);
  if (mem && isFresh(mem.at, now)) return mem;
  alertMemory.delete(id);
  const saved = offlineCache.alerts(id);
  if (saved) alertMemory.set(id, { at: saved.at, alerts: saved.data });
  return alertMemory.get(id);
}

/** Active NWS alerts for some cities, checked on open, when the app becomes visible, and every 5 minutes while visible. */
export function useActiveAlerts(cities: City[]): ActiveAlerts {
  const key = cities.map((c) => c.id).join('|');
  const list = useMemo(() => cities, [key]);
  const [byCity, setByCity] = useState<Record<string, WeatherAlert[] | undefined>>(() => Object.fromEntries(list.map((c) => [c.id, lastAlerts(c.id)?.alerts])));
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(list.length > 0);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const ctl = new AbortController();
    let seq = 0;
    const run = () => {
      const mine = ++seq;
      setLoading(true);
      void Promise.allSettled(list.map((c) => loadAlerts(c.lat, c.lon, ctl.signal))).then((results) => {
        if (ctl.signal.aborted || mine !== seq) return; // a newer check superseded this one
        let bad = false;
        results.forEach((r, i) => {
          const c = list[i];
          if (!c) return;
          if (r.status === 'fulfilled') {
            alertMemory.set(c.id, { at: Date.now(), alerts: r.value });
            offlineCache.saveAlerts(c.id, r.value);
          } else bad = true;
        });
        setByCity(Object.fromEntries(list.map((c) => [c.id, lastAlerts(c.id)?.alerts])));
        setFailed(bad);
        setLoading(false);
      });
    };
    const stop = startRefresh(run);
    return () => {
      stop();
      ctl.abort();
    };
  }, [list, nonce]);

  const retry = useCallback(() => setNonce((n) => n + 1), []);
  // Read after each answer (byCity changes with it): the oldest time among the cities on screen.
  const times = list.map((c) => lastAlerts(c.id)?.at).filter((t): t is number => t !== undefined);
  const checkedAt = times.length > 0 ? Math.min(...times) : undefined;
  return { byCity, failed, checkedAt, loading, retry };
}

/** The current location hash, updated on navigation. */
export function useHash(): string {
  const [hash, setHash] = useState(window.location.hash || '#/');
  useEffect(() => {
    const onChange = () => setHash(window.location.hash || '#/');
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return hash;
}
