import { describe, expect, it, vi } from 'vitest';

import { CELLS, COLS, fetchTemps, loadTemps, resetTempsCache, TEMPS_MAX_AGE_MS, TEMPS_REFRESH_MS, LAT0, LAT1, LON0, LON1, phaseFor, ROWS, tempAt, tilePhases, tempsUrl, type TempGrid } from './temperature';

const flat = (t: number): TempGrid => ({ temps: new Array<number>(ROWS * COLS).fill(t) });

describe('phaseFor', () => {
  it('is snow at or below 33°F, a mix up to 37°F and rain above', () => {
    expect(phaseFor(20)).toBe('snow');
    expect(phaseFor(33)).toBe('snow');
    expect(phaseFor(34)).toBe('mix');
    expect(phaseFor(37)).toBe('mix');
    expect(phaseFor(38)).toBe('rain');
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

describe('tilePhases', () => {
  it('is rain, mix or snow all over a tile when the temperature is flat', () => {
    expect([...new Set(tilePhases(flat(60), 6, 17, 25))]).toEqual([0]);
    expect([...new Set(tilePhases(flat(35), 6, 17, 25))]).toEqual([1]);
    expect([...new Set(tilePhases(flat(20), 6, 17, 25))]).toEqual([2]);
    expect(tilePhases(flat(20), 6, 17, 25)).toHaveLength(CELLS * CELLS);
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

  it('returns the temperatures', async () => {
    expect(await fetchTemps(ok(body(41)))).toEqual({ temps: new Array<number>(ROWS * COLS).fill(41) });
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
