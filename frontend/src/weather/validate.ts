interface Box {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

/**
 * Boxes around the US and its territories (lat/lon in degrees). They are coarse on purpose: a small
 * overlap with Canada and Mexico near the border is accepted, because NWS simply returns no alerts for
 * non-US points. Southern Ontario and Mexico proper are excluded.
 *
 * Contiguous US, as bands so the Canadian border can step north to south:
 *   lon -125 to -89:  lat 24.4 to 49.5   (west coast to Minnesota)
 *   lon  -89 to -83:  lat 24.4 to 48.3   (Upper Peninsula, Isle Royale)
 *   lon  -83 to -79:  lat 24.4 to 42.6   (Detroit, Cleveland, Erie; excludes Toronto)
 *   lon  -79 to -66.9: lat 24.4 to 47.5  (Buffalo to Maine; includes Montreal-side overlap)
 * Alaska: lat 51 to 71.6, lon -180 to -129.9, plus the western Aleutians across the date line (lat 51 to 55, lon 172 to 180).
 * Hawaii: lat 18.8 to 22.4, lon -160.6 to -154.7.
 * Puerto Rico: lat 17.8 to 18.6, lon -67.5 to -65.1.   US Virgin Islands: lat 17.6 to 18.5, lon -65.1 to -64.5.
 * Guam and Northern Mariana Islands: lat 13.2 to 20.6, lon 144.5 to 146.2.
 */
export const US_BOXES: readonly Box[] = [
  { minLat: 24.4, maxLat: 49.5, minLon: -125, maxLon: -89 },
  { minLat: 24.4, maxLat: 48.3, minLon: -89, maxLon: -83 },
  { minLat: 24.4, maxLat: 42.6, minLon: -83, maxLon: -79 },
  { minLat: 24.4, maxLat: 47.5, minLon: -79, maxLon: -66.9 },
  { minLat: 51, maxLat: 71.6, minLon: -180, maxLon: -129.9 },
  { minLat: 51, maxLat: 55, minLon: 172, maxLon: 180 },
  { minLat: 18.8, maxLat: 22.4, minLon: -160.6, maxLon: -154.7 },
  { minLat: 17.8, maxLat: 18.6, minLon: -67.5, maxLon: -65.1 },
  { minLat: 17.6, maxLat: 18.5, minLon: -65.1, maxLon: -64.5 },
  { minLat: 13.2, maxLat: 20.6, minLon: 144.5, maxLon: 146.2 },
];

export function isUsLatLon(lat: unknown, lon: unknown): boolean {
  if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  return US_BOXES.some((b) => lat >= b.minLat && lat <= b.maxLat && lon >= b.minLon && lon <= b.maxLon);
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
