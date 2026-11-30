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

function load(storage: Store | null): State {
  const empty: State = { cities: [], selectedId: null };
  if (!storage) return empty;
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return empty;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return empty;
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
    return empty;
  }
}

export type AddResult = 'added' | 'duplicate' | 'full' | 'invalid';

export function createCityStore(storage: Store | null) {
  let state = load(storage);
  const listeners = new Set<() => void>();

  function commit(next: State) {
    state = next;
    try {
      storage?.setItem(KEY, JSON.stringify(state));
    } catch {
      // Storage full or blocked: keep working in memory for this session.
    }
    listeners.forEach((l) => l());
  }

  return {
    get: (): State => state,
    /** The city shown on Today: the selected one, else the first. */
    selected: (): City | null => state.cities.find((c) => c.id === state.selectedId) ?? state.cities[0] ?? null,
    has: (lat: number, lon: number): boolean => state.cities.some((c) => c.id === cityId(lat, lon)),
    add(input: NewCity): AddResult {
      const c = clean({ ...input, alerts: input.alerts ?? true });
      if (!c) return 'invalid';
      if (state.cities.some((x) => x.id === c.id)) return 'duplicate';
      if (state.cities.length >= MAX_CITIES) return 'full';
      commit({ cities: [...state.cities, c], selectedId: state.selectedId ?? c.id });
      return 'added';
    },
    remove(id: string) {
      if (!state.cities.some((c) => c.id === id)) return;
      commit({ cities: state.cities.filter((c) => c.id !== id), selectedId: state.selectedId === id ? null : state.selectedId });
    },
    /** Moves a city one place up (-1) or down (1). */
    move(id: string, delta: -1 | 1) {
      const from = state.cities.findIndex((c) => c.id === id);
      const to = from + delta;
      if (from < 0 || to < 0 || to >= state.cities.length) return;
      const cities = [...state.cities];
      const [item] = cities.splice(from, 1);
      if (item) cities.splice(to, 0, item);
      commit({ ...state, cities });
    },
    select(id: string) {
      if (state.cities.some((c) => c.id === id)) commit({ ...state, selectedId: id });
    },
    setAlerts(id: string, alerts: boolean) {
      commit({ ...state, cities: state.cities.map((c) => (c.id === id ? { ...c, alerts } : c)) });
    },
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

export type CityStore = ReturnType<typeof createCityStore>;
