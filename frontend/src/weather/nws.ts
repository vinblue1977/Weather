import { codePrecip } from './codes';
import { fetchForecast } from './forecast';
import { getJson, isRecord } from './http';
import { hourWet } from './summary';
import { WeatherError, type Current, type Day, type Fetcher, type Forecast, type Hour } from './types';
import { isUsLatLon } from './validate';

/**
 * Backup forecast from the National Weather Service, used when Open-Meteo is down. NWS gives hourly periods
 * for about 6 days and no rain/snow amounts, gusts or sun times, so those fields stay null.
 */
const POINTS = 'https://api.weather.gov/points';
const GEO = 'application/geo+json';
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

export function buildPointsUrl(lat: number, lon: number): string {
  if (!isUsLatLon(lat, lon)) throw new WeatherError('invalid-input');
  return `${POINTS}/${lat.toFixed(4)},${lon.toFixed(4)}`;
}

/** A forecast link from a points response; it must stay on api.weather.gov over https. */
export function linkFromPoints(json: unknown, key: 'forecastHourly' | 'forecast' | 'forecastGridData'): string {
  const p = isRecord(json) && isRecord(json.properties) ? json.properties[key] : undefined;
  if (typeof p !== 'string') throw new WeatherError('bad-response');
  let url: URL;
  try {
    url = new URL(p);
  } catch {
    throw new WeatherError('bad-response');
  }
  if (url.protocol !== 'https:' || url.hostname !== 'api.weather.gov') throw new WeatherError('bad-response');
  return url.toString();
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** NWS wraps most numbers as `{ unitCode, value }`. */
function qv(v: unknown): { value: number; unit: string } | null {
  if (!isRecord(v)) return null;
  const value = num(v.value);
  return value === null ? null : { value, unit: typeof v.unitCode === 'string' ? v.unitCode : '' };
}

function toF(v: number, unit: string): number {
  return unit.endsWith('degC') || unit === 'C' ? (v * 9) / 5 + 32 : v;
}

/** "5 mph" or "5 to 10 mph" -> the higher figure, in mph. */
function windMph(v: unknown): number | null {
  if (typeof v !== 'string') return null;
  const nums = [...v.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  if (nums.length === 0) return null;
  const top = Math.max(...nums);
  return /km\/h/i.test(v) ? top * 0.621371 : top;
}

function gustMph(v: unknown): number | null {
  const q = qv(v);
  if (q) return /km_h|km\/h/i.test(q.unit) ? q.value * 0.621371 : q.value;
  return windMph(v);
}

function dirDeg(v: unknown): number | null {
  if (typeof v !== 'string') return null;
  const i = COMPASS.indexOf(v.trim().toUpperCase());
  return i < 0 ? null : i * 22.5;
}

function skyCode(t: string): number {
  if (/mostly sunny|mostly clear/.test(t)) return 1;
  if (/partly (sunny|cloudy)/.test(t)) return 2;
  if (/sunny|clear/.test(t)) return 0;
  if (/cloudy|overcast/.test(t)) return 3;
  return -1;
}

/** Maps NWS's `shortForecast` text to the WMO codes the app already knows. -1 when it does not recognise the text. */
export function codeFromText(text: string, pop: number | null): number {
  const t = text.toLowerCase();
  // A "slight chance" of rain in the words should not label the hour as rainy: use the sky it mentions instead.
  const wet = pop === null || pop >= 30;
  const precipWords = /thunder|rain|shower|drizzle|snow|flurr|sleet|ice pellets|blizzard/.test(t);
  if (wet) {
    if (t.includes('thunder')) return 95;
    if (/freezing (rain|drizzle)|sleet|ice pellets/.test(t)) return 66;
    if (/snow|flurr|blizzard/.test(t)) return /heavy|blizzard/.test(t) ? 75 : /light|flurr/.test(t) ? 71 : 73;
    if (t.includes('drizzle')) return 53;
    if (/rain|showers/.test(t)) {
      const shower = t.includes('showers');
      if (/heavy/.test(t)) return shower ? 82 : 65;
      if (/light/.test(t)) return shower ? 80 : 61;
      return shower ? 81 : 63;
    }
  }
  if (/fog|mist|haze|smoke/.test(t)) return 45;
  const sky = skyCode(t);
  if (sky >= 0) return sky;
  return precipWords ? 3 : -1;
}

interface Period {
  time: string;
  /** ms since epoch when this period ends. */
  endMs: number;
  /** Seconds ahead of UTC, from the start time. */
  utcOffset: number | undefined;
  temp: number;
  pop: number | null;
  humidity: number | null;
  dew: number | null;
  wind: number | null;
  gust: number | null;
  dir: number | null;
  code: number;
  isDay: boolean;
}

/** "2026-11-29T21:00:00-05:00" -> -18000; undefined when there is no offset. */
function offsetSeconds(time: string): number | undefined {
  const m = /([+-])(\d{2}):(\d{2})$/.exec(time);
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 3600 + Number(m[3]) * 60) : undefined;
}

function parsePeriod(raw: unknown): Period | null {
  if (!isRecord(raw) || typeof raw.startTime !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:/.test(raw.startTime)) return null;
  const t = num(raw.temperature);
  if (t === null) return null;
  const pop = qv(raw.probabilityOfPrecipitation)?.value ?? null;
  const dew = qv(raw.dewpoint);
  const startMs = Date.parse(raw.startTime);
  const endMs = typeof raw.endTime === 'string' ? Date.parse(raw.endTime) : startMs + 3_600_000;
  return {
    endMs: Number.isNaN(endMs) ? startMs + 3_600_000 : endMs,
    // The offset is the place's own, so the first 13 characters are already local time.
    time: `${raw.startTime.slice(0, 13)}:00`,
    utcOffset: offsetSeconds(raw.startTime),
    temp: raw.temperatureUnit === 'C' ? toF(t, 'C') : t,
    pop,
    humidity: qv(raw.relativeHumidity)?.value ?? null,
    dew: dew ? toF(dew.value, dew.unit) : null,
    wind: windMph(raw.windSpeed),
    gust: gustMph(raw.windGust),
    dir: dirDeg(raw.windDirection),
    code: codeFromText(typeof raw.shortForecast === 'string' ? raw.shortForecast : '', pop),
    isDay: raw.isDaytime !== false,
  };
}

function max(xs: (number | null)[]): number | null {
  const v = xs.filter((x): x is number => x !== null);
  return v.length ? Math.max(...v) : null;
}

/**
 * Wet or stormy weather decides the day's icon when it shows up in at least two hours or the chance reaches 50%,
 * so one marginal hour does not turn a sunny day rainy. Otherwise the most common daytime sky.
 */
function dayCode(hours: Hour[], pop: number | null): number {
  const known = hours.filter((h) => h.code >= 0);
  const stormy = known.filter((h) => h.code >= 95);
  const wet = known.filter((h) => h.code >= 51);
  const firm = (xs: Hour[]) => xs.length >= 2 || (xs.length === 1 && (pop ?? 0) >= 50);
  if (firm(stormy)) return (stormy[0] as Hour).code;
  if (firm(wet)) return (wet[0] as Hour).code;
  const dry = known.filter((h) => h.code < 51);
  const day = dry.filter((h) => h.time.slice(11, 13) >= '08' && h.time.slice(11, 13) <= '19');
  const pool = day.length ? day : dry.length ? dry : known;
  const counts = new Map<number, number>();
  pool.forEach((h) => counts.set(h.code, (counts.get(h.code) ?? 0) + 1));
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1;
}

/** The temperature of the daytime period that starts on `date`, in °F; null when the daily forecast is missing or has none. */
function dailyHigh(daily: unknown, date: string | undefined): number | null {
  const periods = isRecord(daily) && isRecord(daily.properties) ? daily.properties.periods : undefined;
  if (!Array.isArray(periods) || !date) return null;
  for (const r of periods) {
    if (!isRecord(r) || r.isDaytime !== true || typeof r.startTime !== 'string' || r.startTime.slice(0, 10) !== date) continue;
    const t = num(r.temperature);
    if (t !== null) return r.temperatureUnit === 'C' ? toF(t, 'C') : t;
  }
  return null;
}

/** Turns an NWS hourly response into our shape; throws WeatherError('bad-response') when it does not fit. */
export function parseNwsForecast(json: unknown, now: number, daily?: unknown): Forecast {
  const periods = isRecord(json) && isRecord(json.properties) ? json.properties.periods : undefined;
  if (!Array.isArray(periods)) throw new WeatherError('bad-response');
  // A cached response can start in the past: drop hours that have ended. A repeated local hour (the autumn clock change) keeps the first.
  const seen = new Set<string>();
  const parsed = periods
    .map(parsePeriod)
    .filter((p): p is Period => p !== null && p.endMs > now)
    .filter((p) => (seen.has(p.time) ? false : (seen.add(p.time), true)));
  if (parsed.length < 6) throw new WeatherError('bad-response');

  const all: Hour[] = parsed.map((p) => ({
    time: p.time,
    temp: p.temp,
    feels: p.temp, // NWS hourly has no feels-like
    pop: p.pop,
    rain: null,
    snow: null,
    wind: p.wind,
    gust: p.gust,
    dir: p.dir,
    code: p.code,
    humidity: p.humidity,
    dew: p.dew,
    isDay: p.isDay,
  }));
  const first = parsed[0] as Period;
  const current: Current = {
    time: first.time,
    temp: first.temp,
    feels: first.temp,
    humidity: first.humidity,
    code: first.code,
    isDay: first.isDay,
    wind: first.wind,
    gust: first.gust,
    dir: first.dir,
    dew: first.dew,
  };

  // Group hours by local date. Drop a last day that is mostly missing, since its high and low would be wrong.
  const byDate = new Map<string, Hour[]>();
  all.forEach((h) => {
    const d = h.time.slice(0, 10);
    byDate.set(d, [...(byDate.get(d) ?? []), h]);
  });
  const dates = [...byDate.keys()];
  const last = dates[dates.length - 1];
  if (dates.length > 1 && last && (byDate.get(last)?.length ?? 0) < 12) dates.pop();
  const days: Day[] = dates.map((date) => {
    const hs = byDate.get(date) as Hour[];
    return {
      date,
      code: dayCode(hs, max(hs.map((h) => h.pop))),
      hi: Math.max(...hs.map((h) => h.temp)),
      lo: Math.min(...hs.map((h) => h.temp)),
      pop: max(hs.map((h) => h.pop)),
      rain: null,
      snow: null,
      sunrise: null,
      sunset: null,
      windMax: max(hs.map((h) => h.wind)),
      gustMax: max(hs.map((h) => h.gust)),
    };
  });

  // Day one only holds the hours still to come, so its high and low would miss the morning. NWS's own
  // daytime period for today carries the day's high; use it when it is still listed.
  const todays = dailyHigh(daily, dates[0]);
  const d0 = days[0];
  if (d0 && todays !== null) d0.hi = Math.max(d0.hi, todays);

  return { fetchedAt: now, utcOffset: first.utcOffset, current, hours: all.slice(0, 48), allHours: all.filter((h) => dates.includes(h.time.slice(0, 10))), days, source: 'nws' };
}

interface NwsParts {
  forecast: Forecast;
  /** The raw grid data link, which holds snow amounts; null when NWS did not give one. */
  gridUrl: string | null;
}

async function fetchNwsParts(
  fetcher: Fetcher,
  lat: number,
  lon: number,
  signal?: AbortSignal,
  now: () => number = Date.now,
): Promise<NwsParts> {
  const points = await getJson(fetcher, buildPointsUrl(lat, lon), signal, GEO);
  const hourlyUrl = linkFromPoints(points, 'forecastHourly');
  // The 12-hour forecast only refines today's high, and the grid link is only for snow amounts: both are optional.
  const optional = (key: 'forecast' | 'forecastGridData') => {
    try {
      return linkFromPoints(points, key);
    } catch {
      return null;
    }
  };
  const dailyUrl = optional('forecast');
  const [hourly, daily] = await Promise.all([
    getJson(fetcher, hourlyUrl, signal, GEO),
    dailyUrl ? getJson(fetcher, dailyUrl, signal, GEO).catch(() => undefined) : Promise.resolve(undefined),
  ]);
  return { forecast: parseNwsForecast(hourly, now(), daily), gridUrl: optional('forecastGridData') };
}

export async function fetchNwsForecast(
  fetcher: Fetcher,
  lat: number,
  lon: number,
  signal?: AbortSignal,
  now: () => number = Date.now,
): Promise<Forecast> {
  return (await fetchNwsParts(fetcher, lat, lon, signal, now)).forecast;
}

/** The NWS top-up (hours, then snow amounts) may delay the forecast by at most this long in all; after that the Open-Meteo forecast shows as it is. */
const TOP_UP_MS = 2000;
/** NWS hours need at least this chance before they can turn a dry Open-Meteo hour wet. */
const MERGE_MIN_POP = 30;

/**
 * Open-Meteo and NWS often disagree about light snow: Open-Meteo can show a few percent where NWS calls "chance snow".
 * Where NWS has a wet hour (its text names rain or snow and its chance is 30% or more) and Open-Meteo has none, take
 * NWS's weather code and the higher chance, so the Today chips, cards and day rows say what NWS says. Open-Meteo's own
 * wet hours stay. Amounts stay as Open-Meteo has them: NWS gives none, and the wet hour is told by its code.
 */
export function mergeNwsPrecip(base: Forecast, nws: Forecast): Forecast {
  const wet = new Map<string, Hour>();
  for (const h of nws.allHours) if (codePrecip(h.code) !== null && (h.pop ?? 0) >= MERGE_MIN_POP) wet.set(h.time, h);
  if (wet.size === 0) return base;
  const changed = new Set<string>();
  const fix = (h: Hour): Hour => {
    const w = wet.get(h.time);
    if (!w || hourWet(h) !== null) return h;
    changed.add(h.time.slice(0, 10));
    return { ...h, code: w.code, pop: Math.max(h.pop ?? 0, w.pop ?? 0) };
  };
  const allHours = base.allHours.map(fix);
  const hours = base.hours.map(fix);
  // A day that gained wet hours gets a wet icon the same way NWS days do: two wet hours, or one with a 50% chance.
  const days = base.days.map((d) => {
    if (!changed.has(d.date) || d.code >= 51) return d;
    const hs = allHours.filter((h) => h.time.slice(0, 10) === d.date);
    const pop = Math.max(d.pop ?? 0, ...hs.map((h) => h.pop ?? 0));
    const code = dayCode(hs, pop);
    return code >= 51 ? { ...d, code, pop } : d;
  });
  return { ...base, hours, allHours, days };
}

/** Resolves to the value, or null if it fails or takes longer than `ms`. */
function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), Math.max(0, ms));
  });
  return Promise.race([promise.catch(() => null), late]).finally(() => clearTimeout(timer));
}

const MM_PER_INCH = 25.4;

/** "2026-12-14T18:00:00+00:00/PT6H" -> start and end in ms since epoch. NWS writes days and hours only; anything else is dropped (null). */
function parseInterval(v: unknown): { start: number; end: number } | null {
  if (typeof v !== 'string') return null;
  const [from, length] = v.split('/');
  const start = Date.parse(from ?? '');
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?)?$/.exec(length ?? '');
  if (!m || Number.isNaN(start)) return null;
  const hours = Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0);
  return hours > 0 ? { start, end: start + hours * 3_600_000 } : null;
}

export interface SnowBlock {
  start: number;
  end: number;
  inches: number;
}

/** Snow in inches by time block from an NWS grid response; blocks with none are left out, and so is anything not in mm. */
export function parseSnowGrid(json: unknown): SnowBlock[] {
  const snow = isRecord(json) && isRecord(json.properties) ? json.properties.snowfallAmount : undefined;
  if (!isRecord(snow) || snow.uom !== 'wmoUnit:mm' || !Array.isArray(snow.values)) return [];
  const out: SnowBlock[] = [];
  for (const v of snow.values) {
    if (!isRecord(v) || typeof v.value !== 'number' || !(v.value > 0)) continue;
    const span = parseInterval(v.validTime);
    if (span) out.push({ ...span, inches: Math.round((v.value / MM_PER_INCH) * 1000) / 1000 });
  }
  return out;
}

/** A snowy hour with no amount of its own: one NWS called snow, which Open-Meteo has no snow for. */
const needsSnowAmount = (h: Hour): boolean => hourWet(h) === 'snow' && (h.snow ?? 0) < 0.01;

/**
 * Gives snowy hours that have no amount a share of NWS's snow for the block they fall in (NWS gives a total for
 * six hours, not hourly figures), and adds it to the day's snow. A block the forecast only partly covers counts
 * for the hours it has, and amounts hours already have come off the block's snow first. Blocks with no snowy hour
 * in them are left alone.
 */
export function applySnowAmounts(f: Forecast, blocks: SnowBlock[]): Forecast {
  const offset = f.utcOffset;
  if (offset === undefined || blocks.length === 0) return f;
  const startMs = (h: Hour) => Date.parse(`${h.time}:00Z`) - offset * 1000;
  // `hours` can run past the dates in `allHours`, so look at both.
  const pool = new Map<string, Hour>();
  for (const h of [...f.allHours, ...f.hours]) pool.set(h.time, h);
  const share = new Map<string, number>();
  for (const b of blocks) {
    const inside = [...pool.values()].filter((h) => startMs(h) >= b.start && startMs(h) < b.end);
    const open = inside.filter(needsSnowAmount);
    if (open.length === 0) continue;
    const length = (b.end - b.start) / 3_600_000;
    const have = inside.filter((h) => !needsSnowAmount(h)).reduce((a, h) => a + (h.snow ?? 0), 0);
    const left = Math.max(0, b.inches * (inside.length / length) - have);
    for (const h of open) share.set(h.time, Math.round((left / open.length) * 10000) / 10000);
  }
  if (share.size === 0) return f;
  const fix = (h: Hour): Hour => {
    const v = share.get(h.time);
    return v === undefined ? h : { ...h, snow: v };
  };
  const days = f.days.map((d) => {
    let added = 0;
    for (const [time, v] of share) if (time.slice(0, 10) === d.date) added += v;
    return added > 0 ? { ...d, snow: Math.round(((d.snow ?? 0) + added) * 10000) / 10000 } : d;
  });
  return { ...f, hours: f.hours.map(fix), allHours: f.allHours.map(fix), days };
}

/**
 * Adds NWS's snow amounts when the forecast has snowy hours without one. The 230 KB grid is only fetched then, and a
 * failure or running out of time (`ms`) leaves the forecast as it is. A cancel while waiting is still a cancel.
 */
async function withSnowAmounts(fetcher: Fetcher, f: Forecast, gridUrl: string | null, ms: number, signal?: AbortSignal): Promise<Forecast> {
  if (!gridUrl || !f.allHours.some(needsSnowAmount) || ms <= 0) return f;
  const json = await within(getJson(fetcher, gridUrl, signal, GEO), ms);
  if (signal?.aborted) throw new WeatherError('aborted');
  return json === null ? f : applySnowAmounts(f, parseSnowGrid(json));
}

/**
 * Open-Meteo first, topped up with NWS's precipitation call and snow amounts (best effort, US only); if Open-Meteo fails for any reason
 * except a cancel or bad input, NWS alone. Throws Open-Meteo's error when both fail.
 */
export async function fetchForecastWithBackup(
  fetcher: Fetcher,
  lat: number,
  lon: number,
  signal?: AbortSignal,
  now: () => number = Date.now,
): Promise<Forecast> {
  const nws = fetchNwsParts(fetcher, lat, lon, signal, now);
  nws.catch(() => undefined); // handled below; this keeps a failure from being reported as unhandled while Open-Meteo loads
  try {
    const base = await fetchForecast(fetcher, lat, lon, signal, now);
    // One allowance for the whole top-up: the NWS hours, then the snow amounts.
    const deadline = Date.now() + TOP_UP_MS;
    const extra = await within(nws, TOP_UP_MS);
    if (!extra) return base;
    return await withSnowAmounts(fetcher, mergeNwsPrecip(base, extra.forecast), extra.gridUrl, deadline - Date.now(), signal);
  } catch (e) {
    if (!(e instanceof WeatherError) || e.code === 'aborted' || e.code === 'invalid-input') throw e;
    try {
      const parts = await nws;
      return await withSnowAmounts(fetcher, parts.forecast, parts.gridUrl, TOP_UP_MS, signal);
    } catch (e2) {
      if (e2 instanceof WeatherError && e2.code === 'aborted') throw e2;
      throw e;
    }
  }
}
