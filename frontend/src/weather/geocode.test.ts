import { describe, expect, it, vi } from 'vitest';

import { buildGeocodingUrl, buildZipUrl, parseGeocoding, parseZip, searchPlaces } from './geocode';
import { WeatherError, type Fetcher } from './types';

const ok = (body: unknown): Fetcher => vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
const status = (code: number): Fetcher => vi.fn(async () => new Response('{}', { status: code }));

const raleigh = { name: 'Raleigh', latitude: 35.7721, longitude: -78.63861, country_code: 'US', admin1: 'North Carolina', admin2: 'Wake County' };

describe('parseGeocoding', () => {
  it('keeps US results with state abbreviation and county', () => {
    const out = parseGeocoding({ results: [raleigh, { ...raleigh, name: 'Raleigh', country_code: 'GB' }] });
    expect(out).toEqual([{ name: 'Raleigh', state: 'NC', stateName: 'North Carolina', county: 'Wake County', lat: 35.7721, lon: -78.6386 }]);
  });
  it('treats a missing results field as no matches', () => {
    expect(parseGeocoding({ generationtime_ms: 1 })).toEqual([]);
  });
  it('skips entries with bad coordinates or names', () => {
    expect(parseGeocoding({ results: [{ ...raleigh, latitude: 'x' }, { ...raleigh, name: '' }, { ...raleigh, longitude: 10 }] })).toEqual([]);
  });
  it('rejects the wrong shape', () => {
    expect(() => parseGeocoding(null)).toThrow(WeatherError);
    expect(() => parseGeocoding({ results: 'x' })).toThrow(WeatherError);
  });
});

describe('parseZip', () => {
  it('reads string coordinates', () => {
    const json = { places: [{ 'place name': 'Raleigh', longitude: '-78.6324', latitude: '35.7727', state: 'North Carolina', 'state abbreviation': 'NC' }] };
    expect(parseZip(json)).toEqual([{ name: 'Raleigh', state: 'NC', stateName: 'North Carolina', county: '', lat: 35.7727, lon: -78.6324 }]);
  });
  it('drops places outside the US box', () => {
    expect(parseZip({ places: [{ 'place name': 'X', longitude: '10', latitude: '10', state: 'S', 'state abbreviation': 'S' }] })).toEqual([]);
  });
  it('rejects the wrong shape', () => {
    expect(() => parseZip({})).toThrow(WeatherError);
  });
});

describe('searchPlaces', () => {
  it('queries geocoding for names, limited to the US', async () => {
    const f = ok({ results: [raleigh] });
    const out = await searchPlaces(f, 'Ral');
    expect(out).toHaveLength(1);
    const url = new URL((f as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as string);
    expect(url.host).toBe('geocoding-api.open-meteo.com');
    expect(url.searchParams.get('name')).toBe('Ral');
    expect(url.searchParams.get('countryCode')).toBe('US');
  });
  it('queries zippopotam for ZIP codes', async () => {
    const f = ok({ places: [{ 'place name': 'Raleigh', longitude: '-78.6', latitude: '35.7', state: 'North Carolina', 'state abbreviation': 'NC' }] });
    expect(await searchPlaces(f, '27601')).toHaveLength(1);
    expect((f as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toBe('https://api.zippopotam.us/us/27601');
  });
  it('returns nothing and does not fetch for unsearchable input', async () => {
    const f = ok({});
    expect(await searchPlaces(f, 'a')).toEqual([]);
    expect(await searchPlaces(f, '123')).toEqual([]);
    expect(f).not.toHaveBeenCalled();
  });
  it('treats an unknown ZIP (404) as no results', async () => {
    expect(await searchPlaces(status(404), '00000')).toEqual([]);
  });
  it('reports server errors and network failures as safe errors', async () => {
    await expect(searchPlaces(status(500), 'Raleigh')).rejects.toMatchObject({ code: 'bad-response' });
    await expect(searchPlaces(status(500), '27601')).rejects.toMatchObject({ code: 'bad-response' });
    const down: Fetcher = async () => {
      throw new TypeError('secret internal detail');
    };
    await expect(searchPlaces(down, 'Raleigh')).rejects.toMatchObject({ code: 'network', message: 'network' });
  });
  it('reports aborted searches', async () => {
    const ctl = new AbortController();
    ctl.abort();
    const f: Fetcher = async () => {
      throw new DOMException('aborted', 'AbortError');
    };
    await expect(searchPlaces(f, 'Raleigh', ctl.signal)).rejects.toMatchObject({ code: 'aborted' });
  });
  it('rejects a non-JSON body', async () => {
    const f: Fetcher = async () => new Response('<html>', { status: 200 });
    await expect(searchPlaces(f, 'Raleigh')).rejects.toMatchObject({ code: 'bad-response' });
  });
});

describe('url builders', () => {
  it('encodes the name and refuses bad ZIPs', () => {
    expect(buildGeocodingUrl('St. Louis & co')).toContain('name=St.+Louis+%26+co');
    expect(() => buildZipUrl('27601/../x')).toThrow(WeatherError);
  });
});
