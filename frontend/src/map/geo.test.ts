import { describe, expect, it } from 'vitest';

import { clampZoom, MAX_ZOOM, MIN_ZOOM, pan, project, toPixel, unproject, visibleTiles, zoomBy, pinchView, fitView } from './geo';

describe('project', () => {
  it('round-trips and puts (0,0) at the world centre', () => {
    const c = project(0, 0, 2);
    expect(c.x).toBeCloseTo(512);
    expect(c.y).toBeCloseTo(512);
    const p = project(35.78, -78.64, 7);
    const back = unproject(p.x, p.y, 7);
    expect(back.lat).toBeCloseTo(35.78, 6);
    expect(back.lon).toBeCloseTo(-78.64, 6);
  });
});

describe('zoom', () => {
  it('rounds and clamps', () => {
    expect(clampZoom(1)).toBe(MIN_ZOOM);
    expect(clampZoom(99)).toBe(MAX_ZOOM);
    expect(zoomBy({ lat: 0, lon: 0, zoom: MAX_ZOOM }, 1).zoom).toBe(MAX_ZOOM);
    expect(zoomBy({ lat: 0, lon: 0, zoom: 6 }, -1).zoom).toBe(5);
  });
});

describe('pan', () => {
  it('drags the map: right drag shows western land, down drag shows northern land', () => {
    const v = { lat: 40, lon: -100, zoom: 6 };
    const moved = pan(v, 50, 50);
    expect(moved.lon).toBeLessThan(v.lon);
    expect(moved.lat).toBeGreaterThan(v.lat);
    expect(pan(v, 0, 0).lat).toBeCloseTo(40, 6);
  });
  it('stays inside the world', () => {
    const v = pan({ lat: 80, lon: 0, zoom: 3 }, 0, 1e6);
    expect(v.lat).toBeGreaterThanOrEqual(-85.06);
    expect(v.lat).toBeLessThanOrEqual(85.06);
  });
});

describe('visibleTiles', () => {
  it('covers the box with tiles whose offsets line up', () => {
    const view = { lat: 35.78, lon: -78.64, zoom: 7 };
    const size = { w: 390, h: 400 };
    const tiles = visibleTiles(view, size);
    expect(tiles.length).toBeGreaterThanOrEqual(4);
    expect(Math.min(...tiles.map((t) => t.left))).toBeLessThanOrEqual(0);
    expect(Math.max(...tiles.map((t) => t.left + 256))).toBeGreaterThanOrEqual(size.w);
    expect(Math.min(...tiles.map((t) => t.top))).toBeLessThanOrEqual(0);
    expect(Math.max(...tiles.map((t) => t.top + 256))).toBeGreaterThanOrEqual(size.h);
    expect(new Set(tiles.map((t) => `${t.x}/${t.y}`)).size).toBe(tiles.length);
  });
  it('skips tiles outside the world', () => {
    const tiles = visibleTiles({ lat: 85, lon: -179.9, zoom: 3 }, { w: 800, h: 800 });
    expect(tiles.every((t) => t.x >= 0 && t.y >= 0 && t.x < 8 && t.y < 8)).toBe(true);
  });
});

describe('toPixel', () => {
  it('puts the view centre in the middle of the box', () => {
    const view = { lat: 40, lon: -100, zoom: 6 };
    const p = toPixel(view, { w: 300, h: 200 }, 40, -100);
    expect(p.x).toBeCloseTo(150);
    expect(p.y).toBeCloseTo(100);
  });
});

describe('pinchView', () => {
  const view = { lat: 35.7721, lon: -78.6386, zoom: 6 };
  const size = { w: 360, h: 420 };

  it('keeps the place under the fingers where they are', () => {
    const finger = { x: 300, y: 100 };
    const next = pinchView(view, size, finger, finger, 2.1);
    expect(next.zoom).toBe(7);
    const c = project(view.lat, view.lon, view.zoom);
    const place = unproject(c.x + finger.x - size.w / 2, c.y + finger.y - size.h / 2, view.zoom);
    const after = toPixel(next, size, place.lat, place.lon);
    expect(after.x).toBeCloseTo(finger.x, 5);
    expect(after.y).toBeCloseTo(finger.y, 5);
  });

  it('settles on the nearest level and stays within the zoom range', () => {
    const mid = { x: 180, y: 210 };
    expect(pinchView(view, size, mid, mid, 1.3).zoom).toBe(6);
    expect(pinchView(view, size, mid, mid, 100).zoom).toBe(MAX_ZOOM);
    expect(pinchView(view, size, mid, mid, 0.001).zoom).toBe(MIN_ZOOM);
  });
});


describe('fitView', () => {
  const size = { w: 340, h: 420 };
  const inBox = (v: ReturnType<typeof fitView>, pts: { lat: number; lon: number }[], pad: number) =>
    pts.every((p) => {
      const px = toPixel(v, size, p.lat, p.lon);
      return px.x >= pad - 1 && px.x <= size.w - pad + 1 && px.y >= pad - 1 && px.y <= size.h - pad + 1;
    });

  it('centres one point at the highest allowed zoom', () => {
    const v = fitView([{ lat: 42.17, lon: -87.96 }], size, 70, 6);
    expect(v.zoom).toBe(6);
    expect(v.lat).toBeCloseTo(42.17, 1);
    expect(v.lon).toBeCloseTo(-87.96, 1);
  });

  it('zooms out until every point fits with the padding', () => {
    const pts = [{ lat: 35.77, lon: -78.64 }, { lat: 30.27, lon: -97.74 }];
    const v = fitView(pts, size, 70, 6);
    expect(v.zoom).toBeLessThan(6);
    expect(inBox(v, pts, 70)).toBe(true);
    // One zoom level in would not fit (so the choice is the highest that does).
    if (v.zoom < 6) expect(inBox({ ...v, zoom: v.zoom + 1 }, pts, 70)).toBe(false);
  });

  it('keeps two nearby cities at the single-city zoom', () => {
    expect(fitView([{ lat: 42.17, lon: -87.96 }, { lat: 41.88, lon: -87.63 }], size, 70, 6).zoom).toBe(6);
  });

  it('falls back to the US view with no points, and to the lowest zoom for cities too far apart', () => {
    expect(fitView([], size, 70, 6).zoom).toBe(MIN_ZOOM);
    expect(fitView([{ lat: 47.6, lon: -122.3 }, { lat: 25.8, lon: -80.2 }], size, 70, 6).zoom).toBe(MIN_ZOOM);
  });
});
