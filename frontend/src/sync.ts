import type { Api, RemoteCity } from './api';
import type { City, CityStore } from './cities';

/** The server rounds coordinates to 4 decimals and identifies a city by them, so that is how the two lists are matched. */
function pointOf(c: Pick<City, 'lat' | 'lon'>): string {
  return `${c.lat.toFixed(4)},${c.lon.toFixed(4)}`;
}

export interface Plan {
  remove: RemoteCity[];
  patch: { id: string; alerts: boolean }[];
  add: City[];
}

/** What to change on the server so it matches the phone. The phone is the source of truth. */
export function planSync(local: City[], remote: RemoteCity[]): Plan {
  const mine = new Map(local.map((c) => [pointOf(c), c]));
  const theirs = new Map(remote.map((c) => [pointOf(c), c]));
  return {
    remove: remote.filter((r) => !mine.has(pointOf(r))),
    patch: local.flatMap((c) => {
      const r = theirs.get(pointOf(c));
      return r && r.alerts !== c.alerts ? [{ id: r.id, alerts: c.alerts }] : [];
    }),
    add: local.filter((c) => !theirs.has(pointOf(c))),
  };
}

/** Removals first, so the server's 10-city limit is never hit by a swap. A name change alone is not synced: alerts only need the point. */
export async function syncCities(api: Pick<Api, 'listCities' | 'addCity' | 'removeCity' | 'setCityAlerts'>, local: City[]): Promise<void> {
  const plan = planSync(local, await api.listCities());
  // One failed call must not skip the rest: keep going, then report the first failure so the caller can try again.
  let failure: unknown;
  const attempt = async (job: () => Promise<unknown>) => {
    try {
      await job();
    } catch (e) {
      failure ??= e;
    }
  };
  for (const r of plan.remove) await attempt(() => api.removeCity(r.id));
  for (const p of plan.patch) await attempt(() => api.setCityAlerts(p.id, p.alerts));
  for (const c of plan.add) await attempt(() => api.addCity({ name: c.name, state: c.state, lat: c.lat, lon: c.lon, alerts: c.alerts }));
  if (failure !== undefined) throw failure;
}

/**
 * Keeps the server's cities equal to the saved ones for as long as alerts are on. Changes are batched for a second, and
 * runs never overlap: a change made during a run schedules one more run afterwards. Returns a function that stops it.
 */
export function startCitySync(
  store: Pick<CityStore, 'get' | 'subscribe'>,
  active: () => boolean,
  run: (cities: City[]) => Promise<void>,
  delayMs = 1000,
): { now: () => void; stop: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let again = false;

  const go = async () => {
    timer = undefined;
    if (!active()) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      await run(store.get().cities);
    } catch {
      // Offline or the service is down: the next change, or the next launch, tries again.
    } finally {
      running = false;
      if (again) {
        again = false;
        schedule();
      }
    }
  };
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void go(), delayMs);
  };
  const off = store.subscribe(schedule);
  return {
    now: () => void go(),
    stop() {
      off();
      clearTimeout(timer);
    },
  };
}
