/** Web Mercator maths for a small slippy map (256 px tiles). Pure, so it is easy to test. */

export const TILE = 256;
export const MIN_ZOOM = 3;
export const MAX_ZOOM = 9;
const MAX_LAT = 85.0511287798;

export interface View {
  lat: number;
  lon: number;
  zoom: number;
}

export interface Size {
  w: number;
  h: number;
}

export interface TileRef {
  z: number;
  x: number;
  y: number;
  /** Where the tile's top-left corner sits in the map box, in px. */
  left: number;
  top: number;
}

export function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z)));
}

export function clampLat(lat: number): number {
  return Math.min(MAX_LAT, Math.max(-MAX_LAT, lat));
}

/** World pixel position of a point at a zoom level. */
export function project(lat: number, lon: number, zoom: number): { x: number; y: number } {
  const scale = TILE * 2 ** zoom;
  const s = Math.sin((clampLat(lat) * Math.PI) / 180);
  return { x: ((lon + 180) / 360) * scale, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale };
}

export function unproject(x: number, y: number, zoom: number): { lat: number; lon: number } {
  const scale = TILE * 2 ** zoom;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  return { lat: clampLat((180 / Math.PI) * Math.atan(Math.sinh(n))), lon: (x / scale) * 360 - 180 };
}

/** Moves the view by a drag of (dx, dy) px: dragging right shows what lies to the left. */
export function pan(view: View, dx: number, dy: number): View {
  const c = project(view.lat, view.lon, view.zoom);
  const max = TILE * 2 ** view.zoom;
  const x = Math.min(max, Math.max(0, c.x - dx));
  const y = Math.min(max, Math.max(0, c.y - dy));
  return { ...view, ...unproject(x, y, view.zoom) };
}

export function zoomBy(view: View, delta: number): View {
  return { ...view, zoom: clampZoom(view.zoom + delta) };
}

export interface Point {
  x: number;
  y: number;
}

/** A pinch scale limited to what the zoom range allows from this view. */
export function clampScale(view: View, scale: number): number {
  return Math.min(2 ** (MAX_ZOOM - view.zoom), Math.max(2 ** (MIN_ZOOM - view.zoom), scale));
}

/**
 * The view after a pinch that began with the fingers centred on `from` and ended centred on `to` (box px): the zoom level
 * nearest the scale, with the place that was under `from` now under `to`.
 */
export function pinchView(view: View, size: Size, from: Point, to: Point, scale: number): View {
  const zoom = clampZoom(view.zoom + Math.log2(clampScale(view, scale)));
  const factor = 2 ** (zoom - view.zoom);
  const c = project(view.lat, view.lon, view.zoom);
  const max = TILE * 2 ** zoom;
  const x = (c.x + from.x - size.w / 2) * factor - (to.x - size.w / 2);
  const y = (c.y + from.y - size.h / 2) * factor - (to.y - size.h / 2);
  return { zoom, ...unproject(Math.min(max, Math.max(0, x)), Math.min(max, Math.max(0, y)), zoom) };
}

/** The tiles that cover a map box centred on the view, with their pixel offsets. Tiles outside the world are skipped. */
export function visibleTiles(view: View, size: Size): TileRef[] {
  const z = clampZoom(view.zoom);
  const n = 2 ** z;
  const c = project(view.lat, view.lon, z);
  const originX = c.x - size.w / 2;
  const originY = c.y - size.h / 2;
  const x0 = Math.floor(originX / TILE);
  const x1 = Math.floor((originX + size.w) / TILE);
  const y0 = Math.floor(originY / TILE);
  const y1 = Math.floor((originY + size.h) / TILE);
  const out: TileRef[] = [];
  for (let y = y0; y <= y1; y++) {
    if (y < 0 || y >= n) continue;
    for (let x = x0; x <= x1; x++) {
      if (x < 0 || x >= n) continue;
      out.push({ z, x, y, left: Math.round(x * TILE - originX), top: Math.round(y * TILE - originY) });
    }
  }
  return out;
}

/** Where a point falls in the map box, in px (it may be outside the box). */
export function toPixel(view: View, size: Size, lat: number, lon: number): { x: number; y: number } {
  const c = project(view.lat, view.lon, view.zoom);
  const p = project(lat, lon, view.zoom);
  return { x: p.x - c.x + size.w / 2, y: p.y - c.y + size.h / 2 };
}

/**
 * The view that shows every point inside a map box of `size`, with `pad` px of room at the edges: centred on the middle of
 * the points, at the highest zoom (no higher than `maxZoom`) where they all fit.
 */
export function fitView(points: readonly { lat: number; lon: number }[], size: Size, pad: number, maxZoom: number): View {
  const first = points[0];
  if (!first) return { lat: 39.5, lon: -98.35, zoom: MIN_ZOOM };
  for (let zoom = clampZoom(maxZoom); zoom >= MIN_ZOOM; zoom--) {
    const xy = points.map((p) => project(p.lat, p.lon, zoom));
    const xs = xy.map((p) => p.x);
    const ys = xy.map((p) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    if (zoom === MIN_ZOOM || (x1 - x0 <= size.w - 2 * pad && y1 - y0 <= size.h - 2 * pad)) {
      return { zoom, ...unproject((x0 + x1) / 2, (y0 + y1) / 2, zoom) };
    }
  }
  return { ...first, zoom: MIN_ZOOM };
}
