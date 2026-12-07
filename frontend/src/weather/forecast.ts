import { getJson, isRecord } from './http';
import { WeatherError, type Current, type Day, type Fetcher, type Forecast, type Hour } from './types';
import { isUsLatLon } from './validate';

const BASE = 'https://api.open-meteo.com/v1/forecast';
const HOURLY = [
  'temperature_2m', 'apparent_temperature', 'precipitation_probability', 'rain', 'snowfall', 'wind_speed_10m',
  'wind_gusts_10m', 'wind_direction_10m', 'weather_code', 'relative_humidity_2m', 'dew_point_2m', 'showers',
];
const CURRENT = [
  'temperature_2m', 'apparent_temperature', 'relative_humidity_2m', 'is_day', 'weather_code', 'wind_speed_10m',
  'wind_gusts_10m', 'wind_direction_10m',
];
const DAILY = [
  'weather_code', 'temperature_2m_max', 'temperature_2m_min', 'precipitation_probability_max', 'rain_sum',
  'snowfall_sum', 'showers_sum', 'sunrise', 'sunset', 'wind_speed_10m_max', 'wind_gusts_10m_max',
];

export function buildForecastUrl(lat: number, lon: number): string {
  if (!isUsLatLon(lat, lon)) throw new WeatherError('invalid-input');
  const q = new URLSearchParams({
    latitude: lat.toFixed(4),
    longitude: lon.toFixed(4),
    current: CURRENT.join(','),
    hourly: HOURLY.join(','),
    daily: DAILY.join(','),
    temperature_unit: 'fahrenheit',
    wind_speed_unit: 'mph',
    precipitation_unit: 'inch',
    timezone: 'auto',
    forecast_days: '10',
  });
  return `${BASE}?${q.toString()}`;
}

type Column = (number | string | null)[];

function column(block: Record<string, unknown>, key: string): Column {
  const v = block[key];
  if (!Array.isArray(v)) throw new WeatherError('bad-response');
  return v as Column;
}

function numAt(col: Column, i: number, fallback?: number): number {
  const v = col[i];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (fallback !== undefined) return fallback;
  throw new WeatherError('bad-response');
}

function optAt(col: Column, i: number): number | null {
  const v = col[i];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Rain and convective showers both fall as rain; unknown only when both are unknown. */
function addOpt(a: number | null, b: number | null): number | null {
  return a === null && b === null ? null : (a ?? 0) + (b ?? 0);
}

function strAt(col: Column, i: number): string {
  const v = col[i];
  if (typeof v === 'string' && v.length > 0) return v;
  throw new WeatherError('bad-response');
}

function optStr(col: Column, i: number): string | null {
  const v = col[i];
  return typeof v === 'string' && v.length > 0 ? v : null;
}

function scalar(block: Record<string, unknown>, key: string, fallback?: number): number {
  const v = block[key];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (fallback !== undefined) return fallback;
  throw new WeatherError('bad-response');
}

function optScalar(block: Record<string, unknown>, key: string): number | null {
  const v = block[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Turns an Open-Meteo response into our shape; throws WeatherError('bad-response') when it does not fit. */
export function parseForecast(json: unknown, now: number): Forecast {
  if (!isRecord(json) || !isRecord(json.current) || !isRecord(json.hourly) || !isRecord(json.daily)) {
    throw new WeatherError('bad-response');
  }
  const c = json.current;
  const current: Current = {
    time: typeof c.time === 'string' ? c.time : '',
    temp: scalar(c, 'temperature_2m'),
    feels: scalar(c, 'apparent_temperature'),
    humidity: optScalar(c, 'relative_humidity_2m'),
    code: scalar(c, 'weather_code'),
    isDay: scalar(c, 'is_day', 1) === 1,
    wind: optScalar(c, 'wind_speed_10m'),
    gust: optScalar(c, 'wind_gusts_10m'),
    dir: optScalar(c, 'wind_direction_10m'),
  };
  if (!current.time) throw new WeatherError('bad-response');

  const h = json.hourly;
  const time = column(h, 'time');
  const cols = {
    temp: column(h, 'temperature_2m'),
    feels: column(h, 'apparent_temperature'),
    pop: column(h, 'precipitation_probability'),
    rain: column(h, 'rain'),
    snow: column(h, 'snowfall'),
    wind: column(h, 'wind_speed_10m'),
    gust: column(h, 'wind_gusts_10m'),
    dir: column(h, 'wind_direction_10m'),
    code: column(h, 'weather_code'),
    humidity: column(h, 'relative_humidity_2m'),
    dew: column(h, 'dew_point_2m'),
    showers: Array.isArray(h.showers) ? (h.showers as Column) : [],
  };
  const all: Hour[] = time.map((_, i) => {
    const temp = numAt(cols.temp, i);
    return {
      time: strAt(time, i),
      temp,
      feels: numAt(cols.feels, i, temp),
      pop: optAt(cols.pop, i),
      rain: addOpt(optAt(cols.rain, i), optAt(cols.showers, i)),
      snow: optAt(cols.snow, i),
      wind: optAt(cols.wind, i),
      gust: optAt(cols.gust, i),
      dir: optAt(cols.dir, i),
      code: numAt(cols.code, i, -1),
      humidity: optAt(cols.humidity, i),
      dew: optAt(cols.dew, i),
    };
  });
  // Times are local to the place, so compare strings: start at the hour that contains "now".
  const nowHour = `${current.time.slice(0, 13)}:00`;
  const start = all.findIndex((x) => x.time >= nowHour);
  if (start < 0) throw new WeatherError('bad-response');
  // The home screen works on the next 48 hours; day details use every hour (`allHours`).
  const hours = all.slice(start, start + 48);

  const d = json.daily;
  const dates = column(d, 'time');
  const dcols = {
    code: column(d, 'weather_code'),
    hi: column(d, 'temperature_2m_max'),
    lo: column(d, 'temperature_2m_min'),
    pop: column(d, 'precipitation_probability_max'),
    rain: column(d, 'rain_sum'),
    snow: column(d, 'snowfall_sum'),
    showers: Array.isArray(d.showers_sum) ? (d.showers_sum as Column) : [],
    sunrise: Array.isArray(d.sunrise) ? (d.sunrise as Column) : [],
    sunset: Array.isArray(d.sunset) ? (d.sunset as Column) : [],
    windMax: Array.isArray(d.wind_speed_10m_max) ? (d.wind_speed_10m_max as Column) : [],
    gustMax: Array.isArray(d.wind_gusts_10m_max) ? (d.wind_gusts_10m_max as Column) : [],
  };
  const days: Day[] = dates.map((_, i) => ({
    date: strAt(dates, i),
    code: numAt(dcols.code, i, -1),
    hi: numAt(dcols.hi, i),
    lo: numAt(dcols.lo, i),
    pop: optAt(dcols.pop, i),
    rain: addOpt(optAt(dcols.rain, i), optAt(dcols.showers, i)),
    snow: optAt(dcols.snow, i),
    sunrise: optStr(dcols.sunrise, i),
    sunset: optStr(dcols.sunset, i),
    windMax: optAt(dcols.windMax, i),
    gustMax: optAt(dcols.gustMax, i),
  }));

  if (hours.length < 6 || days.length < 1) throw new WeatherError('bad-response');
  const utcOffset = optScalar(json, 'utc_offset_seconds') ?? undefined;
  const timeZone = isRecord(json) && typeof json.timezone === 'string' ? json.timezone : undefined;
  return { fetchedAt: now, utcOffset, timeZone, current, hours, allHours: all, days };
}

export async function fetchForecast(
  fetcher: Fetcher,
  lat: number,
  lon: number,
  signal?: AbortSignal,
  now: () => number = Date.now,
): Promise<Forecast> {
  const url = buildForecastUrl(lat, lon);
  return parseForecast(await getJson(fetcher, url, signal), now());
}
