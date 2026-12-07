// @vitest-environment jsdom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, expect, it } from 'vitest';

import { rainOutlook, windOutlook } from '../weather/outlook';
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

const current: Current = { time: '2026-11-30T00:00', temp: 50, feels: 50, humidity: 50, code: 0, isDay: true, wind: 5, gust: 10, dir: 0 };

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
    expect(box.querySelectorAll('button')).toHaveLength(2);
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
