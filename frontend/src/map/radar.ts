/**
 * Radar tile sources, both free and keyless:
 * - Radar: NOAA/NWS MRMS base reflectivity from the time-enabled WMS at mapservices.weather.noaa.gov (US government
 *   data, public domain, covers the US and keeps about two hours of history).
 * - Base map: CARTO "Dark Matter" raster tiles (OpenStreetMap data), which suit the dark theme.
 * Their hosts, plus the `blob:` scheme for recoloured radar tiles, are all the CSP img-src allows (infra/web.py IMG_HOSTS); change them together.
 * The attribution credits the sources without implying that NOAA endorses this app.
 */

export const RADAR_HOST = 'https://mapservices.weather.noaa.gov';
export const BASE_HOST = 'https://basemaps.cartocdn.com';
export const ATTRIBUTION = 'Radar and warnings: NOAA/NWS · Map © OpenStreetMap contributors, © CARTO';

const WMS_PATH = '/eventdriven/services/radar/radar_base_reflectivity_time/ImageServer/WMSServer';
const WORLD = 20037508.342789244; // half the width of the Web Mercator world, in metres

export const STEP_MIN = 5;
export const FRAME_COUNT = 12; // the latest image, then 5 to 55 minutes before it
/** The newest image trails the clock by up to ~20 minutes; asking for a time later than it is an error. */
export const LAG_MIN = 20;

/** Minutes before the latest image for each frame, oldest first: [55, 50, ..., 0]. */
export function frameOffsets(): number[] {
  return Array.from({ length: FRAME_COUNT }, (_, i) => (FRAME_COUNT - 1 - i) * STEP_MIN);
}

/** The instant a past frame shows (ISO, whole seconds); null for the latest frame, which needs no time. */
export function frameTime(nowMs: number, offsetMin: number): string | null {
  if (offsetMin <= 0) return null;
  const step = STEP_MIN * 60_000;
  const t = Math.floor((nowMs - LAG_MIN * 60_000) / step) * step - offsetMin * 60_000;
  return new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** The Web Mercator bounding box of one XYZ tile: "minx,miny,maxx,maxy" in metres. */
function tileBbox(z: number, x: number, y: number): string {
  const size = (2 * WORLD) / 2 ** z;
  const minx = -WORLD + x * size;
  const maxy = WORLD - y * size;
  return [minx, maxy - size, minx + size, maxy].map((n) => n.toFixed(2)).join(',');
}

/** One 256 px XYZ tile as a WMS GetMap request in Web Mercator. */
export function radarUrl(time: string | null, z: number, x: number, y: number): string {
  const bbox = tileBbox(z, x, y);
  const params = new URLSearchParams({
    service: 'WMS',
    version: '1.3.0',
    request: 'GetMap',
    layers: 'radar_base_reflectivity_time',
    styles: '',
    format: 'image/png',
    transparent: 'true',
    crs: 'EPSG:3857',
    width: '256',
    height: '256',
    bbox,
  });
  if (time) params.set('time', time);
  return `${RADAR_HOST}${WMS_PATH}?${params.toString()}`;
}

const ALERTS_PATH = '/eventdriven/rest/services/WWA/watch_warn_adv/MapServer/export';

/**
 * One 256 px tile of the NWS warnings, watches and advisories map (same host as the radar, US government data, drawn in NWS's own
 * colours). `stamp` changes every few minutes so the browser asks again instead of reusing an old tile.
 */
export function alertsUrl(z: number, x: number, y: number, stamp: number): string {
  const params = new URLSearchParams({
    bbox: tileBbox(z, x, y),
    bboxSR: '3857',
    imageSR: '3857',
    size: '256,256',
    format: 'png32',
    transparent: 'true',
    f: 'image',
    layers: 'show:1', // layer 1 "WatchesWarnings" (0 is "CurrentWarnings"), as listed by the service's ?f=json
    _: String(stamp),
  });
  return `${RADAR_HOST}${ALERTS_PATH}?${params.toString()}`;
}

/** Dark Matter tile; CARTO's API key (optional, set at build time) goes in the `key` query parameter. */
export function baseUrl(z: number, x: number, y: number, key?: string): string {
  const url = `${BASE_HOST}/dark_all/${z}/${x}/${y}.png`;
  return key ? `${url}?key=${encodeURIComponent(key)}` : url;
}

/** "Latest radar" or "35 min earlier · 3:35 PM" (the clock time is when the image was valid, near enough). */
export function frameLabel(nowMs: number, offsetMin: number, locale?: string): string {
  if (offsetMin <= 0) return 'Latest radar';
  const iso = frameTime(nowMs, offsetMin);
  const clock = new Date(iso ?? nowMs).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  return `${offsetMin} min earlier · ${clock}`;
}

/** Rough bounding boxes of the MRMS radar coverage: CONUS, Alaska, Hawaii, Puerto Rico and the Virgin Islands, Guam. */
const COVERAGE: { south: number; north: number; west: number; east: number }[] = [
  { south: 24, north: 50, west: -125, east: -66 },
  { south: 51, north: 72, west: -170, east: -129 },
  { south: 18, north: 23, west: -161, east: -154 },
  { south: 17, north: 19, west: -68, east: -64 },
  { south: 13, north: 14, west: 144, east: 145.5 },
];

/** True when radar exists for a point (rough boxes, so the edges are generous rather than exact). */
export function inRadarCoverage(lat: number, lon: number): boolean {
  return COVERAGE.some((b) => lat >= b.south && lat <= b.north && lon >= b.west && lon <= b.east);
}

/** How old the frame times may get before they are recomputed (the radar updates about every 5 minutes). */
export const REFRESH_MS = STEP_MIN * 60_000;

export function needsRefresh(lastMs: number, nowMs: number): boolean {
  return nowMs - lastMs >= REFRESH_MS;
}

export type RadarStatus = 'loading' | 'ready' | 'partial' | 'error' | 'offline' | 'uncovered';

/** What to tell the user, from how many radar tiles loaded or failed out of those on screen. */
export function radarStatus(o: { online: boolean; loaded: number; failed: number; total: number; covered?: boolean }): RadarStatus {
  if (o.covered === false) return 'uncovered';
  if (!o.online) return 'offline';
  if (o.total === 0) return 'loading';
  if (o.failed >= o.total) return 'error';
  if (o.loaded + o.failed < o.total) return 'loading';
  return o.failed > 0 ? 'partial' : 'ready';
}

export const STATUS_TEXT: Record<Exclude<RadarStatus, 'ready'>, string> = {
  loading: 'Loading radar…',
  partial: 'Some radar tiles did not load.',
  error: 'Radar is unavailable right now.',
  offline: "You're offline. Radar needs a connection.",
  uncovered: 'Radar covers the United States only.',
};
