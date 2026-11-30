import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';

import type { City } from './cities';
import { cityStore, loadForecast } from './data';
import { startRefresh } from './refresh';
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
