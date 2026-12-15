import { describe, expect, it } from 'vitest';

import { chips, compass, flurriesChip, dayHours, dayWind, fmtAmount, fmtClock, fmtHour, headline, peakWindDir, tiles, tonightTip, weekday } from './summary';
import type { Current, Day, Hour } from './types';

const current: Current = { time: '2026-11-29T16:00', temp: 54, feels: 49, humidity: 88, code: 63, isDay: true, wind: 24, gust: 38, dir: 225 };

/** Builds hours from a compact spec: each entry is [kind, temp]. */
function hours(spec: ['rain' | 'snow' | 'dry', number][]): Hour[] {
  return spec.map(([kind, temp], i) => ({
    time: `2026-11-29T${String((16 + i) % 24).padStart(2, '0')}:00`,
    temp,
    feels: temp,
    pop: kind === 'dry' ? 0 : 80,
    rain: kind === 'rain' ? 0.1 : 0,
    snow: kind === 'snow' ? 0.2 : 0,
    wind: 10,
    gust: 15,
    dir: 0,
    code: kind === 'rain' ? 63 : kind === 'snow' ? 73 : 3,
    humidity: 80,
    dew: temp - 3,
  }));
}

const rep = (kind: 'rain' | 'snow' | 'dry', temp: number, n: number): ['rain' | 'snow' | 'dry', number][] => Array.from({ length: n }, () => [kind, temp]);

describe('formatting helpers', () => {
  it('formats local hours', () => {
    expect(fmtHour('2026-11-29T00:00')).toBe('12 AM');
    expect(fmtHour('2026-11-29T12:00')).toBe('12 PM');
    expect(fmtHour('2026-11-29T21:00')).toBe('9 PM');
    expect(fmtHour('nope')).toBe('');
  });
  it('names weekdays without time zone drift', () => {
    expect(weekday('2026-11-29')).toBe('Sun');
    expect(weekday('2026-12-01')).toBe('Tue');
    expect(weekday('bad')).toBe('');
  });
  it('turns degrees into compass points', () => {
    expect(compass(0)).toBe('N');
    expect(compass(225)).toBe('SW');
    expect(compass(359)).toBe('N');
    expect(compass(-90)).toBe('W');
  });
});

describe('headline', () => {
  it('is the umbrella and snow shovel line for rain turning to snow', () => {
    expect(headline(current, hours([...rep('rain', 34, 4), ...rep('snow', 30, 6)]))).toBe('Umbrella now, snow shovel later');
  });
  it('handles snow turning to rain', () => {
    expect(headline(current, hours([...rep('snow', 30, 3), ...rep('rain', 38, 3)]))).toBe('Snow shovel now, umbrella later');
  });
  it('handles rain that clears', () => {
    expect(headline(current, hours([...rep('rain', 50, 3), ...rep('dry', 50, 10)]))).toBe('Umbrella now, dry later');
  });
  it('handles dry now with rain or snow later', () => {
    expect(headline(current, hours([...rep('dry', 50, 5), ...rep('rain', 50, 3)]))).toBe('Dry for now, umbrella later');
    expect(headline(current, hours([...rep('dry', 30, 5), ...rep('snow', 28, 3)]))).toBe('Dry for now, snow shovel later');
  });
  it('falls back to the sky when nothing is falling', () => {
    const dry = hours(rep('dry', 60, 24));
    expect(headline({ ...current, code: 0 }, dry)).toBe('Shades on, sky is clear');
    expect(headline({ ...current, code: 0, isDay: false }, dry)).toBe('Clear skies tonight');
    expect(headline({ ...current, code: 3 }, dry)).toBe('Cloudy, but dry');
    expect(headline({ ...current, code: 45 }, dry)).toBe('Foggy, take it slow');
    expect(headline({ ...current, code: 3, gust: 45 }, dry)).toBe('Hold onto your hat');
  });
  it('ignores weather more than a day away', () => {
    expect(headline({ ...current, code: 3 }, hours([...rep('dry', 30, 30), ...rep('snow', 28, 3)]))).toBe('Cloudy, but dry');
  });
});

describe('tonightTip', () => {
  it('warns about ice when snow follows rain below freezing', () => {
    const tip = tonightTip(hours([...rep('rain', 34, 4), ...rep('snow', 30, 6)]));
    expect(tip.text).toBe('Roads may ice up after 8 PM. Leave early or stay in.');
    expect(tip.emoji).toBe('🧂');
  });
  it('warns about freezing rain', () => {
    expect(tonightTip(hours(rep('rain', 30, 6))).text).toContain('Freezing rain');
  });
  it('mentions plain snow, rain, freezing and quiet nights', () => {
    expect(tonightTip(hours(rep('snow', 20, 6))).text).toContain('Snow is on the way');
    expect(tonightTip(hours(rep('rain', 50, 6))).text).toContain('umbrella');
    expect(tonightTip(hours(rep('dry', 28, 6))).text).toContain('Freezing tonight');
    expect(tonightTip(hours(rep('dry', 60, 6))).text).toContain('quiet night');
  });
  it('notices gusts and heat', () => {
    const windy = hours(rep('dry', 60, 6)).map((h) => ({ ...h, gust: 45 }));
    expect(tonightTip(windy).emoji).toBe('🌬️');
    expect(tonightTip(hours(rep('dry', 95, 6))).emoji).toBe('🥵');
  });
});

describe('unknown values', () => {
  it('shows nulls instead of zeros in the tiles', () => {
    const blank = hours(rep('dry', 50, 24)).map((h) => ({ ...h, pop: null, rain: null, snow: null, gust: null, dew: null }));
    const t = tiles({ ...current, wind: null, gust: null, dir: null, humidity: null }, blank);
    expect(t).toMatchObject({ windNow: null, windDir: '', gust: null, precipChance: null, humidity: null, dew: null });
    expect(t.precipSub).toBe('None expected');
  });
  it('still sums what is known', () => {
    const some = hours(rep('dry', 50, 24)).map((h, i) => ({ ...h, rain: i === 0 ? 0.3 : null, pop: i === 1 ? 40 : null }));
    expect(tiles(current, some)).toMatchObject({ precipChance: 40, precipLabel: 'Rain next 24 h', precipSub: '0.3 in' });
  });
  it('builds headline and tip without measurements', () => {
    const blank = hours(rep('dry', 60, 24)).map((h) => ({ ...h, pop: null, rain: null, snow: null, gust: null }));
    expect(headline({ ...current, code: 3, gust: null }, blank)).toBe('Cloudy, but dry');
    expect(tonightTip(blank).text).toContain('quiet night');
  });
});

describe('chips and tiles', () => {
  const rainThenSnow = hours([...rep('rain', 34, 4), ...rep('snow', 30, 6), ...rep('dry', 30, 14)]);
  it('describes each phase once', () => {
    expect(chips(rainThenSnow)).toEqual([
      { kind: 'rain', text: 'Rain until 8 PM' },
      { kind: 'snow', text: 'Snow from 8 PM' },
    ]);
  });
  it('sums the next 24 hours', () => {
    const t = tiles(current, rainThenSnow);
    expect(t).toMatchObject({ windNow: 24, windDir: 'SW', gust: 38, precipChance: 80, humidity: 88 });
    expect(t).toMatchObject({ precipLabel: 'Rain, then snow', precipSub: 'Snow from 8 PM' });
  });
  it('says so when nothing is expected', () => {
    expect(tiles(current, hours(rep('dry', 50, 24)))).toMatchObject({ precipLabel: 'Precipitation', precipSub: 'None expected' });
  });
  it('gives snow its time, and snow before rain in that order', () => {
    expect(tiles(current, hours([...rep('dry', 50, 2), ...rep('snow', 30, 3), ...rep('dry', 50, 19)]))).toMatchObject({ precipLabel: 'Snow next 24 h', precipSub: '6 PM – 9 PM' });
    expect(tiles(current, hours([...rep('snow', 30, 2), ...rep('rain', 34, 2), ...rep('dry', 40, 20)]))).toMatchObject({ precipLabel: 'Snow, then rain', precipSub: 'Rain from 6 PM' });
  });
});

describe('day details', () => {
  const hr = (time: string, wind: number | null, gust: number | null): Hour => ({
    time, temp: 40, feels: 38, pop: 0, rain: 0, snow: 0, wind, gust, dir: 90, code: 0, humidity: 50, dew: 30,
  });
  const day: Day = { date: '2026-11-30', code: 0, hi: 50, lo: 30, pop: 0, rain: 0, snow: 0, sunrise: null, sunset: null, windMax: null, gustMax: null };

  it('cuts the hours of one local date out of the whole run, in order', () => {
    const all = [hr('2026-11-29T23:00', 1, 1), hr('2026-11-30T00:00', 2, 2), hr('2026-11-30T23:00', 3, 3), hr('2026-12-01T00:00', 4, 4)];
    expect(dayHours(all, '2026-11-30').map((h) => h.time)).toEqual(['2026-11-30T00:00', '2026-11-30T23:00']);
    expect(dayHours(all, '2026-12-05')).toEqual([]);
  });

  it('formats clock times and amounts', () => {
    expect(fmtClock('2026-11-30T06:52')).toBe('6:52 AM');
    expect(fmtClock('2026-11-30T12:05')).toBe('12:05 PM');
    expect(fmtClock('2026-11-30T00:00')).toBe('12:00 AM');
    expect(fmtClock('2026-11-30T17:14')).toBe('5:14 PM');
    expect(fmtClock(null)).toBe('');
    expect(fmtClock('nonsense')).toBe('');
    expect(fmtAmount(null)).toBe('–');
    expect(fmtAmount(0)).toBe('None');
    expect(fmtAmount(0.004)).toBe('None');
    expect(fmtAmount(0.05)).toBe('0.05 in');
    expect(fmtAmount(0.25)).toBe('0.3 in');
    expect(fmtAmount(2.6)).toBe('2.6 in');
  });

  it('uses the daily wind maxima, falls back to the hourly ones, and stays unknown with neither', () => {
    expect(dayWind({ ...day, windMax: 20, gustMax: 31 }, [hr('2026-11-30T01:00', 99, 99)])).toEqual({ wind: 20, gust: 31 });
    expect(dayWind(day, [hr('2026-11-30T01:00', 5, null), hr('2026-11-30T02:00', 12, 22), hr('2026-11-30T03:00', null, 9)])).toEqual({ wind: 12, gust: 22 });
    expect(dayWind(day, [hr('2026-11-30T01:00', null, null)])).toEqual({ wind: null, gust: null });
    expect(dayWind(day, [])).toEqual({ wind: null, gust: null });
  });
});

describe('peakWindDir', () => {
  const h = (wind: number | null, dir: number | null): Hour => ({
    time: '2026-11-30T01:00', temp: 40, feels: 38, pop: 0, rain: 0, snow: 0, wind, gust: null, dir, code: 0, humidity: 50, dew: 30,
  });
  it('takes the direction at the strongest hour, not the first', () => {
    expect(peakWindDir([h(8, 45), h(30, 225), h(12, 90)])).toBe(225);
  });
  it('uses the earliest hour on a tie and skips hours missing wind or direction', () => {
    expect(peakWindDir([h(null, 10), h(20, null), h(15, 180), h(15, 270)])).toBe(180);
  });
  it('is null when nothing is known', () => {
    expect(peakWindDir([])).toBeNull();
    expect(peakWindDir([h(null, 90), h(10, null)])).toBeNull();
  });
});

describe('flurriesChip', () => {
  /** Dry hours with a given chance and temperature, starting at 4 PM. */
  const dryHours = (spec: [number | null, number][]): Hour[] =>
    spec.map(([pop, temp], i) => ({ ...(hours([['dry', temp]])[0] as Hour), time: `2026-11-29T${String((16 + i) % 24).padStart(2, '0')}:00`, pop }));

  it('names the peak hour when two or more cold dry hours have a chance', () => {
    expect(flurriesChip(dryHours([[5, 36], [12, 36], [14, 35], [8, 35]]))).toEqual({ kind: 'snow', text: 'Flurries possible around 6 PM' });
  });
  it('stays quiet for one marginal hour, warm air, no chance or unknown chance', () => {
    expect(flurriesChip(dryHours([[12, 36], [3, 36]]))).toBeNull();
    expect(flurriesChip(dryHours([[14, 41], [14, 41]]))).toBeNull();
    expect(flurriesChip(dryHours([[0, 30], [9, 30]]))).toBeNull();
    expect(flurriesChip(dryHours([[null, 30], [null, 30]]))).toBeNull();
  });
  it('leaves it to the snow chip when snow is forecast, and ignores rain hours', () => {
    expect(flurriesChip(hours([...rep('dry', 30, 3), ...rep('snow', 30, 2)]))).toBeNull();
    expect(flurriesChip(hours(rep('rain', 34, 4)))).toBeNull();
  });
  it('only looks 24 hours ahead', () => {
    const far = dryHours([...Array.from({ length: 24 }, () => [0, 30] as [number, number]), [15, 30], [15, 30]]);
    expect(flurriesChip(far)).toBeNull();
  });
});

describe('tiles precipChance', () => {
  it('uses the chance of the wet hours, not of a dry hour beside them', () => {
    const hs = hours([...rep('dry', 50, 2), ...rep('snow', 30, 2), ...rep('dry', 50, 20)]).map((h, i) => ({ ...h, snow: null, pop: i === 0 ? 90 : h.code === 73 ? 35 : 5 }));
    expect(tiles(current, hs).precipChance).toBe(35);
    expect(tiles(current, hours(rep('dry', 50, 24)).map((h) => ({ ...h, pop: 40 }))).precipChance).toBe(40);
  });
  it('takes the highest chance of rain or snow, and is null when the chance is unknown', () => {
    const hs = hours([...rep('dry', 50, 2), ...rep('snow', 30, 1), ...rep('dry', 50, 3), ...rep('snow', 30, 1)]).map((h) => ({ ...h, snow: null, pop: h.code === 73 ? 20 : 0 }));
    const later = hs.map((h, i) => (i === 6 ? { ...h, pop: 70 } : h));
    expect(tiles(current, hs)).toMatchObject({ precipLabel: 'Snow next 24 h', precipChance: 20 });
    expect(tiles(current, later).precipChance).toBe(70);
    expect(tiles(current, hs.map((h) => ({ ...h, pop: null }))).precipChance).toBeNull();
  });
});
