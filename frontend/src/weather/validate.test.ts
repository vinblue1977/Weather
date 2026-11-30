import { describe, expect, it } from 'vitest';

import { isUsLatLon, isZip, parseQuery } from './validate';

describe('isUsLatLon', () => {
  it('accepts places in the US, Alaska, Hawaii and Puerto Rico', () => {
    expect(isUsLatLon(35.78, -78.64)).toBe(true);
    expect(isUsLatLon(61.2, -149.9)).toBe(true);
    expect(isUsLatLon(21.3, -157.8)).toBe(true);
    expect(isUsLatLon(18.4, -66.1)).toBe(true);
  });
  it('rejects places elsewhere and bad values', () => {
    expect(isUsLatLon(51.5, -0.12)).toBe(false);
    expect(isUsLatLon(-33.9, 151.2)).toBe(false);
    expect(isUsLatLon(Number.NaN, -78)).toBe(false);
    expect(isUsLatLon('35', '-78')).toBe(false);
    expect(isUsLatLon(Infinity, -78)).toBe(false);
  });
});

describe('isZip and parseQuery', () => {
  it('needs exactly five digits for a ZIP', () => {
    expect(isZip('27601')).toBe(true);
    expect(isZip('2760')).toBe(false);
    expect(isZip('276011')).toBe(false);
    expect(isZip('2760a')).toBe(false);
    expect(isZip('27601\n')).toBe(false);
  });
  it('classifies searches and cleans spaces', () => {
    expect(parseQuery(' 27601 ')).toEqual({ kind: 'zip', value: '27601' });
    expect(parseQuery('  St.   Louis ')).toEqual({ kind: 'name', value: 'St. Louis' });
    expect(parseQuery("O'Fallon")).toEqual({ kind: 'name', value: "O'Fallon" });
    expect(parseQuery('Cañon City')).toEqual({ kind: 'name', value: 'Cañon City' });
  });
  it('refuses short, long, numeric and odd input', () => {
    expect(parseQuery('R')).toBeNull();
    expect(parseQuery('')).toBeNull();
    expect(parseQuery('x'.repeat(61))).toBeNull();
    expect(parseQuery('2760')).toBeNull();
    expect(parseQuery('<script>')).toBeNull();
    expect(parseQuery('Raleigh&count=1000')).toBeNull();
  });
});
