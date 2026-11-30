import { getJson, isRecord } from './http';
import { WeatherError, type Current, type Day, type Fetcher, type Forecast, type Hour } from './types';
import { isUsLatLon } from './validate';

const BASE = 'https://api.open-meteo.com/v1/forecast';
const HOURLY = [
  'temperature_2m', 'apparent_temperature', 'precipitation_probability', 'rain', 'snowfall', 'wind_speed_10m',
  'wind_gusts_10m', 'wind_direction_10m', 'weather_code', 'relative_humidity_2m', 'dew_point_2m',
];
const CURRENT = [
  'temperature_2m', 'apparent_temperature', 'relative_humidity_2m', 'is_day', 'weather_code', 'wind_speed_10m',
  'wind_gusts_10m', 'wind_direction_10m',
];
const DAILY = [
  'weather_code', 'temperature_2m_max', 'temperature_2m_min', 'precipitation_probability_max', 'rain_sum',
  'snowfall_sum',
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
    forecast_hours: '48',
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

function strAt(col: Column, i: number): string {
  const v = col[i];
  if (typeof v === 'string' && v.length > 0) return v;
  throw new WeatherError('bad-response');
}

function scalar(block: Record<string, unknown>, key: string, fallback?: number): number {
  const v = block[key];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (fallback !== undefined) return fallback;
  throw new WeatherError('bad-response');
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
    humidity: scalar(c, 'relative_humidity_2m', 0),
    code: scalar(c, 'weather_code'),
    isDay: scalar(c, 'is_day', 1) === 1,
    wind: scalar(c, 'wind_speed_10m', 0),
    gust: scalar(c, 'wind_gusts_10m', 0),
    dir: scalar(c, 'wind_direction_10m', 0),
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
  };
  const all: Hour[] = time.map((_, i) => {
    const temp = numAt(cols.temp, i);
    return {
      time: strAt(time, i),
      temp,
      feels: numAt(cols.feels, i, temp),
      pop: numAt(cols.pop, i, 0),
      rain: numAt(cols.rain, i, 0),
      snow: numAt(cols.snow, i, 0),
      wind: numAt(cols.wind, i, 0),
      gust: numAt(cols.gust, i, 0),
      dir: numAt(cols.dir, i, 0),
      code: numAt(cols.code, i, 0),
      humidity: numAt(cols.humidity, i, 0),
      dew: numAt(cols.dew, i, temp),
    };
  });
  // Times are local to the place, so compare strings: start at the hour that contains "now".
  const nowHour = `${current.time.slice(0, 13)}:00`;
  const start = Math.max(0, all.findIndex((x) => x.time >= nowHour));
  const hours = all.slice(start);

  const d = json.daily;
  const dates = column(d, 'time');
  const dcols = {
    code: column(d, 'weather_code'),
    hi: column(d, 'temperature_2m_max'),
    lo: column(d, 'temperature_2m_min'),
    pop: column(d, 'precipitation_probability_max'),
    rain: column(d, 'rain_sum'),
    snow: column(d, 'snowfall_sum'),
  };
  const days: Day[] = dates.map((_, i) => ({
    date: strAt(dates, i),
    code: numAt(dcols.code, i, 0),
    hi: numAt(dcols.hi, i),
    lo: numAt(dcols.lo, i),
    pop: numAt(dcols.pop, i, 0),
    rain: numAt(dcols.rain, i, 0),
    snow: numAt(dcols.snow, i, 0),
  }));

  if (hours.length < 6 || days.length < 1) throw new WeatherError('bad-response');
  return { fetchedAt: now, current, hours, days };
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
