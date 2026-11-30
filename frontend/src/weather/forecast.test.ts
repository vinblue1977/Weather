import { describe, expect, it, vi } from 'vitest';

import { buildForecastUrl, fetchForecast, parseForecast } from './forecast';
import { WeatherError, type Fetcher } from './types';

function sample(overrides: Record<string, unknown> = {}) {
  const times = Array.from({ length: 12 }, (_, i) => `2026-11-29T${String(14 + i).padStart(2, '0')}:00`);
  const fill = (v: number | null) => times.map(() => v);
  return {
    current: { time: '2026-11-29T16:12', temperature_2m: 54, apparent_temperature: 49, relative_humidity_2m: 88, is_day: 1, weather_code: 63, wind_speed_10m: 24, wind_gusts_10m: 38, wind_direction_10m: 225 },
    hourly: {
      time: times,
      temperature_2m: fill(50), apparent_temperature: fill(47), precipitation_probability: fill(null), rain: fill(0.1), snowfall: fill(0),
      wind_speed_10m: fill(10), wind_gusts_10m: fill(20), wind_direction_10m: fill(180), weather_code: fill(63), relative_humidity_2m: fill(80), dew_point_2m: fill(45),
    },
    daily: {
      time: ['2026-11-29', '2026-11-30'], weather_code: [63, 73], temperature_2m_max: [56, 38], temperature_2m_min: [31, 24],
      precipitation_probability_max: [90, null], rain_sum: [0.4, 0], snowfall_sum: [0, 2.6],
    },
    ...overrides,
  };
}

describe('buildForecastUrl', () => {
  it('asks for imperial units, auto time zone and 10 days', () => {
    const url = new URL(buildForecastUrl(35.7721, -78.6386));
    expect(url.origin + url.pathname).toBe('https://api.open-meteo.com/v1/forecast');
    expect(url.searchParams.get('temperature_unit')).toBe('fahrenheit');
    expect(url.searchParams.get('wind_speed_unit')).toBe('mph');
    expect(url.searchParams.get('precipitation_unit')).toBe('inch');
    expect(url.searchParams.get('timezone')).toBe('auto');
    expect(url.searchParams.get('forecast_days')).toBe('10');
    expect(url.searchParams.get('latitude')).toBe('35.7721');
    expect(url.searchParams.get('hourly')).toContain('snowfall');
  });
  it('refuses coordinates outside the US', () => {
    expect(() => buildForecastUrl(51.5, -0.1)).toThrow(WeatherError);
    expect(() => buildForecastUrl(Number.NaN, -78)).toThrow(WeatherError);
  });
});

describe('parseForecast', () => {
  it('starts the hours at the current hour and fills gaps with zeros', () => {
    const f = parseForecast(sample(), 123);
    expect(f.fetchedAt).toBe(123);
    expect(f.hours[0]?.time).toBe('2026-11-29T16:00');
    expect(f.hours).toHaveLength(10);
    expect(f.hours[0]?.pop).toBe(0);
    expect(f.current).toMatchObject({ temp: 54, isDay: true, code: 63 });
    expect(f.days[1]).toMatchObject({ date: '2026-11-30', hi: 38, lo: 24, pop: 0, snow: 2.6 });
  });
  it('rejects data that does not fit', () => {
    expect(() => parseForecast(null, 0)).toThrow(WeatherError);
    expect(() => parseForecast({}, 0)).toThrow(WeatherError);
    const bad = sample();
    bad.current.temperature_2m = null as unknown as number;
    expect(() => parseForecast(bad, 0)).toThrow(WeatherError);
    const noDays = sample({ daily: { ...sample().daily, time: [], weather_code: [], temperature_2m_max: [], temperature_2m_min: [], precipitation_probability_max: [], rain_sum: [], snowfall_sum: [] } });
    expect(() => parseForecast(noDays, 0)).toThrow(WeatherError);
    const missing = sample();
    delete (missing.hourly as Record<string, unknown>).temperature_2m;
    expect(() => parseForecast(missing, 0)).toThrow(WeatherError);
  });
});

describe('fetchForecast', () => {
  it('uses the injected fetch', async () => {
    const f: Fetcher = vi.fn(async () => new Response(JSON.stringify(sample()), { status: 200 }));
    const out = await fetchForecast(f, 35.78, -78.64, undefined, () => 99);
    expect(out.fetchedAt).toBe(99);
    expect(f).toHaveBeenCalledOnce();
  });
  it('turns HTTP and network failures into safe errors', async () => {
    await expect(fetchForecast(async () => new Response('', { status: 503 }), 35.78, -78.64)).rejects.toMatchObject({ code: 'bad-response' });
    await expect(fetchForecast(async () => { throw new Error('boom: 10.0.0.1'); }, 35.78, -78.64)).rejects.toMatchObject({ code: 'network', message: 'network' });
  });
  it('does not call the network for invalid coordinates', async () => {
    const f: Fetcher = vi.fn();
    await expect(fetchForecast(f, 0, 0)).rejects.toMatchObject({ code: 'invalid-input' });
    expect(f).not.toHaveBeenCalled();
  });
});
