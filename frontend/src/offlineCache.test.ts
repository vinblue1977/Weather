import { describe, expect, it } from 'vitest';

import { alertsOfflineText, bound, createOfflineCache, formatAt, isFresh, MAX_AGE_MS, OFFLINE_KEY, offlineText, SCHEMA } from './offlineCache';
import { stillActive, type WeatherAlert } from './weather/alerts';
import type { Forecast } from './weather/types';

const NOW = new Date(2026, 10, 30, 16, 0).getTime();
const at = (h: number, m = 0, day = 30) => new Date(2026, 10, day, h, m).getTime();

function forecast(fetchedAt: number, pad = 0): Forecast {
  return {
    fetchedAt,
    current: { time: 't', temp: 50, feels: 48, humidity: 50, code: 1, isDay: true, wind: 3, gust: null, dir: 90 },
    hours: [],
    allHours: Array.from({ length: pad }, (_, i) => ({ time: `${i}`, temp: 1, feels: 1, pop: 0, rain: 0, snow: 0, wind: 1, gust: 1, dir: 1, code: 1, humidity: 1, dew: 1 })),
    days: [],
  };
}
const alert = (id: string, ends: number | null): WeatherAlert => ({ id, event: 'Flood Warning', severity: 'Severe', urgency: 'Expected', headline: 'h', description: 'd', instruction: '', area: 'a', ends });

function memoryStorage(initial?: string) {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(OFFLINE_KEY, initial);
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data };
}

describe('offline cache', () => {
  it('keeps the last good forecast and alerts for a saved city, with their times', () => {
    const c = createOfflineCache(memoryStorage(), () => ['a', 'b'], () => NOW);
    c.saveForecast('a', forecast(at(15, 42)));
    c.saveAlerts('a', [alert('x', null)]);
    expect(c.forecast('a')?.at).toBe(at(15, 42));
    expect(c.forecast('a')?.data.current.temp).toBe(50);
    expect(c.alerts('a')?.at).toBe(NOW);
    expect(c.alerts('a')?.data).toHaveLength(1);
    expect(c.forecast('b')).toBeUndefined();
  });

  it('survives a restart (a new cache over the same storage)', () => {
    const st = memoryStorage();
    createOfflineCache(st, () => ['a'], () => NOW).saveForecast('a', forecast(at(15, 0)));
    expect(createOfflineCache(st, () => ['a'], () => NOW).forecast('a')?.at).toBe(at(15, 0));
  });

  it('forgets cities that are no longer saved, and never stores one that was not saved', () => {
    let saved = ['a', 'b'];
    const c = createOfflineCache(memoryStorage(), () => saved, () => NOW);
    c.saveForecast('a', forecast(NOW));
    c.saveForecast('b', forecast(NOW));
    saved = ['b'];
    c.prune();
    expect(c.forecast('a')).toBeUndefined();
    expect(c.forecast('b')).toBeDefined();
    c.saveForecast('zzz', forecast(NOW));
    expect(c.forecast('zzz')).toBeUndefined();
  });

  it('does not return data older than a day, and drops it on the next write', () => {
    const st = memoryStorage();
    let now = NOW;
    const c = createOfflineCache(st, () => ['a'], () => now);
    c.saveForecast('a', forecast(NOW));
    now = NOW + MAX_AGE_MS - 1;
    expect(c.forecast('a')).toBeDefined();
    now = NOW + MAX_AGE_MS + 1;
    expect(c.forecast('a')).toBeUndefined();
    c.saveAlerts('a', []);
    expect(JSON.parse(st.data.get(OFFLINE_KEY) ?? '{}').forecasts).toEqual({});
  });

  it('isFresh rejects a time in the future (clock set back) and non-numbers', () => {
    expect(isFresh(NOW + 3_600_000, NOW)).toBe(false);
    expect(isFresh(NOW - 1000, NOW)).toBe(true);
    expect(isFresh(Number.NaN, NOW)).toBe(false);
  });

  it('ignores damaged or foreign storage contents', () => {
    const bad = JSON.stringify({ v: SCHEMA, forecasts: { a: { at: NOW, data: { fetchedAt: 'x' } } }, alerts: { a: { at: NOW, data: [{ id: 1 }] } } });
    for (const raw of ['{not json', '[]', '"x"', '{"v":1,"forecasts":{"a":{"at":1,"data":{}}}}', bad]) {
      const c = createOfflineCache(memoryStorage(raw), () => ['a'], () => NOW);
      expect(c.forecast('a')).toBeUndefined();
      expect(c.alerts('a')).toBeUndefined();
    }
  });

  it('discards data saved by another schema version, and forecasts missing fields the screens read', () => {
    const st = memoryStorage();
    createOfflineCache(st, () => ['a'], () => NOW).saveForecast('a', forecast(NOW));
    const saved = JSON.parse(st.data.get(OFFLINE_KEY) ?? '{}');
    expect(saved.v).toBe(SCHEMA);
    expect(createOfflineCache(memoryStorage(JSON.stringify({ ...saved, v: SCHEMA + 1 })), () => ['a'], () => NOW).forecast('a')).toBeUndefined();
    saved.forecasts.a.data.days = [{ date: 'x' }];
    expect(createOfflineCache(memoryStorage(JSON.stringify(saved)), () => ['a'], () => NOW).forecast('a')).toBeUndefined();
  });

  it('works with no storage and with storage that throws', () => {
    const none = createOfflineCache(null, () => ['a'], () => NOW);
    none.saveForecast('a', forecast(NOW));
    expect(none.forecast('a')).toBeUndefined();
    const boom = (m: string) => () => {
      throw new Error(m);
    };
    const broken = createOfflineCache({ getItem: boom('blocked'), setItem: boom('full') }, () => ['a'], () => NOW);
    expect(() => broken.saveForecast('a', forecast(NOW))).not.toThrow();
    expect(broken.forecast('a')).toBeUndefined();
  });

  it('caps the stored size, dropping the oldest forecast first and keeping alerts', () => {
    const snap = {
      forecasts: { old: { at: 1, data: forecast(1, 200) }, mid: { at: 2, data: forecast(2, 200) }, new: { at: 3, data: forecast(3, 200) } },
      alerts: { old: { at: 1, data: [alert('x', null)] } },
    };
    const cap = JSON.stringify({ forecasts: { mid: snap.forecasts.mid, new: snap.forecasts.new }, alerts: snap.alerts }).length;
    const out = bound(snap, ['old', 'mid', 'new'], cap);
    expect(Object.keys(out.forecasts)).toEqual(['mid', 'new']);
    expect(Object.keys(out.alerts)).toEqual(['old']);
    expect(JSON.stringify(out).length).toBeLessThanOrEqual(cap);
    expect(Object.keys(bound(snap, ['old', 'mid', 'new'], 10).forecasts)).toEqual([]);
  });
});

describe('stale alerts', () => {
  it('a cached alert past its end time does not show as active', () => {
    const cached = [alert('over', NOW - 1000), alert('live', NOW + 3_600_000), alert('open-ended', null)];
    expect(stillActive(cached, NOW).map((a) => a.id)).toEqual(['live', 'open-ended']);
  });
});

describe('offline wording', () => {
  it('shows the time of the data and always says alerts could not be checked', () => {
    expect(offlineText(false, at(15, 42), NOW, 'en-US')).toBe('Offline. Showing data from 3:42 PM. Alerts could not be checked.');
    expect(offlineText(true, at(15, 42), NOW, 'en-US')).toBe("Can't reach the weather service. Showing data from 3:42 PM. Alerts could not be checked.");
  });
  it('names the day when the data is from another day', () => {
    expect(formatAt(at(23, 5, 29), NOW, 'en-US')).toBe('Sun 11:05 PM');
  });
  it('never says there are no alerts', () => {
    for (const text of [offlineText(false, NOW, NOW), alertsOfflineText(false, undefined, NOW), alertsOfflineText(false, NOW, NOW), alertsOfflineText(true, NOW, NOW)]) {
      expect(text).not.toMatch(/no (active )?alerts/i);
      expect(text).toMatch(/could not be checked/);
    }
    expect(alertsOfflineText(false, at(15, 42), NOW, 'en-US')).toBe('Offline. Alerts could not be checked. Last checked 3:42 PM.');
    expect(alertsOfflineText(false, undefined, NOW, 'en-US')).toBe('Offline. Alerts could not be checked.');
  });
});
