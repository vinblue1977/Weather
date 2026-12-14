import { describe, expect, it, vi } from 'vitest';

import { CELLS, COLS, fetchTemps, loadTemps, resetTempsCache, TEMPS_MAX_AGE_MS, TEMPS_REFRESH_MS, LAT0, LAT1, LON0, LON1, phaseWeights, ROWS, tempAt, tileWarmth, tempsUrl, wetBulbF, encodeWarmth, decodeWarmth, type TempGrid } from './temperature';

const flat = (t: number): TempGrid => ({ temps: new Array<number>(ROWS * COLS).fill(t) });

describe('phaseWeights', () => {
  it('is all snow well below freezing, all rain well above, and a mix in a narrow band between', () => {
    expect(phaseWeights(20)).toEqual({ snow: 1, mix: 0, rain: 0 });
    expect(phaseWeights(33)).toEqual({ snow: 1, mix: 0, rain: 0 });
    expect(phaseWeights(37)).toEqual({ snow: 0, mix: 0, rain: 1 });
    expect(phaseWeights(60)).toEqual({ snow: 0, mix: 0, rain: 1 });
    const mid = phaseWeights(35);
    expect(mid.mix).toBeGreaterThan(0.9);
  });

  it('fades smoothly, always adding up to 1', () => {
    let last = 1;
    for (let f = 30; f <= 40; f += 0.25) {
      const w = phaseWeights(f);
      expect(w.snow + w.mix + w.rain).toBeCloseTo(1);
      expect(w.snow).toBeLessThanOrEqual(last + 1e-9);
      last = w.snow;
    }
  });
});

describe('wetBulbF', () => {
  it('is below the air temperature, by a lot in dry air and hardly at all in saturated air', () => {
    expect(wetBulbF(36, 85)).toBeLessThan(36);
    expect(wetBulbF(36, 85)).toBeGreaterThan(32);
    expect(wetBulbF(36, 30)).toBeLessThan(wetBulbF(36, 85) - 3);
    expect(wetBulbF(36, 99)).toBeCloseTo(36, 0);
  });

  it('stays finite and below the air temperature in extreme cold', () => {
    expect(Number.isFinite(wetBulbF(-30, 60))).toBe(true);
    expect(wetBulbF(-30, 60)).toBeLessThanOrEqual(-30);
  });

  it('matches known values', () => {
    expect(wetBulbF(68, 50)).toBeCloseTo(56.7, 0); // 20°C, 50% RH: 13.7°C
  });
});

describe('warmth bytes', () => {
  it('round-trip to half a degree and clamp at the ends', () => {
    expect(decodeWarmth(encodeWarmth(35.2))).toBeCloseTo(35, 0);
    expect(encodeWarmth(-100)).toBe(0);
    expect(encodeWarmth(200)).toBe(255);
  });
});

describe('tempAt', () => {
  it('returns the grid value at a point and blends between points', () => {
    const g = flat(50);
    g.temps[0] = 10; // south-west corner
    expect(tempAt(g, LAT0, LON0)).toBe(10);
    expect(tempAt(g, LAT1, LON1)).toBe(50);
    const mid = tempAt(g, LAT0, LON0 + (LON1 - LON0) / (COLS - 1) / 2);
    expect(mid).toBeCloseTo(30);
  });

  it('uses the nearest edge outside the grid', () => {
    const g = flat(50);
    g.temps[0] = 10;
    expect(tempAt(g, 10, -150)).toBe(10);
  });
});

describe('tileWarmth', () => {
  it('holds the same wet-bulb all over a tile when the temperature is flat', () => {
    const w = tileWarmth(flat(35), 6, 17, 25);
    expect(w).toHaveLength(CELLS * CELLS);
    expect([...new Set(w)]).toEqual([encodeWarmth(35)]);
    expect([...new Set(tileWarmth(flat(60), 6, 17, 25))]).toEqual([encodeWarmth(60)]);
  });
});

describe('fetchTemps', () => {
  const body = (t: unknown) => Array.from({ length: ROWS * COLS }, () => ({ current: { temperature_2m: t } }));
  const ok = (json: unknown, status = 200) => vi.fn().mockResolvedValue({ ok: status === 200, json: () => Promise.resolve(json) });

  it('asks Open-Meteo for every grid point in °F in one request', () => {
    const url = new URL(tempsUrl());
    expect(url.origin).toBe('https://api.open-meteo.com');
    expect(url.searchParams.get('latitude')?.split(',')).toHaveLength(ROWS * COLS);
    expect(url.searchParams.get('temperature_unit')).toBe('fahrenheit');
  });

  it('returns the temperatures when there is no humidity, and the wet-bulb when there is', async () => {
    expect(await fetchTemps(ok(body(41)))).toEqual({ temps: new Array<number>(ROWS * COLS).fill(41) });
    const humid = Array.from({ length: ROWS * COLS }, () => ({ current: { temperature_2m: 36, relative_humidity_2m: 80 } }));
    const g = await fetchTemps(ok(humid));
    expect(g?.temps[0]).toBeCloseTo(wetBulbF(36, 80));
    expect(g?.temps[0]).toBeLessThan(36);
    // One point without humidity: every point uses the air temperature, never a mix of the two.
    const partial = humid.map((p, i) => (i === 3 ? { current: { temperature_2m: 36 } } : p));
    expect((await fetchTemps(ok(partial)))?.temps.every((v) => v === 36)).toBe(true);
    expect(new URL(tempsUrl()).searchParams.get('current')).toContain('relative_humidity_2m');
  });

  it('returns null for a failed, short or malformed reply, or a network error', async () => {
    expect(await fetchTemps(ok(body(41), 500))).toBeNull();
    expect(await fetchTemps(ok(body(41).slice(1)))).toBeNull();
    expect(await fetchTemps(ok(body('hot')))).toBeNull();
    expect(await fetchTemps(ok({ error: true }))).toBeNull();
    expect(await fetchTemps(vi.fn().mockRejectedValue(new Error('offline')))).toBeNull();
  });
});

describe('loadTemps', () => {
  const reply = (t: number) => vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(Array.from({ length: ROWS * COLS }, () => ({ current: { temperature_2m: t } }))) });
  const down = () => vi.fn().mockRejectedValue(new Error('offline'));

  it('reuses a fresh grid, refetches a stale one, and keeps an old one only for two hours when refreshes fail', async () => {
    resetTempsCache();
    const f = reply(20);
    expect((await loadTemps(f, 0))?.temps[0]).toBe(20);
    await loadTemps(f, TEMPS_REFRESH_MS - 1);
    expect(f).toHaveBeenCalledTimes(1);

    expect((await loadTemps(reply(40), TEMPS_REFRESH_MS))?.temps[0]).toBe(40);
    expect((await loadTemps(down(), TEMPS_REFRESH_MS * 2))?.temps[0]).toBe(40);
    expect(await loadTemps(down(), TEMPS_REFRESH_MS + TEMPS_MAX_AGE_MS)).toBeNull();
  });

  it('is null when nothing was ever fetched', async () => {
    resetTempsCache();
    expect(await loadTemps(down(), 0)).toBeNull();
  });
});
