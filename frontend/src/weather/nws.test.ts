import { describe, expect, it, vi } from 'vitest';

import { applySnowAmounts, buildPointsUrl, codeFromText, fetchForecastWithBackup, fetchNwsForecast, linkFromPoints, mergeNwsPrecip, parseNwsForecast, parseSnowGrid } from './nws';
import { hourWet } from './summary';
import { WeatherError, type Fetcher, type Hour } from './types';

const HOURLY = 'https://api.weather.gov/gridpoints/RAH/73,57/forecast/hourly';
const DAILY = 'https://api.weather.gov/gridpoints/RAH/73,57/forecast';

function period(i: number, over: Record<string, unknown> = {}) {
  const t = new Date(Date.UTC(2026, 10, 29, 14 + i));
  const local = `${t.toISOString().slice(0, 13)}:00:00-05:00`;
  return {
    startTime: local,
    isDaytime: true,
    temperature: 50 + i,
    temperatureUnit: 'F',
    probabilityOfPrecipitation: { unitCode: 'wmoUnit:percent', value: 10 },
    dewpoint: { unitCode: 'wmoUnit:degC', value: 10 },
    relativeHumidity: { unitCode: 'wmoUnit:percent', value: 70 },
    windSpeed: '5 to 10 mph',
    windDirection: 'SW',
    shortForecast: 'Mostly Sunny',
    ...over,
  };
}

function hourly(n = 40, over: (i: number) => Record<string, unknown> = () => ({})) {
  return { properties: { periods: Array.from({ length: n }, (_, i) => period(i, over(i))) } };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('buildPointsUrl and linkFromPoints', () => {
  it('rounds to four places and refuses non-US points', () => {
    expect(buildPointsUrl(35.77213, -78.63861)).toBe('https://api.weather.gov/points/35.7721,-78.6386');
    expect(() => buildPointsUrl(51.5, -0.1)).toThrow(WeatherError);
  });
  it('takes the hourly link only when it stays on api.weather.gov over https', () => {
    expect(linkFromPoints({ properties: { forecastHourly: HOURLY } }, 'forecastHourly')).toBe(HOURLY);
    for (const bad of ['https://evil.example/x', 'http://api.weather.gov/x', 'not a url', 7, undefined]) {
      expect(() => linkFromPoints({ properties: { forecastHourly: bad } }, 'forecastHourly')).toThrow(WeatherError);
    }
    expect(() => linkFromPoints(null, 'forecast')).toThrow(WeatherError);
  });
});

describe('codeFromText', () => {
  it('maps NWS wording to WMO codes', () => {
    expect(codeFromText('Sunny', 0)).toBe(0);
    expect(codeFromText('Mostly Clear', 0)).toBe(1);
    expect(codeFromText('Partly Cloudy', 0)).toBe(2);
    expect(codeFromText('Mostly Cloudy', 0)).toBe(3);
    expect(codeFromText('Patchy Fog', 0)).toBe(45);
    expect(codeFromText('Light Rain', 60)).toBe(61);
    expect(codeFromText('Rain Showers Likely', 60)).toBe(81);
    expect(codeFromText('Heavy Snow', 80)).toBe(75);
    expect(codeFromText('Freezing Rain', 80)).toBe(66);
    expect(codeFromText('Chance Showers And Thunderstorms', 50)).toBe(95);
    expect(codeFromText('Something new', 0)).toBe(-1);
  });
  it('does not call an hour rainy when the chance is low', () => {
    expect(codeFromText('Slight Chance Light Rain', 15)).toBe(3);
    expect(codeFromText('Isolated Showers', 25)).toBe(3);
    expect(codeFromText('Mostly Sunny then Slight Chance Thunderstorms', 20)).toBe(1);
    expect(codeFromText('Slight Chance Rain Showers then Mostly Cloudy', 15)).toBe(3);
    expect(codeFromText('Slight Chance Thunderstorms', 10)).toBe(3);
  });
  it('trusts the words when no chance is given', () => {
    expect(codeFromText('Rain', null)).toBe(63);
  });
});

describe('parseNwsForecast', () => {
  it('builds the forecast from the first hour, in imperial units, leaving unknowns null', () => {
    const f = parseNwsForecast(hourly(), 7);
    expect(f.utcOffset).toBe(-18000);
    expect(f.source).toBe('nws');
    expect(f.fetchedAt).toBe(7);
    expect(f.current).toMatchObject({ time: '2026-11-29T14:00', temp: 50, feels: 50, humidity: 70, code: 1, isDay: true, wind: 10, gust: null, dir: 225 });
    expect(f.current.dew).toBe(f.hours[0]?.dew);
    expect(f.hours).toHaveLength(40);
    expect(f.hours[0]).toMatchObject({ pop: 10, rain: null, snow: null, dew: 50 });
    expect(f.days[0]).toMatchObject({ date: '2026-11-29', sunrise: null, sunset: null, rain: null, gustMax: null });
  });
  it('keeps 48 hours for the home screen and all hours for day details', () => {
    const f = parseNwsForecast(hourly(100), 0);
    expect(f.hours).toHaveLength(48);
    expect(f.allHours.length).toBeGreaterThan(48);
  });
  it('drops a final day that has fewer than 12 hours', () => {
    // 14:00 start: 10 hours on day one, 24 on day two, 6 on day three.
    const f = parseNwsForecast(hourly(40), 0);
    expect(f.days.map((d) => d.date)).toEqual(['2026-11-29', '2026-11-30']);
    expect(f.allHours.every((h) => h.time < '2026-12-01')).toBe(true);
  });
  it('takes the day high, low and the wettest code', () => {
    const f = parseNwsForecast(hourly(40, (i) => (i === 6 ? { shortForecast: 'Rain', probabilityOfPrecipitation: { value: 80 } } : {})), 0);
    expect(f.days[0]).toMatchObject({ hi: 59, lo: 50, code: 63, pop: 80 });
  });
  it('converts Celsius and parses gusts and km/h winds', () => {
    const f = parseNwsForecast(
      hourly(10, () => ({ temperature: 10, temperatureUnit: 'C', windSpeed: '16 km/h', windGust: { unitCode: 'wmoUnit:km_h-1', value: 32 } })),
      0,
    );
    expect(f.current.temp).toBe(50);
    expect(f.current.wind).toBeCloseTo(9.94, 1);
    expect(f.current.gust).toBeCloseTo(19.88, 1);
  });
  it('drops hours that have already ended and refuses a response that is all stale', () => {
    const at = (h: number) => Date.UTC(2026, 10, 29, h, 30); // 14:00 local is 19:00 UTC; periods are labelled -05:00
    const f = parseNwsForecast(hourly(40), at(21));
    expect(f.current.time).toBe('2026-11-29T16:00');
    expect(f.hours).toHaveLength(38);
    expect(() => parseNwsForecast(hourly(10), at(40))).toThrow(WeatherError);
  });
  it('keeps one period for a repeated local hour at the clock change', () => {
    const body = hourly(10);
    (body.properties.periods as Record<string, unknown>[]).splice(3, 0, { ...period(2), startTime: '2026-11-29T16:00:00-06:00' });
    const f = parseNwsForecast(body, 0);
    expect(f.hours).toHaveLength(10);
    expect(new Set(f.hours.map((h) => h.time)).size).toBe(10);
  });
  it("raises today's high from NWS's daytime period, since day one holds only the hours left", () => {
    const daily = { properties: { periods: [
      { startTime: '2026-11-29T06:00:00-05:00', isDaytime: true, temperature: 85, temperatureUnit: 'F' },
      { startTime: '2026-11-29T18:00:00-05:00', isDaytime: false, temperature: 40, temperatureUnit: 'F' },
    ] } };
    expect(parseNwsForecast(hourly(40), 0, daily).days[0]?.hi).toBe(85);
    expect(parseNwsForecast(hourly(40), 0, { properties: {} }).days[0]?.hi).toBe(59);
    expect(parseNwsForecast(hourly(40), 0, undefined).days[0]?.hi).toBe(59);
  });
  it('lets one marginal wet hour pass but one likely hour decide the day', () => {
    const mk = (pop: number) => parseNwsForecast(hourly(40, (i) => (i === 3 ? { shortForecast: 'Chance Light Rain', probabilityOfPrecipitation: { value: pop } } : { probabilityOfPrecipitation: { value: 0 } })), 0);
    expect(mk(30).days[0]?.code).toBe(1);
    expect(mk(60).days[0]?.code).toBe(61);
  });
  it('skips malformed periods and rejects a response with too few', () => {
    const body = hourly(10);
    (body.properties.periods as unknown[]).splice(2, 0, null, { startTime: 5 }, { startTime: '2026-11-29T20:00:00-05:00', temperature: 'hot' });
    expect(parseNwsForecast(body, 0).hours).toHaveLength(10);
    expect(() => parseNwsForecast(hourly(3), 0)).toThrow(WeatherError);
    expect(() => parseNwsForecast({ properties: {} }, 0)).toThrow(WeatherError);
    expect(() => parseNwsForecast(null, 0)).toThrow(WeatherError);
  });
});

function nwsFetcher(): { f: Fetcher; urls: string[] } {
  const urls: string[] = [];
  const f: Fetcher = async (url) => {
    urls.push(url);
    if (url.startsWith('https://api.weather.gov/points/')) return json({ properties: { forecastHourly: HOURLY, forecast: DAILY } });
    if (url === HOURLY) return json(hourly());
    if (url === DAILY) return json({ properties: { periods: [{ startTime: '2026-11-29T06:00:00-05:00', isDaytime: true, temperature: 85, temperatureUnit: 'F' }] } });
    return new Response('', { status: 503 });
  };
  return { f, urls };
}

describe('fetchNwsForecast', () => {
  it('asks points, then the hourly and daily links, with a geo+json Accept header', async () => {
    const accepts: string[] = [];
    const { f, urls } = nwsFetcher();
    const out = await fetchNwsForecast(async (u, init) => {
      accepts.push(String((init?.headers as Record<string, string>).Accept));
      return f(u, init);
    }, 35.77, -78.64, undefined, () => 5);
    expect(urls).toEqual(['https://api.weather.gov/points/35.7700,-78.6400', HOURLY, DAILY]);
    expect(accepts).toEqual(['application/geo+json', 'application/geo+json', 'application/geo+json']);
    expect(out.days[0]?.hi).toBe(85);
    expect(out.fetchedAt).toBe(5);
  });
});

describe('fetchNwsForecast without the daily forecast', () => {
  it('still returns the hourly forecast', async () => {
    const { f } = nwsFetcher();
    const out = await fetchNwsForecast(async (u, i) => (u === DAILY ? new Response('', { status: 500 }) : f(u, i)), 35.77, -78.64, undefined, () => 0);
    expect(out.days[0]?.hi).toBe(59);
  });
});

describe('fetchForecastWithBackup', () => {
  it('uses NWS when Open-Meteo is overloaded', async () => {
    const { f } = nwsFetcher();
    const out = await fetchForecastWithBackup(f, 35.77, -78.64, undefined, () => 0);
    expect(out.source).toBe('nws');
  });
  it('rethrows the Open-Meteo error when NWS fails too', async () => {
    await expect(fetchForecastWithBackup(async () => new Response('', { status: 503 }), 35.77, -78.64)).rejects.toMatchObject({ code: 'bad-response' });
    await expect(fetchForecastWithBackup(async () => { throw new TypeError('offline'); }, 35.77, -78.64)).rejects.toMatchObject({ code: 'network' });
  });
  it('does not fall back on a cancel or invalid input', async () => {
    const urls: string[] = [];
    const ctl = new AbortController();
    ctl.abort();
    const f: Fetcher = async (u) => {
      urls.push(u);
      throw new TypeError('x');
    };
    await expect(fetchForecastWithBackup(f, 35.77, -78.64, ctl.signal)).rejects.toMatchObject({ code: 'aborted' });
    await expect(fetchForecastWithBackup(f, 51.5, -0.1)).rejects.toMatchObject({ code: 'invalid-input' });
    expect(urls.some((u) => u.includes('open-meteo'))).toBe(true);
    expect(urls.every((u) => u.includes('open-meteo') || u.startsWith('https://api.weather.gov/points/'))).toBe(true);
  });
});

describe('mergeNwsPrecip', () => {
  const snowy = (i: number) => (i >= 2 && i <= 3 ? { shortForecast: 'Chance Snow', probabilityOfPrecipitation: { value: 35 } } : i === 4 ? { shortForecast: 'Slight Chance Snow', probabilityOfPrecipitation: { value: 22 } } : {});
  it('shows snow where NWS calls it and the main forecast is dry, and leaves other hours alone', () => {
    const base = parseNwsForecast(hourly(10, () => ({ probabilityOfPrecipitation: { value: 5 } })), 0);
    const out = mergeNwsPrecip(base, parseNwsForecast(hourly(10, snowy), 0));
    expect(out.hours.map((h) => hourWet(h))).toEqual([null, null, 'snow', 'snow', null, null, null, null, null, null]);
    expect(out.hours[2]?.pop).toBe(35);
    expect(out.allHours.filter((h) => hourWet(h) === 'snow')).toHaveLength(2);
  });
  it('keeps the main forecast where it already has rain or snow', () => {
    const base = parseNwsForecast(hourly(10, (i) => (i === 2 ? { shortForecast: 'Rain', probabilityOfPrecipitation: { value: 90 } } : {})), 0);
    const out = mergeNwsPrecip(base, parseNwsForecast(hourly(10, snowy), 0));
    expect(hourWet(out.hours[2] as Hour)).toBe('rain');
    expect(hourWet(out.hours[3] as Hour)).toBe('snow');
  });
  it('ignores NWS hours under 30% or with no chance given, and gives a day a wet icon when two hours turn wet', () => {
    const base = parseNwsForecast(hourly(10, () => ({ probabilityOfPrecipitation: { value: 5 } })), 0);
    const low = parseNwsForecast(hourly(10, (i) => (i < 4 ? { shortForecast: 'Light Rain', probabilityOfPrecipitation: { value: 25 } } : {})), 0);
    expect(mergeNwsPrecip(base, low)).toBe(base);
    const out = mergeNwsPrecip(base, parseNwsForecast(hourly(10, snowy), 0));
    expect(out.days[0]?.code).toBe(73);
    expect(out.days[0]?.pop).toBe(35);
  });
  it('returns the main forecast untouched when NWS has nothing wet', () => {
    const base = parseNwsForecast(hourly(10), 0);
    expect(mergeNwsPrecip(base, parseNwsForecast(hourly(10), 0))).toBe(base);
  });
});

describe('fetchForecastWithBackup top-up', () => {
  const om = () => {
    const t = Array.from({ length: 12 }, (_, i) => `2026-11-29T${String(14 + i).padStart(2, '0')}:00`);
    const fill = (v: number | null) => t.map(() => v);
    return { utc_offset_seconds: -18000, current: { time: '2026-11-29T14:00', temperature_2m: 34, apparent_temperature: 30, relative_humidity_2m: 80, is_day: 1, weather_code: 3, wind_speed_10m: 5, wind_gusts_10m: 9, wind_direction_10m: 90 },
      hourly: { time: t, temperature_2m: fill(34), apparent_temperature: fill(30), precipitation_probability: fill(5), rain: fill(0), snowfall: fill(0), wind_speed_10m: fill(5), wind_gusts_10m: fill(9), wind_direction_10m: fill(90), weather_code: fill(3), relative_humidity_2m: fill(80), dew_point_2m: fill(28), showers: fill(0) },
      daily: { time: ['2026-11-29'], weather_code: [3], temperature_2m_max: [35], temperature_2m_min: [30], precipitation_probability_max: [5], rain_sum: [0], snowfall_sum: [0], showers_sum: [0], sunrise: ['2026-11-29T07:00'], sunset: ['2026-11-29T16:30'], wind_speed_10m_max: [5], wind_gusts_10m_max: [9] } };
  };
  const snowy = (i: number) => (i >= 2 && i <= 3 ? { shortForecast: 'Chance Snow', probabilityOfPrecipitation: { value: 35 } } : {});
  const GRID = 'https://api.weather.gov/gridpoints/RAH/73,57';
  // 5.08 mm (0.2 in) for the six hours from 19:00 UTC, which is 14:00 to 20:00 local here.
  let grid = () => Promise.resolve(json({ properties: { snowfallAmount: { uom: 'wmoUnit:mm', values: [{ validTime: '2026-11-29T19:00:00+00:00/PT6H', value: 5.08 }] } } }));
  const fetcherWith = (nwsHourly: () => Promise<Response>): Fetcher => async (url) => {
    if (url.includes('open-meteo')) return json(om());
    if (url.startsWith('https://api.weather.gov/points/')) return json({ properties: { forecastHourly: HOURLY, forecast: DAILY, forecastGridData: GRID } });
    if (url === HOURLY) return nwsHourly();
    if (url === GRID) return grid();
    return new Response('', { status: 503 });
  };
  it('gives the NWS snow hours their share of the NWS snow amount, and the day its total', async () => {
    const out = await fetchForecastWithBackup(fetcherWith(async () => json(hourly(12, snowy))), 35.77, -78.64, undefined, () => 0);
    expect(out.hours.filter((h) => (h.snow ?? 0) > 0).map((h) => h.snow)).toEqual([0.1, 0.1]);
    expect(out.days[0]?.snow).toBe(0.2);
  });
  it('keeps the snow hours without amounts when the grid fails, and does not fetch it when nothing is snowy', async () => {
    const urls: string[] = [];
    const f = fetcherWith(async () => json(hourly(12, snowy)));
    const seen: Fetcher = async (u, i) => (urls.push(u), f(u, i));
    const saved = grid;
    grid = () => Promise.resolve(new Response('', { status: 500 }));
    const out = await fetchForecastWithBackup(seen, 35.77, -78.64, undefined, () => 0);
    expect(out.hours.filter((h) => hourWet(h) === 'snow')).toHaveLength(2);
    expect(out.hours.every((h) => (h.snow ?? 0) === 0)).toBe(true);
    grid = saved;
    const dry = fetcherWith(async () => json(hourly(12)));
    urls.length = 0;
    await fetchForecastWithBackup(async (u, i) => (urls.push(u), dry(u, i)), 35.77, -78.64, undefined, () => 0);
    expect(urls).not.toContain(GRID);
  });
  it('adds NWS snow to a dry Open-Meteo forecast', async () => {
    const out = await fetchForecastWithBackup(fetcherWith(async () => json(hourly(12, snowy))), 35.77, -78.64, undefined, () => 0);
    expect(out.source).toBeUndefined();
    expect(out.hours.filter((h) => hourWet(h) === 'snow')).toHaveLength(2);
  });
  it('returns Open-Meteo as it is when NWS fails', async () => {
    const out = await fetchForecastWithBackup(fetcherWith(async () => new Response('', { status: 500 })), 35.77, -78.64, undefined, () => 0);
    expect(out.hours.some((h) => hourWet(h) !== null)).toBe(false);
  });
  it('does not wait for a slow NWS', async () => {
    vi.useFakeTimers();
    try {
      const p = fetchForecastWithBackup(fetcherWith(() => new Promise<Response>(() => undefined)), 35.77, -78.64, undefined, () => 0);
      await vi.advanceTimersByTimeAsync(2100);
      const out = await p;
      expect(out.hours.some((h) => hourWet(h) !== null)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('parseSnowGrid and applySnowAmounts', () => {
  const grid = (values: unknown[], uom = 'wmoUnit:mm') => ({ properties: { snowfallAmount: { uom, values } } });
  it('turns millimetres into inches and keeps only blocks with snow', () => {
    const blocks = parseSnowGrid(grid([
      { validTime: '2026-12-14T18:00:00+00:00/PT6H', value: 2.54 },
      { validTime: '2026-12-15T00:00:00+00:00/PT6H', value: 0 },
      { validTime: '2026-12-15T06:00:00+00:00/P1DT6H', value: 25.4 },
      { validTime: 'nonsense', value: 5 },
      { validTime: '2026-12-15T12:00:00+00:00/PT6H', value: null },
    ]));
    expect(blocks).toEqual([
      { start: Date.UTC(2026, 11, 14, 18), end: Date.UTC(2026, 11, 15, 0), inches: 0.1 },
      { start: Date.UTC(2026, 11, 15, 6), end: Date.UTC(2026, 11, 16, 12), inches: 1 },
    ]);
  });
  it('gives nothing for another unit or a response that does not fit', () => {
    expect(parseSnowGrid(grid([{ validTime: '2026-12-14T18:00:00+00:00/PT6H', value: 5 }], 'wmoUnit:degC'))).toEqual([]);
    expect(parseSnowGrid({ properties: {} })).toEqual([]);
    expect(parseSnowGrid(null)).toEqual([]);
  });
  it('shares a block among its snowy hours only, and leaves forecasts it cannot place alone', () => {
    const base = parseNwsForecast(hourly(10, (i) => (i === 2 || i === 3 ? { shortForecast: 'Snow', probabilityOfPrecipitation: { value: 60 } } : {})), 0);
    // NWS hour i starts at 14:00 + i hours local, labelled -05:00, so 19:00 UTC + i.
    const f = { ...base, utcOffset: -18000 };
    const out = applySnowAmounts(f, [{ start: Date.UTC(2026, 10, 29, 19), end: Date.UTC(2026, 10, 30, 1), inches: 0.3 }]);
    expect(out.hours.map((h) => h.snow)).toEqual([null, null, 0.15, 0.15, null, null, null, null, null, null]);
    expect(out.days[0]?.snow).toBe(0.3);
    const outside = applySnowAmounts(f, [{ start: Date.UTC(2026, 10, 30, 6), end: Date.UTC(2026, 10, 30, 12), inches: 1 }]);
    expect(outside).toBe(f);
    expect(applySnowAmounts({ ...f, utcOffset: undefined }, [{ start: 0, end: 9e12, inches: 1 }]).hours[2]?.snow).toBeNull();
  });
  it('counts only the part of a block the forecast covers, and takes off snow hours already have', () => {
    const base = parseNwsForecast(hourly(10, (i) => (i === 0 || i === 1 ? { shortForecast: 'Snow', probabilityOfPrecipitation: { value: 60 } } : {})), 0);
    const f = { ...base, utcOffset: -18000 };
    // A 12-hour block that began 6 hours before the first hour: half of its 1 in is still to come.
    const half = applySnowAmounts(f, [{ start: Date.UTC(2026, 10, 29, 13), end: Date.UTC(2026, 10, 30, 1), inches: 1 }]);
    expect(half.hours.slice(0, 2).map((h) => h.snow)).toEqual([0.25, 0.25]);
    // One of the two already has 0.2 in of its own.
    const withOwn = { ...f, hours: f.hours.map((h, i) => (i === 0 ? { ...h, snow: 0.2 } : h)), allHours: f.allHours.map((h, i) => (i === 0 ? { ...h, snow: 0.2 } : h)) };
    const rest = applySnowAmounts(withOwn, [{ start: Date.UTC(2026, 10, 29, 19), end: Date.UTC(2026, 10, 30, 1), inches: 0.5 }]);
    expect(rest.hours.slice(0, 2).map((h) => h.snow)).toEqual([0.2, 0.3]);
    expect(rest.days[0]?.snow).toBe(0.3);
  });
});

describe('fetchForecastWithBackup cancel while the snow amounts load', () => {
  it('stays a cancel', async () => {
    const ctl = new AbortController();
    const GRID = 'https://api.weather.gov/gridpoints/RAH/73,57';
    const t = Array.from({ length: 12 }, (_, i) => `2026-11-29T${String(14 + i).padStart(2, '0')}:00`);
    const fill = (v: number | null) => t.map(() => v);
    const omBody = { utc_offset_seconds: -18000, current: { time: '2026-11-29T14:00', temperature_2m: 34, apparent_temperature: 30, relative_humidity_2m: 80, is_day: 1, weather_code: 3, wind_speed_10m: 5, wind_gusts_10m: 9, wind_direction_10m: 90 },
      hourly: { time: t, temperature_2m: fill(34), apparent_temperature: fill(30), precipitation_probability: fill(5), rain: fill(0), snowfall: fill(0), wind_speed_10m: fill(5), wind_gusts_10m: fill(9), wind_direction_10m: fill(90), weather_code: fill(3), relative_humidity_2m: fill(80), dew_point_2m: fill(28), showers: fill(0) },
      daily: { time: ['2026-11-29'], weather_code: [3], temperature_2m_max: [35], temperature_2m_min: [30], precipitation_probability_max: [5], rain_sum: [0], snowfall_sum: [0], showers_sum: [0], sunrise: ['2026-11-29T07:00'], sunset: ['2026-11-29T16:30'], wind_speed_10m_max: [5], wind_gusts_10m_max: [9] } };
    const f: Fetcher = async (url) => {
      if (url.includes('open-meteo')) return json(omBody);
      if (url.startsWith('https://api.weather.gov/points/')) return json({ properties: { forecastHourly: HOURLY, forecast: DAILY, forecastGridData: GRID } });
      if (url === HOURLY) return json(hourly(12, (i) => (i === 2 ? { shortForecast: 'Chance Snow', probabilityOfPrecipitation: { value: 40 } } : {})));
      ctl.abort();
      throw new TypeError('aborted');
    };
    await expect(fetchForecastWithBackup(f, 35.77, -78.64, ctl.signal, () => 0)).rejects.toMatchObject({ code: 'aborted' });
  });
});
