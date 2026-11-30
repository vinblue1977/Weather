import { describe, expect, it } from 'vitest';

import { isUsLatLon, isZip, parseQuery } from './validate';

describe('isUsLatLon', () => {
  it('accepts places in the US, Alaska, Hawaii and Puerto Rico', () => {
    expect(isUsLatLon(35.78, -78.64)).toBe(true);
    expect(isUsLatLon(61.2, -149.9)).toBe(true);
    expect(isUsLatLon(21.3, -157.8)).toBe(true);
    expect(isUsLatLon(18.4, -66.1)).toBe(true);
  });
  it('accepts the Virgin Islands, Guam, the Aleutians and cities near the northern border', () => {
    expect(isUsLatLon(18.34, -64.93)).toBe(true); // St. Thomas
    expect(isUsLatLon(13.44, 144.79)).toBe(true); // Guam
    expect(isUsLatLon(52.9, 173.0)).toBe(true); // Attu, western Aleutians
    expect(isUsLatLon(42.89, -78.88)).toBe(true); // Buffalo
    expect(isUsLatLon(42.33, -83.05)).toBe(true); // Detroit
    expect(isUsLatLon(47.6, -122.33)).toBe(true); // Seattle
    expect(isUsLatLon(25.76, -80.19)).toBe(true); // Miami
    expect(isUsLatLon(44.8, -68.8)).toBe(true); // Bangor
  });
  it('rejects Toronto, Mexico City and other non-US places', () => {
    expect(isUsLatLon(43.65, -79.38)).toBe(false); // Toronto
    expect(isUsLatLon(19.43, -99.13)).toBe(false); // Mexico City
    expect(isUsLatLon(51.05, -114.07)).toBe(false); // Calgary
    expect(isUsLatLon(23.1, -82.4)).toBe(false); // Havana
    expect(isUsLatLon(35.7, 139.7)).toBe(false); // Tokyo
  });
  it('accepts Anchorage, Honolulu and San Juan', () => {
    expect(isUsLatLon(61.22, -149.9)).toBe(true);
    expect(isUsLatLon(21.31, -157.86)).toBe(true);
    expect(isUsLatLon(18.47, -66.11)).toBe(true);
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
