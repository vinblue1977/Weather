import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';

import type { City } from './cities';
import { cityStore, loadAlerts, loadForecast } from './data';
import { startRefresh } from './refresh';
import { alertsOn, pushFlag } from './runtime';
import type { WeatherAlert } from './weather/alerts';
import type { Forecast } from './weather/types';

/** The saved cities, kept in sync with the store. */
export function useCities() {
  const [state, setState] = useState(cityStore.get());
  useEffect(() => {
    setState(cityStore.get());
    return cityStore.subscribe(() => setState(cityStore.get()));
  }, []);
  return state;
}

// Last good forecasts, in memory only, so switching screens does not flash a spinner.
const memory = new Map<string, Forecast>();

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
  const [data, setData] = useState<Record<string, Forecast | undefined>>(() => Object.fromEntries(list.map((c) => [c.id, memory.get(c.id)])));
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
          if (r.status === 'fulfilled') memory.set(c.id, r.value);
          else if (memory.has(c.id)) old[c.id] = true;
          else bad[c.id] = true;
        });
        setData(Object.fromEntries(list.map((c) => [c.id, memory.get(c.id)])));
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
  return { data, failed, stale, loading, retry };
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

export interface ActiveAlerts {
  /** Alerts per city id; a city is missing until its first answer arrives. */
  byCity: Record<string, WeatherAlert[] | undefined>;
  /** True when the latest check failed for at least one city (older answers, if any, are still shown). */
  failed: boolean;
  loading: boolean;
  retry: () => void;
}

const alertMemory = new Map<string, WeatherAlert[]>();

/** Active NWS alerts for some cities, checked on open, when the app becomes visible, and every 5 minutes while visible. */
export function useActiveAlerts(cities: City[]): ActiveAlerts {
  const key = cities.map((c) => c.id).join('|');
  const list = useMemo(() => cities, [key]);
  const [byCity, setByCity] = useState<Record<string, WeatherAlert[] | undefined>>(() => Object.fromEntries(list.map((c) => [c.id, alertMemory.get(c.id)])));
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
          if (r.status === 'fulfilled') alertMemory.set(c.id, r.value);
          else bad = true;
        });
        setByCity(Object.fromEntries(list.map((c) => [c.id, alertMemory.get(c.id)])));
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
  return { byCity, failed, loading, retry };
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
