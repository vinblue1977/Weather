import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchWind, loadWind, resetWindCache, WIND_COLS, WIND_MAX_AGE_MS, WIND_REFRESH_MS, WIND_ROWS, windArrows, windUrl } from './wind';

const POINTS = WIND_ROWS * WIND_COLS;

function reply(speed: number, from: number): typeof fetch {
  const body = Array.from({ length: POINTS }, () => ({ current: { wind_speed_10m: speed, wind_direction_10m: from } }));
  return vi.fn(() => Promise.resolve(new Response(JSON.stringify(body))));
}
const down: typeof fetch = () => Promise.reject(new Error('offline'));
const view = { lat: 39.5, lon: -98.35, zoom: 6 };
const size = { w: 360, h: 420 };

beforeEach(resetWindCache);

async function arrows(from: number, at = view) {
  const grid = await fetchWind(reply(10, from), 0);
  if (!grid) throw new Error('no grid');
  return windArrows(grid, at, size);
}

describe('wind', () => {
  it('asks for fewer than 200 points in mph', () => {
    const q = new URL(windUrl()).searchParams;
    expect(POINTS).toBeLessThan(200);
    expect(q.get('latitude')?.split(',')).toHaveLength(POINTS);
    expect(q.get('wind_speed_unit')).toBe('mph');
  });

  it.each([
    [270, 0], // from the west: blows right
    [0, 90], // from the north: blows down
    [90, 180], // from the east: blows left
    [180, -90], // from the south: blows up
  ])('points an arrow where wind from %i degrees blows to', async (from, angle) => {
    const [arrow] = await arrows(from);
    expect(Math.abs(arrow?.angle ?? NaN)).toBeCloseTo(Math.abs(angle), 5);
    if (Math.abs(angle) !== 180) expect(arrow?.angle).toBeCloseTo(angle, 5);
    expect(arrow?.mph).toBeCloseTo(10, 5);
  });

  it('keeps the speed where neighbouring directions oppose', async () => {
    const body = Array.from({ length: POINTS }, (_, i) => ({ current: { wind_speed_10m: 25, wind_direction_10m: i % 2 ? 90 : 270 } }));
    const grid = await fetchWind(() => Promise.resolve(new Response(JSON.stringify(body))), 0);
    if (!grid) throw new Error('no grid');
    for (const a of windArrows(grid, view, size)) expect(a.mph).toBeCloseTo(25, 5);
  });

  it('shares one request between callers that overlap', async () => {
    const ok = reply(10, 270);
    await Promise.all([loadWind(ok, 0), loadWind(ok, 0)]);
    expect(ok).toHaveBeenCalledTimes(1);
  });

  it('draws nothing outside the grid', async () => {
    expect(await arrows(270, { lat: 64, lon: -150, zoom: 6 })).toEqual([]);
  });

  it('rejects a reply with a missing value', async () => {
    const body = Array.from({ length: POINTS }, () => ({ current: { wind_speed_10m: 5 } }));
    expect(await fetchWind(() => Promise.resolve(new Response(JSON.stringify(body))), 0)).toBeNull();
  });

  it('reuses a fresh grid, keeps an old one through a failed refresh, then drops it', async () => {
    const ok = reply(10, 270);
    await loadWind(ok, 0);
    await loadWind(ok, WIND_REFRESH_MS - 1);
    expect(ok).toHaveBeenCalledTimes(1);
    expect((await loadWind(down, WIND_REFRESH_MS))?.at).toBe(0);
    expect(await loadWind(down, WIND_MAX_AGE_MS)).toBeNull();
  });
});
