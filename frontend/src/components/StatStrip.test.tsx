// @vitest-environment jsdom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, expect, it } from 'vitest';

import { humidityOutlook, rainOutlook, snowOutlook, windOutlook } from '../weather/outlook';
import { tiles } from '../weather/summary';
import type { Current, Hour } from '../weather/types';
import { StatStrip } from './StatStrip';

const hour = (i: number, extra: Partial<Hour> = {}): Hour => ({
  time: `2026-11-30T${String(i).padStart(2, '0')}:00`,
  temp: 50,
  feels: 50,
  pop: 0,
  rain: 0,
  snow: 0,
  wind: 5,
  gust: 10,
  dir: 0,
  code: 0,
  humidity: 50,
  dew: 40,
  ...extra,
});

const current: Current = { time: '2026-11-30T00:00', temp: 50, feels: 50, humidity: 69, code: 0, isDay: true, wind: 5, gust: 10, dir: 0 };

const day = (change: (i: number) => Partial<Hour> = () => ({})) => Array.from({ length: 24 }, (_, i) => hour(i, change(i)));

describe('StatStrip', () => {
  it('opens Rain or Wind below the tiles, one at a time, and closes on a second tap', () => {
    const hours = day();
    const box = document.createElement('div');
    act(() => {
      render(<StatStrip tiles={tiles(current, hours)} hours={hours} current={current} />, box);
    });
    const [rain, wind] = [...box.querySelectorAll<HTMLButtonElement>('button.stat')];
    const region = () => box.querySelector('[role="region"]');
    expect(box.querySelectorAll('button')).toHaveLength(3);
    expect(region()).toBeNull();

    act(() => rain?.click());
    expect(region()?.getAttribute('aria-label')).toBe('Rain details');
    expect(region()?.querySelector('a')?.getAttribute('href')).toBe('#/map');

    act(() => wind?.click());
    expect(region()?.getAttribute('aria-label')).toBe('Wind details');
    expect(rain?.getAttribute('aria-expanded')).toBe('false');
    expect(region()?.querySelector('a')?.getAttribute('href')).toBe('#/map?layer=wind');

    act(() => wind?.click());
    expect(region()).toBeNull();
  });

  it('opens Humidity without a Map link and Snow with the radar link', () => {
    const hours = day((i) => (i === 5 ? { snow: 0.3 } : {}));
    const box = document.createElement('div');
    act(() => {
      render(<StatStrip tiles={tiles(current, hours)} hours={hours} current={current} />, box);
    });
    const [, , humidity, snow] = [...box.querySelectorAll<HTMLButtonElement>('button.stat')];
    const region = () => box.querySelector('[role="region"]');

    act(() => humidity?.click());
    expect(region()?.getAttribute('aria-label')).toBe('Humidity details');
    expect(region()?.querySelector('a')).toBeNull();
    expect([...(region()?.querySelectorAll('.dews span') ?? [])].map((s) => s.textContent)).toEqual(['40°', '40°', '40°', '40°']);
    expect(region()?.textContent).toContain('Dew point range40°');

    act(() => snow?.click());
    expect(region()?.getAttribute('aria-label')).toBe('Snow details');
    expect(region()?.querySelector('a')?.getAttribute('href')).toBe('#/map');
    expect(region()?.textContent).toContain('tallest bar 0.3 in');
    expect(region()?.textContent).toContain('Snow starts5 AM');
  });

  it('closes the Snow card when a refresh drops the snow, and leaves it closed when the snow returns', () => {
    const snowing = day((i) => (i === 5 ? { snow: 0.3 } : {}));
    const box = document.createElement('div');
    const show = (hours: Hour[]) =>
      act(() => {
        render(<StatStrip tiles={tiles(current, hours)} hours={hours} current={current} />, box);
      });
    show(snowing);
    act(() => box.querySelectorAll<HTMLButtonElement>('button.stat')[3]?.click());
    expect(box.querySelector('[role="region"]')).not.toBeNull();

    // The NWS backup sends no snow amounts.
    show(day(() => ({ snow: null })));
    expect(box.querySelectorAll('button')).toHaveLength(3);
    expect(box.querySelector('[role="region"]')).toBeNull();

    show(snowing);
    expect(box.querySelector('[role="region"]')).toBeNull();
  });
});

describe('humidityOutlook', () => {
  const damp = { temp: 36, dew: 33, humidity: 90 };
  const dry = { temp: 32, dew: 12, humidity: 45 };
  const now: Current = { ...current, temp: 36, humidity: 89 };

  it('names the change to dry air, with the hour it happens', () => {
    const o = humidityOutlook(day((i) => (i < 15 ? damp : dry)), now);
    expect(o.title).toBe('Damp now, dry air by 3 PM');
    expect(o.comfort).toBe('The air is nearly saturated, so wet things dry slowly.');
    expect(o.most?.time).toBe('2026-11-30T01:00');
    expect(o.least?.time).toBe('2026-11-30T15:00');
    expect(o.dewRange).toEqual({ min: 12, max: 33 });
    // "Now" is the reading on the tile, not the hour's forecast.
    expect(o.hours[0]?.humidity).toBe(89);
  });

  it('judges "now" from the current reading alone, as the tile does', () => {
    // The hour's forecast says saturated; the reading says 36 degrees and 55%.
    const hours = day(() => damp);
    const reading = { ...current, temp: 36, humidity: 55 };
    const o = humidityOutlook(hours, reading);
    expect(o.comfort).toBe('Dry air can leave skin and lips feeling dry.');
    expect(Math.round(o.hours[0]?.dew ?? 0)).toBe(21);
    expect(tiles(reading, hours).dew).toBe(21);
    // Without a current humidity, the whole of "now" comes from the hour.
    const forecast = humidityOutlook(hours, { ...current, temp: 60, humidity: null });
    expect(forecast.comfort).toBe('The air is nearly saturated, so wet things dry slowly.');
    expect(tiles({ ...current, humidity: null }, hours).dew).toBe(33);
  });

  it('calls the current reading "Now" in the stats', () => {
    const hours = day(() => damp);
    const box = document.createElement('div');
    const reading = { ...current, temp: 36, humidity: 99 };
    act(() => {
      render(<StatStrip tiles={tiles(reading, hours)} hours={hours} current={reading} />, box);
    });
    act(() => box.querySelectorAll<HTMLButtonElement>('button.stat')[2]?.click());
    expect(box.textContent).toContain('Most humidNow · 99%');
    expect(box.textContent).toContain('Least humid1 AM · 90%');
  });

  it('does not announce a change that does not last', () => {
    expect(humidityOutlook(day((i) => (i === 4 || i === 23 ? dry : damp)), now).title).toBe('Damp now');
    expect(humidityOutlook(day(() => damp), now).title).toBe('Damp for the next 24 hours');
  });

  it('judges the air from temperature and dew point', () => {
    const air = (temp: number, dew: number) => humidityOutlook(day(() => ({ temp, dew })), { ...current, temp, humidity: null }).title.replace(' for the next 24 hours', '');
    expect(air(80, 65)).toBe('Muggy');
    expect(air(55, 50)).toBe('Damp');
    expect(air(56, 50)).toBe('Moderate moisture');
    expect(air(94, 64)).toBe('Moderate moisture');
    expect(air(80, 50)).toBe('Moderate moisture');
    expect(air(79, 49)).toBe('Dry air');
    expect(air(45, 30)).toBe('Dry air');
    expect(air(44, 30)).toBe('Moderate moisture');
  });

  it('makes no comfort claim without a dew point, and shows nothing it does not have', () => {
    const o = humidityOutlook(day(() => ({ dew: null })), { ...current, humidity: null });
    expect(o.title).toBe('Humidity up to 50%');
    expect(o.comfort).toBeNull();
    expect(o.dewRange).toBeNull();
    const none = humidityOutlook(day(() => ({ dew: null, humidity: null })), { ...current, humidity: null });
    expect(none.title).toBe('No humidity forecast to show');
    expect(none.most).toBeNull();
    expect(none.least).toBeNull();
  });
});

describe('snowOutlook', () => {
  it('says when later snow starts and stops, and which hour is snowiest', () => {
    const s = snowOutlook(day((i) => (i >= 5 && i < 9 ? { snow: i === 7 ? 0.6 : 0.2 } : {})), 1.2);
    expect(s.title).toBe('Snow from 5 AM until 9 AM');
    expect(s.change).toEqual({ label: 'Snow starts', time: '2026-11-30T05:00' });
    expect(s.snowiest?.time).toBe('2026-11-30T07:00');
  });

  it('says when current snow ends, and that more follows', () => {
    const s = snowOutlook(day((i) => (i < 2 || i === 10 ? { snow: 0.2 } : {})), 0.6);
    expect(s.title).toBe('Snow until 2 AM, more later');
    expect(s.change?.label).toBe('Snow ends');
  });

  it('gives no end time to snow that lasts past the 24 hours shown', () => {
    const long = (from: number) => snowOutlook(Array.from({ length: 48 }, (_, i) => hour(i % 24, i >= from ? { snow: 0.1 } : {})), 1);
    expect(long(0).title).toBe('Snow all day');
    expect(long(0).change).toBeNull();
    expect(long(20).title).toBe('Snow from 8 PM');
  });

  it('calls it a trace only when the total is tiny, and draws the bars either way', () => {
    const show = (snow: number) => {
      const hours = day(() => ({ snow }));
      const box = document.createElement('div');
      act(() => {
        render(<StatStrip tiles={tiles(current, hours)} hours={hours} current={current} />, box);
      });
      act(() => box.querySelectorAll<HTMLButtonElement>('button.stat')[3]?.click());
      return box;
    };
    const light = show(0.007);
    expect(light.querySelector('.otitle')?.textContent).toBe('Light snow expected');
    expect(light.querySelectorAll('button.stat')[3]?.textContent).toContain('Light');
    expect(light.querySelector<HTMLElement>('.bar.flake')?.style.height).toBe('100%');
    expect(light.textContent).toContain('tallest bar under 0.01 in');
    // No hour counts as snowy, so none is named.
    expect(light.textContent).toContain('Snowiest hour–');

    const trace = show(0.002);
    expect(trace.querySelector('.otitle')?.textContent).toBe('Only a trace of snow forecast');
    expect(trace.querySelectorAll('button.stat')[3]?.textContent).toContain('Trace');
    expect(trace.querySelector<HTMLElement>('.bar.flake')?.style.height).toBe('100%');
  });
});

describe('rainOutlook', () => {
  it('says when the current rain ends and which hour is wettest', () => {
    const r = rainOutlook(day((i) => (i < 3 ? { pop: 90, rain: i === 1 ? 0.2 : 0.05 } : {})));
    expect(r.title).toBe('Rain until 3 AM');
    expect(r.change).toEqual({ label: 'Rain ends', time: '2026-11-30T03:00' });
    expect(r.wettest?.time).toBe('2026-11-30T01:00');
  });

  it('says when later rain starts', () => {
    const r = rainOutlook(day((i) => (i === 5 ? { pop: 60, rain: 0.1 } : {})));
    expect(r.title).toBe('Rain from 5 AM');
    expect(r.change?.label).toBe('Rain starts');
  });

  it('names the snow when only snow is coming', () => {
    expect(rainOutlook(day((i) => (i === 4 ? { pop: 80, snow: 0.3 } : {}))).title).toBe('Snow from 4 AM');
  });

  it('gives no end time to rain that lasts past the 24 hours shown', () => {
    const hours = Array.from({ length: 48 }, (_, i) => hour(i % 24, { pop: 90, rain: 0.1 }));
    const r = rainOutlook(hours);
    expect(r.title).toBe('Rain all day');
    expect(r.change).toBeNull();
  });

  it('does not call a chance of rain dry, and does not call unknown data dry', () => {
    expect(rainOutlook(day(() => ({ pop: 40 }))).title).toBe('Rain possible, up to 40% chance');
    expect(rainOutlook(day()).title).toBe('No rain expected');
    expect(rainOutlook(day(() => ({ pop: null, rain: null }))).title).toBe('No rain forecast to show');
  });
});

describe('windOutlook', () => {
  it("counts the current reading, so it never shows less than the tile", () => {
    const w = windOutlook(day(), { ...current, gust: 42 });
    expect(w.title).toBe('Gusts up to 42 mph now');
    expect(w.gust).toBe(42);
  });

  it('names the top gust, its hour and the direction of the strongest wind', () => {
    const w = windOutlook(day((i) => (i === 7 ? { wind: 18, gust: 31, dir: 315 } : {})), current);
    expect(w.title).toBe('Gusts up to 31 mph around 7 AM');
    expect(w.from).toBe('NW');
    expect(w.scale).toBe(31);
  });

  it('falls back to wind speed without gusts, and says so when there is neither', () => {
    expect(windOutlook(day(() => ({ gust: null })), { ...current, gust: null }).title).toBe('Wind up to 5 mph now');
    expect(windOutlook(day(() => ({ wind: null, gust: null })), { ...current, wind: null, gust: null }).title).toBe('No wind forecast to show');
  });
});
