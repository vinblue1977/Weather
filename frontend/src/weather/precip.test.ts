import { describe, expect, it } from 'vitest';

import { hourAmount, precipMode, precipStart, precipSummary } from './summary';
import type { Hour } from './types';

/** A full day of dry hours (2026-12-18), with overrides by hour number. */
function day(over: Record<number, Partial<Hour>> = {}): Hour[] {
  return Array.from({ length: 24 }, (_, i) => ({
    time: `2026-12-18T${String(i).padStart(2, '0')}:00`,
    temp: 28, feels: 24, pop: 0, rain: 0, snow: 0, wind: 8, gust: 12, dir: 300, code: 3, humidity: 70, dew: 20,
    ...over[i],
  }));
}

const snowy = (inches: number | null): Partial<Hour> => ({ snow: inches, pop: 70, code: 73 });

describe('hourAmount', () => {
  it('prefers snow, falls back to rain, and is 0 when unknown', () => {
    const h = (over: Partial<Hour>) => day({ 0: over })[0] as Hour;
    expect(hourAmount(h({ snow: 0.3, rain: 0.1 }))).toBe(0.3);
    expect(hourAmount(h({ snow: 0, rain: 0.1 }))).toBe(0.1);
    expect(hourAmount(h({ snow: null, rain: null }))).toBe(0);
  });
});

describe('precipMode', () => {
  it('is amount when an hour is wet, chance when only the chance is high, else null', () => {
    expect(precipMode(day({ 5: snowy(0.2) }))).toBe('amount');
    expect(precipMode(day({ 5: { pop: 64 } }))).toBe('chance');
    expect(precipMode(day({ 5: { pop: 19 } }))).toBeNull();
    expect(precipMode(day())).toBeNull();
  });
});

describe('precipStart', () => {
  it('is one hour before the first wet hour, never negative', () => {
    expect(precipStart(day({ 15: snowy(0.2) }))).toBe(14);
    expect(precipStart(day({ 0: snowy(0.2) }))).toBe(0);
    expect(precipStart(day())).toBe(0);
  });
  it('follows the chance in chance mode', () => {
    expect(precipStart(day({ 9: { pop: 50 } }))).toBe(8);
  });
});

describe('precipSummary', () => {
  it('names the kind, the span and the total', () => {
    const hs = day({ 2: snowy(0.5), 3: snowy(1), 4: snowy(0.5), 10: snowy(1.1) });
    expect(precipSummary(hs)).toBe('Snow 2 AM – 11 AM · 3.1 in total');
  });
  it('ends at 12 AM when the last wet hour is 11 PM', () => {
    expect(precipSummary(day({ 22: snowy(0.2), 23: snowy(0.2) }))).toBe('Snow 10 PM – 12 AM · 0.4 in total');
  });
  it('splits the totals when snow and rain both fall', () => {
    const hs = day({ 6: snowy(0.4), 9: { rain: 0.2, pop: 80, code: 63, temp: 36 } });
    expect(precipSummary(hs)).toBe('Snow and rain 6 AM – 10 AM · 0.4 in snow, 0.2 in rain total');
  });
  it('leaves the total out when the amounts are unknown', () => {
    expect(precipSummary(day({ 7: snowy(null), 8: snowy(null) }))).toBe('Snow 7 AM – 9 AM');
  });
  it('reports rain', () => {
    expect(precipSummary(day({ 13: { rain: 0.12, pop: 90, code: 63 } }))).toBe('Rain 1 PM – 2 PM · 0.1 in total');
  });
  it('reports the peak chance when nothing is measured, and nothing on a dry day', () => {
    expect(precipSummary(day({ 8: { pop: 64 }, 9: { pop: 40 } }))).toBe('Up to 64% chance around 8 AM');
    expect(precipSummary(day())).toBeNull();
  });
});
