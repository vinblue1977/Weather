import { TILE, unproject } from './geo';

/**
 * Rain or snow for the radar colours. NOAA's tiles say how intense the precipitation is, not what it is, so the type is
 * guessed from the air temperature: a coarse grid of current temperatures over the contiguous US (one Open-Meteo request)
 * is interpolated to every part of a tile. Near the ground, freezing or below means snow, just above means a wintry mix.
 */
export type Phase = 'rain' | 'mix' | 'snow';

export const SNOW_MAX_F = 33;
export const MIX_MAX_F = 37;

export function phaseFor(tempF: number): Phase {
  if (tempF <= SNOW_MAX_F) return 'snow';
  if (tempF <= MIX_MAX_F) return 'mix';
  return 'rain';
}

const FORECAST = 'https://api.open-meteo.com/v1/forecast';
export const LAT0 = 24;
export const LAT1 = 50;
export const LON0 = -125;
export const LON1 = -67;
export const ROWS = 8;
export const COLS = 12;
/** Re-fetch this often: temperatures change slowly. */
export const TEMPS_REFRESH_MS = 30 * 60_000;

/** Current temperature in °F at ROWS x COLS points, row 0 at LAT0 (south), column 0 at LON0 (west). */
export interface TempGrid {
  temps: number[];
}

function lat(row: number): number {
  return LAT0 + ((LAT1 - LAT0) * row) / (ROWS - 1);
}
function lon(col: number): number {
  return LON0 + ((LON1 - LON0) * col) / (COLS - 1);
}

export function tempsUrl(): string {
  const lats: string[] = [];
  const lons: string[] = [];
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      lats.push(lat(r).toFixed(2));
      lons.push(lon(c).toFixed(2));
    }
  const q = new URLSearchParams({ latitude: lats.join(','), longitude: lons.join(','), current: 'temperature_2m', temperature_unit: 'fahrenheit' });
  return `${FORECAST}?${q.toString()}`;
}

/** The grid, or null when the request fails or the reply is not what we expect (the map then shows every echo as rain). */
export async function fetchTemps(fetcher: typeof fetch): Promise<TempGrid | null> {
  try {
    const res = await fetcher(tempsUrl(), { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    if (!Array.isArray(body) || body.length !== ROWS * COLS) return null;
    const temps: number[] = [];
    for (const item of body) {
      const t = (item as { current?: { temperature_2m?: unknown } } | null)?.current?.temperature_2m;
      if (typeof t !== 'number' || !Number.isFinite(t)) return null;
      temps.push(t);
    }
    return { temps };
  } catch {
    return null;
  }
}

let cache: { at: number; grid: TempGrid } | null = null;
/** Temperatures older than this are not trusted: better to draw rain than snow from a stale front. */
export const TEMPS_MAX_AGE_MS = 2 * 60 * 60_000;

/** For tests. */
export function resetTempsCache(): void {
  cache = null;
}

/**
 * The grid, shared by every mount of the map so opening the Map tab or retrying does not cost 96 Open-Meteo calls each
 * time: a copy younger than TEMPS_REFRESH_MS is reused, and when a refresh fails the old copy serves for up to
 * TEMPS_MAX_AGE_MS before the map falls back to rain (null).
 */
export async function loadTemps(fetcher: typeof fetch, now: number = Date.now()): Promise<TempGrid | null> {
  if (cache && now - cache.at < TEMPS_REFRESH_MS) return cache.grid;
  const grid = await fetchTemps(fetcher);
  if (grid) {
    cache = { at: now, grid };
    return grid;
  }
  return cache && now - cache.at < TEMPS_MAX_AGE_MS ? cache.grid : null;
}

/** Bilinear temperature at a point; points outside the grid take the nearest edge. */
export function tempAt(g: TempGrid, la: number, lo: number): number {
  const fr = Math.min(ROWS - 1, Math.max(0, ((la - LAT0) / (LAT1 - LAT0)) * (ROWS - 1)));
  const fc = Math.min(COLS - 1, Math.max(0, ((lo - LON0) / (LON1 - LON0)) * (COLS - 1)));
  const r0 = Math.min(ROWS - 2, Math.floor(fr));
  const c0 = Math.min(COLS - 2, Math.floor(fc));
  const dr = fr - r0;
  const dc = fc - c0;
  const v = (r: number, c: number) => g.temps[r * COLS + c] ?? 0;
  return v(r0, c0) * (1 - dr) * (1 - dc) + v(r0, c0 + 1) * (1 - dr) * dc + v(r0 + 1, c0) * dr * (1 - dc) + v(r0 + 1, c0 + 1) * dr * dc;
}

/** Cells per side of a tile's phase map: each cell is 1/CELLS of the tile. */
export const CELLS = 16;

/** Phase per cell (row-major, CELLS x CELLS) of one XYZ tile: 0 rain, 1 mix, 2 snow. */
export function tilePhases(g: TempGrid, z: number, x: number, y: number): Uint8Array {
  const out = new Uint8Array(CELLS * CELLS);
  for (let cy = 0; cy < CELLS; cy++)
    for (let cx = 0; cx < CELLS; cx++) {
      const p = unproject(x * TILE + ((cx + 0.5) * TILE) / CELLS, y * TILE + ((cy + 0.5) * TILE) / CELLS, z);
      const phase = phaseFor(tempAt(g, p.lat, p.lon));
      out[cy * CELLS + cx] = phase === 'rain' ? 0 : phase === 'mix' ? 1 : 2;
    }
  return out;
}
