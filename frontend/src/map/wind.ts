/**
 * Wind arrows for the Map: a coarse grid of current wind over the contiguous US (one Open-Meteo request), interpolated
 * to evenly spaced points on screen. Wind is kept as east and north components so that directions average correctly.
 */
import { project, unproject, type Size, type View } from './geo';
import { LAT0, LAT1, LON0, LON1 } from './temperature';

export const WIND_ROWS = 10;
export const WIND_COLS = 18;
/** Re-fetch after this long; the hook asks more often and the cache answers until then. */
export const WIND_REFRESH_MS = 30 * 60_000;
/** Wind older than this is not shown. */
export const WIND_MAX_AGE_MS = 2 * 60 * 60_000;
/** Screen distance between arrows, px. */
export const ARROW_SPACING = 52;

export interface WindGrid {
  /** When it was fetched (ms). */
  at: number;
  /** mph toward the east and toward the north, row 0 at LAT0, column 0 at LON0. */
  u: number[];
  v: number[];
  /** mph, kept apart so that opposing neighbours do not average to calm. */
  speed: number[];
}

export interface Arrow {
  /** Stays the same while the map is dragged. */
  key: string;
  x: number;
  y: number;
  mph: number;
  /** Clockwise degrees from pointing right: where the wind blows to. */
  angle: number;
}

export function windUrl(): string {
  const lats: string[] = [];
  const lons: string[] = [];
  for (let r = 0; r < WIND_ROWS; r++)
    for (let c = 0; c < WIND_COLS; c++) {
      lats.push((LAT0 + ((LAT1 - LAT0) * r) / (WIND_ROWS - 1)).toFixed(2));
      lons.push((LON0 + ((LON1 - LON0) * c) / (WIND_COLS - 1)).toFixed(2));
    }
  const q = new URLSearchParams({ latitude: lats.join(','), longitude: lons.join(','), current: 'wind_speed_10m,wind_direction_10m', wind_speed_unit: 'mph' });
  return `https://api.open-meteo.com/v1/forecast?${q.toString()}`;
}

/** The grid, or null when the request fails or the reply is not what we expect. */
export async function fetchWind(fetcher: typeof fetch, now: number): Promise<WindGrid | null> {
  try {
    const res = await fetcher(windUrl(), { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    if (!Array.isArray(body) || body.length !== WIND_ROWS * WIND_COLS) return null;
    const u: number[] = [];
    const v: number[] = [];
    const speeds: number[] = [];
    for (const item of body) {
      const cur = (item as { current?: { wind_speed_10m?: unknown; wind_direction_10m?: unknown } } | null)?.current;
      const speed = cur?.wind_speed_10m;
      const from = cur?.wind_direction_10m;
      if (typeof speed !== 'number' || typeof from !== 'number' || !Number.isFinite(speed) || !Number.isFinite(from)) return null;
      // Meteorological direction is where the wind comes from, clockwise from north.
      const rad = (from * Math.PI) / 180;
      u.push(-speed * Math.sin(rad));
      v.push(-speed * Math.cos(rad));
      speeds.push(speed);
    }
    return { at: now, u, v, speed: speeds };
  } catch {
    return null;
  }
}

let cache: WindGrid | null = null;
let pending: Promise<WindGrid | null> | null = null;

/** For tests. */
export function resetWindCache(): void {
  cache = null;
  pending = null;
}

/** The shared grid: reused while fresh, and an older copy serves a failed refresh until WIND_MAX_AGE_MS. */
export async function loadWind(fetcher: typeof fetch, now: number = Date.now()): Promise<WindGrid | null> {
  if (cache && now - cache.at < WIND_REFRESH_MS) return cache;
  // Callers that arrive while a request is out share it: each one costs 180 calls of the free limit.
  pending ??= fetchWind(fetcher, now).finally(() => {
    pending = null;
  });
  const grid = await pending;
  if (grid) cache = grid;
  return cache && now - cache.at < WIND_MAX_AGE_MS ? cache : null;
}

/** Bilinear wind at a point, or null outside the grid (no guessing where there is no data). */
export function windAt(g: WindGrid, lat: number, lon: number): { u: number; v: number; speed: number } | null {
  if (lat < LAT0 || lat > LAT1 || lon < LON0 || lon > LON1) return null;
  const fr = ((lat - LAT0) / (LAT1 - LAT0)) * (WIND_ROWS - 1);
  const fc = ((lon - LON0) / (LON1 - LON0)) * (WIND_COLS - 1);
  const r0 = Math.min(WIND_ROWS - 2, Math.floor(fr));
  const c0 = Math.min(WIND_COLS - 2, Math.floor(fc));
  const dr = fr - r0;
  const dc = fc - c0;
  const mix = (a: number[]) => {
    const at = (r: number, c: number) => a[r * WIND_COLS + c] ?? 0;
    return at(r0, c0) * (1 - dr) * (1 - dc) + at(r0, c0 + 1) * (1 - dr) * dc + at(r0 + 1, c0) * dr * (1 - dc) + at(r0 + 1, c0 + 1) * dr * dc;
  };
  return { u: mix(g.u), v: mix(g.v), speed: mix(g.speed) };
}

/** Arrows for a map box. They are anchored to the world, not the box, so they move with the map when it is dragged. */
export function windArrows(g: WindGrid, view: View, size: Size): Arrow[] {
  const c = project(view.lat, view.lon, view.zoom);
  const left = c.x - size.w / 2;
  const top = c.y - size.h / 2;
  const out: Arrow[] = [];
  const first = (edge: number) => Math.floor(edge / ARROW_SPACING) * ARROW_SPACING + ARROW_SPACING / 2;
  for (let wy = first(top); wy < top + size.h; wy += ARROW_SPACING)
    for (let wx = first(left); wx < left + size.w; wx += ARROW_SPACING) {
      const p = unproject(wx, wy, view.zoom);
      const w = windAt(g, p.lat, p.lon);
      if (!w) continue;
      // Screen y grows downwards, hence the minus on the north component.
      out.push({ key: `${wx},${wy}`, x: wx - left, y: wy - top, mph: w.speed, angle: (Math.atan2(-w.v, w.u) * 180) / Math.PI });
    }
  return out;
}
