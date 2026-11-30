// Rough box around the US including Alaska, Hawaii and Puerto Rico; it is a sanity check, not a border.
export const US_BOUNDS = { minLat: 17.5, maxLat: 72, minLon: -180, maxLon: -64 } as const;

export function isUsLatLon(lat: unknown, lon: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= US_BOUNDS.minLat &&
    lat <= US_BOUNDS.maxLat &&
    lon >= US_BOUNDS.minLon &&
    lon <= US_BOUNDS.maxLon
  );
}

export function isZip(value: string): boolean {
  return /^\d{5}$/.test(value);
}

export const MAX_QUERY = 60;

export type Query = { kind: 'zip' | 'name'; value: string };

/** Classifies what someone typed in the search box; null when it is not searchable (yet). */
export function parseQuery(raw: string): Query | null {
  const value = raw.trim().replace(/\s+/g, ' ');
  if (value.length < 2 || value.length > MAX_QUERY) return null;
  if (isZip(value)) return { kind: 'zip', value };
  if (/^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u.test(value)) return { kind: 'name', value };
  return null;
}
