import { describe, expect, it, vi } from 'vitest';

import { cityId, cityLabel, createCityStore, MAX_CITIES, type Store } from './cities';

function memoryStorage(initial?: string): Store & { data: Map<string, string> } {
  const data = new Map<string, string>(initial ? [['weather.cities.v1', initial]] : []);
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

const raleigh = { name: 'Raleigh', state: 'NC', lat: 35.7721, lon: -78.6386 };
const denver = { name: 'Denver', state: 'CO', lat: 39.7392, lon: -104.9903 };

describe('city store', () => {
  it('adds a city with alerts on and selects the first one', () => {
    const s = createCityStore(memoryStorage());
    expect(s.add(raleigh)).toBe('added');
    expect(s.get().cities[0]).toMatchObject({ name: 'Raleigh', alerts: true, id: cityId(35.7721, -78.6386) });
    expect(s.selected()?.name).toBe('Raleigh');
    s.add(denver);
    expect(s.selected()?.name).toBe('Raleigh');
    s.select(cityId(denver.lat, denver.lon));
    expect(s.selected()?.name).toBe('Denver');
  });

  it('refuses duplicates, including nearly identical coordinates', () => {
    const s = createCityStore(null);
    expect(s.add(raleigh)).toBe('added');
    expect(s.add(raleigh)).toBe('duplicate');
    expect(s.add({ ...raleigh, lat: 35.7749, lon: -78.6401 })).toBe('duplicate');
    expect(s.get().cities).toHaveLength(1);
  });

  it('caps the list at ten', () => {
    const s = createCityStore(null);
    for (let i = 0; i < MAX_CITIES; i++) expect(s.add({ name: `C${i}`, state: 'TX', lat: 30 + i, lon: -97 })).toBe('added');
    expect(s.add(raleigh)).toBe('full');
    expect(s.get().cities).toHaveLength(MAX_CITIES);
  });

  it('rejects invalid cities', () => {
    const s = createCityStore(null);
    expect(s.add({ name: '', state: 'NC', lat: 35, lon: -78 })).toBe('invalid');
    expect(s.add({ name: 'London', state: '', lat: 51.5, lon: -0.1 })).toBe('invalid');
    expect(s.add({ name: 'X', state: '', lat: Number.NaN, lon: -78 })).toBe('invalid');
  });

  it('reorders within bounds', () => {
    const s = createCityStore(null);
    s.add(raleigh);
    s.add(denver);
    const [a, b] = s.get().cities.map((c) => c.id);
    s.move(a as string, -1);
    expect(s.get().cities.map((c) => c.id)).toEqual([a, b]);
    s.move(a as string, 1);
    expect(s.get().cities.map((c) => c.id)).toEqual([b, a]);
    s.move(a as string, 1);
    expect(s.get().cities.map((c) => c.id)).toEqual([b, a]);
    s.move('missing', 1);
    expect(s.get().cities).toHaveLength(2);
  });

  it('removes a city and falls back to the first when the selected one goes', () => {
    const s = createCityStore(null);
    s.add(raleigh);
    s.add(denver);
    s.select(cityId(denver.lat, denver.lon));
    s.remove(cityId(denver.lat, denver.lon));
    expect(s.selected()?.name).toBe('Raleigh');
    s.remove(cityId(raleigh.lat, raleigh.lon));
    expect(s.selected()).toBeNull();
  });

  it('toggles per-city alerts', () => {
    const s = createCityStore(null);
    s.add(raleigh);
    s.setAlerts(cityId(raleigh.lat, raleigh.lon), false);
    expect(s.get().cities[0]?.alerts).toBe(false);
  });

  it('notifies subscribers until they unsubscribe', () => {
    const s = createCityStore(null);
    const fn = vi.fn();
    const off = s.subscribe(fn);
    s.add(raleigh);
    off();
    s.add(denver);
    expect(fn).toHaveBeenCalledOnce();
  });
});

describe('persistence', () => {
  it('saves and reloads', () => {
    const storage = memoryStorage();
    const a = createCityStore(storage);
    a.add(raleigh);
    a.add(denver);
    a.select(cityId(denver.lat, denver.lon));
    const b = createCityStore(storage);
    expect(b.get().cities.map((c) => c.name)).toEqual(['Raleigh', 'Denver']);
    expect(b.selected()?.name).toBe('Denver');
  });

  it('ignores corrupt or hostile stored data', () => {
    expect(createCityStore(memoryStorage('{not json')).get().cities).toEqual([]);
    expect(createCityStore(memoryStorage('null')).get().cities).toEqual([]);
    const hostile = JSON.stringify({
      cities: [raleigh, raleigh, { name: 'London', lat: 51, lon: 0 }, { name: 5, lat: 35, lon: -78 }, 'x', ...Array.from({ length: 20 }, (_, i) => ({ name: `C${i}`, lat: 30 + i / 10, lon: -97 }))],
      selectedId: 'nope',
    });
    const s = createCityStore(memoryStorage(hostile));
    expect(s.get().cities).toHaveLength(MAX_CITIES);
    expect(s.get().cities.filter((c) => c.name === 'Raleigh')).toHaveLength(1);
    expect(s.get().selectedId).toBeNull();
    expect(s.selected()?.name).toBe('Raleigh');
  });

  it('keeps working when storage is unavailable or throws', () => {
    const throwing: Store = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    const s = createCityStore(throwing);
    expect(s.get().cities).toEqual([]);
    expect(s.add(raleigh)).toBe('added');
    expect(s.get().cities).toHaveLength(1);
    const none = createCityStore(null);
    expect(none.add(raleigh)).toBe('added');
  });
});

describe('cityLabel', () => {
  it('omits an empty state', () => {
    expect(cityLabel({ name: 'Raleigh', state: 'NC' })).toBe('Raleigh, NC');
    expect(cityLabel({ name: 'My location', state: '' })).toBe('My location');
  });
});
