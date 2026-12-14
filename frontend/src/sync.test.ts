import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RemoteCity } from './api';
import type { City } from './cities';
import { createCityStore } from './cities';
import { planSync, startCitySync, syncCities } from './sync';

const city = (name: string, lat: number, lon: number, alerts = true): City => ({ id: `${lat},${lon}`, name, state: 'NC', lat, lon, alerts });
const remote = (id: string, name: string, lat: number, lon: number, alerts = true): RemoteCity => ({ id, name, state: 'NC', lat, lon, alerts });

describe('planSync', () => {
  it('adds what the server lacks, removes what the phone dropped and patches changed alert flags', () => {
    const local = [city('Raleigh', 35.7721, -78.6386), city('Denver', 39.7392, -104.9903, false), city('Miami', 25.7617, -80.1918)];
    const server = [remote('a', 'Raleigh', 35.7721, -78.6386), remote('b', 'Denver', 39.7392, -104.9903, true), remote('c', 'Austin', 30.2672, -97.7431)];
    const plan = planSync(local, server);
    expect(plan.add.map((c) => c.name)).toEqual(['Miami']);
    expect(plan.remove.map((c) => c.id)).toEqual(['c']);
    expect(plan.patch).toEqual([{ id: 'b', alerts: false }]);
  });

  it('matches on the 4-decimal point the server stores, so extra precision on the phone is not a change', () => {
    const plan = planSync([city('Raleigh', 35.77211234, -78.63861234)], [remote('a', 'Raleigh', 35.7721, -78.6386)]);
    expect(plan).toEqual({ add: [], remove: [], patch: [] });
  });

  it('does nothing when both sides already agree', () => {
    expect(planSync([], [])).toEqual({ add: [], remove: [], patch: [] });
  });
});

describe('syncCities', () => {
  it('removes before adding, so swapping cities at the 10-city limit works', async () => {
    const calls: string[] = [];
    const api = {
      listCities: vi.fn().mockResolvedValue([remote('c', 'Austin', 30.2672, -97.7431)]),
      removeCity: vi.fn(async (id: string) => void calls.push(`remove ${id}`)),
      setCityAlerts: vi.fn(),
      addCity: vi.fn(async (c: { name: string }) => void calls.push(`add ${c.name}`)),
    };
    await syncCities(api as never, [city('Miami', 25.7617, -80.1918)]);
    expect(calls).toEqual(['remove c', 'add Miami']);
    expect(api.addCity).toHaveBeenCalledWith({ name: 'Miami', state: 'NC', lat: 25.7617, lon: -80.1918, alerts: true });
  });
});

describe('syncCities failures', () => {
  it('keeps going after one failed call, then reports it', async () => {
    const api = {
      listCities: vi.fn().mockResolvedValue([]),
      removeCity: vi.fn(),
      setCityAlerts: vi.fn(),
      addCity: vi.fn().mockRejectedValueOnce(new Error('429')).mockResolvedValue(undefined),
    };
    await expect(syncCities(api as never, [city('A', 35.1, -78.1), city('B', 35.2, -78.2), city('C', 35.3, -78.3)])).rejects.toThrow('429');
    expect(api.addCity).toHaveBeenCalledTimes(3);
  });
});

describe('startCitySync', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function fakeStore() {
    let fn: (() => void) | null = null;
    return {
      get: () => ({ cities: [city('Raleigh', 35.7721, -78.6386)], selectedId: null }),
      subscribe: (l: () => void) => {
        fn = l;
        return () => void (fn = null);
      },
      change: () => fn?.(),
    };
  }

  it('batches rapid changes into one run after the delay', async () => {
    const store = fakeStore();
    const run = vi.fn().mockResolvedValue(undefined);
    startCitySync(store, () => true, run, 1000);
    store.change();
    store.change();
    await vi.advanceTimersByTimeAsync(999);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]?.[0]).toHaveLength(1);
  });

  it('sends nothing while alerts are off', async () => {
    const store = fakeStore();
    const run = vi.fn();
    const s = startCitySync(store, () => false, run, 10);
    store.change();
    s.now();
    await vi.advanceTimersByTimeAsync(100);
    expect(run).not.toHaveBeenCalled();
  });

  it('never overlaps runs: a change during a run causes one more run after it', async () => {
    const store = fakeStore();
    let release: () => void = () => undefined;
    const run = vi.fn(() => new Promise<void>((r) => (release = r)));
    const s = startCitySync(store, () => true, run, 10);
    s.now();
    expect(run).toHaveBeenCalledTimes(1);
    store.change();
    await vi.advanceTimersByTimeAsync(50);
    expect(run).toHaveBeenCalledTimes(1); // still the first run
    release();
    await vi.advanceTimersByTimeAsync(50);
    expect(run).toHaveBeenCalledTimes(2);
    release();
  });

  it('survives a failed run and tries again on the next change', async () => {
    const store = fakeStore();
    const run = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(undefined);
    const s = startCitySync(store, () => true, run, 10);
    s.now();
    await vi.advanceTimersByTimeAsync(5);
    store.change();
    await vi.advanceTimersByTimeAsync(20);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('stops listening when stopped', async () => {
    const store = fakeStore();
    const run = vi.fn().mockResolvedValue(undefined);
    startCitySync(store, () => true, run, 10).stop();
    store.change();
    await vi.advanceTimersByTimeAsync(50);
    expect(run).not.toHaveBeenCalled();
  });
});

describe('city alert flags changed while alerts are off', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('stay off the server until alerts are enabled, then all reach it', async () => {
    const store = createCityStore(null);
    store.add({ name: 'Raleigh', state: 'NC', lat: 35.7721, lon: -78.6386 });
    store.add({ name: 'Denver', state: 'CO', lat: 39.7392, lon: -104.9903 });
    const [raleigh, denver] = store.get().cities;
    const api = {
      listCities: vi.fn().mockResolvedValue([remote('a', 'Raleigh', 35.7721, -78.6386, true)]),
      removeCity: vi.fn(),
      setCityAlerts: vi.fn(),
      addCity: vi.fn(),
    };
    let on = false;
    const sync = startCitySync(store, () => on, (cities) => syncCities(api as never, cities));

    // Alerts are off: switching cities does nothing on the server.
    store.setAlerts(raleigh?.id ?? '', false);
    store.setAlerts(denver?.id ?? '', false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(api.listCities).not.toHaveBeenCalled();

    // Enabling alerts (runtime calls sync.now()) sends what was saved meanwhile.
    on = true;
    sync.now();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.setCityAlerts).toHaveBeenCalledWith('a', false);
    expect(api.addCity).toHaveBeenCalledWith({ name: 'Denver', state: 'CO', lat: 39.7392, lon: -104.9903, alerts: false });
    sync.stop();
  });
});
