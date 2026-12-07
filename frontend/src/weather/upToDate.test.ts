import { describe, expect, it } from 'vitest';

import type { Day, Forecast, Hour } from './types';
import { upToDate } from './upToDate';

const pad = (n: number) => String(n).padStart(2, '0');

const hour = (date: string, h: number): Hour => ({
  time: `${date}T${pad(h)}:00`,
  temp: h,
  feels: h - 1,
  pop: h,
  rain: 0,
  snow: 0,
  wind: h,
  gust: h + 5,
  dir: 90,
  code: 3,
  humidity: 50,
  dew: 30,
});

const day = (date: string): Day => ({ date, code: 3, hi: 50, lo: 30, pop: 0, rain: 0, snow: 0, sunrise: `${date}T07:00`, sunset: `${date}T17:00`, windMax: 9, gustMax: 14 });

const dates = ['2026-12-07', '2026-12-08', '2026-12-09'];
const allHours = dates.flatMap((d) => Array.from({ length: 24 }, (_, h) => hour(d, h)));

// A New York forecast (UTC-5) fetched at 9:20 PM there, which is already the next day in UTC.
const fetchedAt = Date.parse('2026-12-08T02:20:00Z');
const base: Forecast = {
  fetchedAt,
  utcOffset: -18000,
  current: { time: '2026-12-07T21:15', temp: 99, feels: 98, humidity: 40, code: 61, isDay: false, wind: 60, gust: 70, dir: 180 },
  hours: allHours.slice(21, 69),
  allHours,
  days: dates.map(day),
};

describe.each([
  ['with the offset', base],
  ['without it (older cache)', { ...base, utcOffset: undefined }],
])('upToDate %s', (_, f) => {
  it('leaves a forecast alone within the hour it was read', () => {
    const out = upToDate(f, fetchedAt + 30 * 60_000);
    expect(out.hours[0]?.time).toBe('2026-12-07T21:00');
    expect(out.current).toBe(f.current);
    expect(out.days).toHaveLength(3);
  });

  it('drops ended hours and replaces the old reading with this hour', () => {
    const out = upToDate(f, Date.parse('2026-12-08T04:10:00Z'));
    expect(out.hours[0]?.time).toBe('2026-12-07T23:00');
    expect(out.current).toMatchObject({ time: '2026-12-07T23:00', temp: 23, wind: 23, gust: 28, isDay: false });
    // The copied hour brings its own dew point, so nothing has to work it out.
    expect(out.current.dew).toBe(out.hours[0]?.dew);
    expect(out.current.dew).not.toBeUndefined();
    expect(out.days[0]?.date).toBe('2026-12-07');
  });

  it("drops yesterday once the place's midnight passes", () => {
    const out = upToDate(f, Date.parse('2026-12-08T17:30:00Z'));
    expect(out.hours[0]?.time).toBe('2026-12-08T12:00');
    expect(out.hours).toHaveLength(36);
    expect(out.days.map((d) => d.date)).toEqual(['2026-12-08', '2026-12-09']);
    expect(out.current.isDay).toBe(true);
    expect(out.allHours).toBe(allHours);
  });
});

describe('upToDate edge cases', () => {
  it('follows daylight saving by the time zone name, not the offset at fetch time', () => {
    // Clocks in New York spring forward on 2027-03-14: 12:30 UTC is then 8:30 AM, not 7:30.
    const spring = ['2027-03-14'].flatMap((d) => Array.from({ length: 24 }, (_, h) => hour(d, h)));
    const f = { ...base, timeZone: 'America/New_York', fetchedAt: Date.parse('2027-03-14T02:00:00Z'), allHours: spring, days: [day('2027-03-14')] };
    expect(upToDate(f, Date.parse('2027-03-14T12:30:00Z')).hours[0]?.time).toBe('2027-03-14T08:00');
  });

  it('works out the offset of an NWS cache fetched at the end of its hour', () => {
    const f: Forecast = { ...base, source: 'nws', utcOffset: undefined, fetchedAt: Date.parse('2026-12-08T02:57:00Z'), current: { ...base.current, time: '2026-12-07T21:00' } };
    expect(upToDate(f, Date.parse('2026-12-08T03:10:00Z')).hours[0]?.time).toBe('2026-12-07T22:00');
  });

  it('keeps a reading only minutes old when the hour changes', () => {
    const f = { ...base, fetchedAt: Date.parse('2026-12-08T02:59:00Z') };
    const out = upToDate(f, Date.parse('2026-12-08T03:01:00Z'));
    expect(out.hours[0]?.time).toBe('2026-12-07T22:00');
    expect(out.current).toBe(f.current);
  });

  it('works out the offset when the reading is nearly an hour old (NWS hour start) or the phone clock is slow', () => {
    const f = { ...base, utcOffset: undefined, current: { ...base.current, time: '2026-12-07T21:00' } };
    expect(upToDate({ ...f, fetchedAt: Date.parse('2026-12-08T02:50:00Z') }, Date.parse('2026-12-08T03:05:00Z')).hours[0]?.time).toBe('2026-12-07T22:00');
    expect(upToDate({ ...f, fetchedAt: Date.parse('2026-12-08T01:58:00Z') }, Date.parse('2026-12-08T02:30:00Z')).hours[0]?.time).toBe('2026-12-07T21:00');
  });

  it('keeps the forecast as saved when nothing would be left, or the reading has no time', () => {
    expect(upToDate(base, Date.parse('2026-12-20T00:00:00Z'))).toBe(base);
    const bad = { ...base, utcOffset: undefined, current: { ...base.current, time: '' } };
    expect(upToDate(bad, fetchedAt)).toBe(bad);
  });
});
