import { TILE, unproject } from './geo';

/**
 * Rain or snow for the radar colours. NOAA's tiles say how intense the precipitation is, not what it is, so the type is
 * guessed from the air near the ground: a coarse grid over the contiguous US (one Open-Meteo request) is interpolated to
 * every part of a tile. The number that decides is the wet-bulb temperature (what the air cools to as falling precipitation
 * evaporates into it), the usual snow-or-rain test near freezing: with 33-36°F air, snow often still reaches the ground
 * when the air is dry enough for the wet-bulb to be at or below freezing. Without humidity it falls back to the air temperature.
 * The three types fade into each other across a degree or two instead of switching at a line.
 */
export const SNOW_MAX_F = 34;
export const MIX_MAX_F = 36;
/** Each type fades over this many °F around its limit. */
const FADE_F = 1;

/** Share of each type at a wet-bulb temperature; the three add up to 1. */
export interface PhaseWeights {
  snow: number;
  mix: number;
  rain: number;
}

const smooth = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

export function phaseWeights(wetF: number): PhaseWeights {
  const snow = 1 - smooth((wetF - (SNOW_MAX_F - FADE_F)) / (2 * FADE_F));
  const rain = smooth((wetF - (MIX_MAX_F - FADE_F)) / (2 * FADE_F));
  return { snow, rain, mix: Math.max(0, 1 - snow - rain) };
}

/** Wet-bulb °F from air temperature °F and relative humidity % (Stull's 2011 fit, good from 5 to 99% and -20 to 50°C). */
export function wetBulbF(tempF: number, rh: number): number {
  const t = Math.min(50, Math.max(-20, ((tempF - 32) * 5) / 9));
  const h = Math.min(99, Math.max(5, rh));
  const w = t * Math.atan(0.151977 * Math.sqrt(h + 8.313659)) + Math.atan(t + h) - Math.atan(h - 1.676331) + 0.00391838 * h ** 1.5 * Math.atan(0.023101 * h) - 4.686035;
  // Wet-bulb is never above the air temperature (the fit is only meant for -20 to 50°C, so colder or hotter air is clamped before it).
  return Math.min(tempF, (w * 9) / 5 + 32);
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

/** Wet-bulb temperature in °F (air temperature when humidity is missing) at ROWS x COLS points, row 0 at LAT0 (south), column 0 at LON0 (west). */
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
  const q = new URLSearchParams({ latitude: lats.join(','), longitude: lons.join(','), current: 'temperature_2m,relative_humidity_2m', temperature_unit: 'fahrenheit' });
  return `${FORECAST}?${q.toString()}`;
}

/** The grid, or null when the request fails or the reply is not what we expect (the map then shows every echo as rain). */
export async function fetchTemps(fetcher: typeof fetch): Promise<TempGrid | null> {
  try {
    const res = await fetcher(tempsUrl(), { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const body: unknown = await res.json();
    if (!Array.isArray(body) || body.length !== ROWS * COLS) return null;
    const air: number[] = [];
    const wet: number[] = [];
    for (const item of body) {
      const cur = (item as { current?: { temperature_2m?: unknown; relative_humidity_2m?: unknown } } | null)?.current;
      const t = cur?.temperature_2m;
      if (typeof t !== 'number' || !Number.isFinite(t)) return null;
      air.push(t);
      const rh = cur?.relative_humidity_2m;
      wet.push(typeof rh === 'number' && Number.isFinite(rh) ? wetBulbF(t, rh) : NaN);
    }
    // Wet-bulb everywhere or air temperature everywhere: a grid that mixed the two would invent a rain/snow boundary between them.
    const temps = wet.every(Number.isFinite) ? wet : air;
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

/** Cells per side of a tile's warmth map: each cell is 1/CELLS of the tile. */
export const CELLS = 64;

/** Wet-bulb °F kept in a byte: half-degree steps from -40°F (colder is clamped; above 87°F every type is rain anyway). */
export const encodeWarmth = (f: number): number => Math.min(255, Math.max(0, Math.round((f + 40) * 2)));
export const decodeWarmth = (b: number): number => b / 2 - 40;

/** Encoded wet-bulb per cell (row-major, CELLS x CELLS) of one XYZ tile. */
export function tileWarmth(g: TempGrid, z: number, x: number, y: number): Uint8Array {
  const out = new Uint8Array(CELLS * CELLS);
  for (let cy = 0; cy < CELLS; cy++)
    for (let cx = 0; cx < CELLS; cx++) {
      const p = unproject(x * TILE + ((cx + 0.5) * TILE) / CELLS, y * TILE + ((cy + 0.5) * TILE) / CELLS, z);
      out[cy * CELLS + cx] = encodeWarmth(tempAt(g, p.lat, p.lon));
    }
  return out;
}
