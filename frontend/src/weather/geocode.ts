import { getJson, isRecord } from './http';
import { stateAbbr } from './states';
import { WeatherError, type Fetcher, type Place } from './types';
import { isUsLatLon, isZip, parseQuery } from './validate';

const GEO = 'https://geocoding-api.open-meteo.com/v1/search';
const ZIP = 'https://api.zippopotam.us/us/';

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim().slice(0, 80) : '';
}

export function parseGeocoding(json: unknown): Place[] {
  if (!isRecord(json)) throw new WeatherError('bad-response');
  if (json.results === undefined) return []; // Open-Meteo omits `results` when nothing matches.
  if (!Array.isArray(json.results)) throw new WeatherError('bad-response');
  const out: Place[] = [];
  for (const r of json.results as unknown[]) {
    if (!isRecord(r) || r.country_code !== 'US') continue;
    const name = text(r.name);
    if (!name || !isUsLatLon(r.latitude, r.longitude)) continue;
    const stateName = text(r.admin1);
    out.push({
      name,
      state: stateAbbr(stateName),
      stateName,
      county: text(r.admin2),
      lat: round4(r.latitude as number),
      lon: round4(r.longitude as number),
    });
  }
  return out;
}

export function parseZip(json: unknown): Place[] {
  if (!isRecord(json) || !Array.isArray(json.places)) throw new WeatherError('bad-response');
  const out: Place[] = [];
  for (const p of json.places as unknown[]) {
    if (!isRecord(p)) continue;
    const lat = Number(p.latitude);
    const lon = Number(p.longitude);
    const name = text(p['place name']);
    if (!name || !isUsLatLon(lat, lon)) continue;
    const stateName = text(p.state);
    out.push({ name, state: text(p['state abbreviation']) || stateAbbr(stateName), stateName, county: '', lat: round4(lat), lon: round4(lon) });
  }
  return out;
}

export function buildGeocodingUrl(name: string): string {
  const q = new URLSearchParams({ name, count: '10', language: 'en', countryCode: 'US', format: 'json' });
  return `${GEO}?${q.toString()}`;
}

export function buildZipUrl(zip: string): string {
  if (!isZip(zip)) throw new WeatherError('invalid-input');
  return `${ZIP}${zip}`;
}

/** Search by city name or 5-digit ZIP. Returns [] for input that is not searchable. */
export async function searchPlaces(fetcher: Fetcher, raw: string, signal?: AbortSignal): Promise<Place[]> {
  const query = parseQuery(raw);
  if (!query) return [];
  if (query.kind === 'zip') {
    try {
      return parseZip(await getJson(fetcher, buildZipUrl(query.value), signal));
    } catch (e) {
      // Unknown ZIPs come back as 404, which getJson reports as not-found: show "no results".
      if (e instanceof WeatherError && e.code === 'not-found') return [];
      throw e;
    }
  }
  return parseGeocoding(await getJson(fetcher, buildGeocodingUrl(query.value), signal));
}
