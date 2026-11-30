import { isUsLatLon } from './weather/validate';

export interface City {
  id: string;
  name: string;
  /** Two-letter code; empty for "My location". */
  state: string;
  lat: number;
  lon: number;
  /** Severe-weather alerts for this city (used once push alerts exist). */
  alerts: boolean;
}

export type NewCity = Pick<City, 'name' | 'state' | 'lat' | 'lon'> & { alerts?: boolean };

export const MAX_CITIES = 10;
const KEY = 'weather.cities.v1';

interface State {
  cities: City[];
  selectedId: string | null;
}

/** The slice of Storage we use, so tests can fake it. */
export type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Two places about a mile apart count as the same city. */
export function cityId(lat: number, lon: number): string {
  return `${lat.toFixed(2)},${lon.toFixed(2)}`;
}

export function cityLabel(c: Pick<City, 'name' | 'state'>): string {
  return c.state ? `${c.name}, ${c.state}` : c.name;
}

/** Storage can throw (private mode, blocked, quota), so every access is guarded. */
export function browserStorage(): Store | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function clean(v: unknown): City | null {
  if (typeof v !== 'object' || v === null) return null;
  const r = v as Record<string, unknown>;
  if (typeof r.name !== 'string' || !r.name.trim() || r.name.length > 80) return null;
  if (typeof r.lat !== 'number' || typeof r.lon !== 'number' || !isUsLatLon(r.lat, r.lon)) return null;
  const state = typeof r.state === 'string' ? r.state.slice(0, 40) : '';
  return { id: cityId(r.lat, r.lon), name: r.name.trim(), state, lat: r.lat, lon: r.lon, alerts: r.alerts !== false };
}

const EMPTY: State = { cities: [], selectedId: null };

/** Reads the saved state; null when storage cannot be read (so callers keep what they have). */
function load(storage: Store | null): State | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return EMPTY;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return EMPTY;
    const p = parsed as Record<string, unknown>;
    const cities: City[] = [];
    if (Array.isArray(p.cities)) {
      for (const item of p.cities as unknown[]) {
        const c = clean(item);
        if (c && !cities.some((x) => x.id === c.id) && cities.length < MAX_CITIES) cities.push(c);
      }
    }
    const selectedId = typeof p.selectedId === 'string' && cities.some((c) => c.id === p.selectedId) ? p.selectedId : null;
    return { cities, selectedId };
  } catch {
    return null;
  }
}

export type AddResult = 'added' | 'duplicate' | 'full' | 'invalid';

/** The one entry made by "Use my current location". */
export const MY_LOCATION = 'My location';

export function isMyLocation(c: Pick<City, 'name' | 'state'>): boolean {
  return c.name === MY_LOCATION && c.state === '';
}

/** Where the `storage` event comes from (window), so tests can fake it. */
export interface StorageEvents {
  addEventListener(type: 'storage', fn: () => void): void;
}

export function createCityStore(storage: Store | null, events?: StorageEvents) {
  let state = load(storage) ?? EMPTY;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());

  /** Another tab may have written since we last looked, so re-read before every change. */
  function sync() {
    state = load(storage) ?? state;
  }

  function commit(next: State) {
    state = next;
    try {
      storage?.setItem(KEY, JSON.stringify(state));
    } catch {
      // Storage full or blocked: keep working in memory for this session.
    }
    notify();
  }

  events?.addEventListener('storage', () => {
    sync();
    notify();
  });

  return {
    get: (): State => state,
    /** The city shown on Today: the selected one, else the first. */
    selected: (): City | null => state.cities.find((c) => c.id === state.selectedId) ?? state.cities[0] ?? null,
    has: (lat: number, lon: number): boolean => state.cities.some((c) => c.id === cityId(lat, lon)),
    add(input: NewCity): AddResult {
      sync();
      const c = clean({ ...input, alerts: input.alerts ?? true });
      if (!c) return 'invalid';
      if (state.cities.some((x) => x.id === c.id)) return 'duplicate';
      if (state.cities.length >= MAX_CITIES) return 'full';
      commit({ cities: [...state.cities, c], selectedId: state.selectedId ?? c.id });
      return 'added';
    },
    /** Adds "My location", or moves the existing one: there is at most one such entry. */
    setMyLocation(lat: number, lon: number): AddResult {
      sync();
      const existing = state.cities.find(isMyLocation);
      if (!existing) return this.add({ name: MY_LOCATION, state: '', lat, lon });
      const moved = clean({ ...existing, lat, lon });
      if (!moved) return 'invalid';
      if (moved.id !== existing.id && state.cities.some((x) => x.id === moved.id)) return 'duplicate';
      commit({
        cities: state.cities.map((c) => (c.id === existing.id ? moved : c)),
        selectedId: state.selectedId === existing.id ? moved.id : state.selectedId,
      });
      return 'added';
    },
    remove(id: string) {
      sync();
      if (!state.cities.some((c) => c.id === id)) return;
      commit({ cities: state.cities.filter((c) => c.id !== id), selectedId: state.selectedId === id ? null : state.selectedId });
    },
    /** Moves a city one place up (-1) or down (1). */
    move(id: string, delta: -1 | 1) {
      sync();
      const from = state.cities.findIndex((c) => c.id === id);
      const to = from + delta;
      if (from < 0 || to < 0 || to >= state.cities.length) return;
      const cities = [...state.cities];
      const [item] = cities.splice(from, 1);
      if (item) cities.splice(to, 0, item);
      commit({ ...state, cities });
    },
    select(id: string) {
      sync();
      if (state.cities.some((c) => c.id === id)) commit({ ...state, selectedId: id });
    },
    setAlerts(id: string, alerts: boolean) {
      sync();
      commit({ ...state, cities: state.cities.map((c) => (c.id === id ? { ...c, alerts } : c)) });
    },
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

export type CityStore = ReturnType<typeof createCityStore>;
