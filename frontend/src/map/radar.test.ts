import { describe, expect, it } from 'vitest';

import { alertsUrl, baseUrl, frameLabel, frameOffsets, frameTime, inRadarCoverage, needsRefresh, radarStatus, radarUrl } from './radar';

describe('frames', () => {
  it('lists twelve frames, oldest first, ending at now', () => {
    const o = frameOffsets();
    expect(o).toHaveLength(12);
    expect(o[0]).toBe(55);
    expect(o.at(-1)).toBe(0);
  });
});

describe('frameTime', () => {
  const now = Date.UTC(2026, 11, 1, 1, 37, 58);
  it('is null for the latest frame and never later than the clock lag allows', () => {
    expect(frameTime(now, 0)).toBeNull();
    expect(frameTime(now, 5)).toBe('2026-12-01T01:10:00Z');
    expect(frameTime(now, 55)).toBe('2026-12-01T00:20:00Z');
    expect(Date.parse(frameTime(now, 5) ?? '')).toBeLessThan(now - 20 * 60_000);
  });
});

describe('urls', () => {
  it('builds a WMS GetMap request for the tile in Web Mercator', () => {
    const u = new URL(radarUrl(null, 1, 0, 0));
    expect(u.origin).toBe('https://mapservices.weather.noaa.gov');
    expect(u.searchParams.get('crs')).toBe('EPSG:3857');
    expect(u.searchParams.get('bbox')).toBe('-20037508.34,0.00,0.00,20037508.34');
    expect(u.searchParams.get('transparent')).toBe('true');
    expect(u.searchParams.has('time')).toBe(false);
    const sw = new URL(radarUrl(null, 1, 0, 1));
    expect(sw.searchParams.get('bbox')).toBe('-20037508.34,-20037508.34,0.00,0.00');
  });
  it('builds an NWS warnings tile request for the same tile, with a stamp that busts the cache', () => {
    const u = new URL(alertsUrl(1, 0, 0, 7));
    expect(u.origin).toBe('https://mapservices.weather.noaa.gov');
    expect(u.pathname).toBe('/eventdriven/rest/services/WWA/watch_warn_adv/MapServer/export');
    expect(u.searchParams.get('bbox')).toBe(new URL(radarUrl(null, 1, 0, 0)).searchParams.get('bbox'));
    expect(u.searchParams.get('bboxSR')).toBe('3857');
    expect(u.searchParams.get('size')).toBe('256,256');
    expect(u.searchParams.get('layers')).toBe('show:1');
    expect(u.searchParams.get('transparent')).toBe('true');
    expect(alertsUrl(1, 0, 0, 7)).not.toBe(alertsUrl(1, 0, 0, 8));
  });
  it('adds the time for past frames', () => {
    expect(new URL(radarUrl('2026-12-01T01:10:00Z', 6, 17, 25)).searchParams.get('time')).toBe('2026-12-01T01:10:00Z');
  });
  it('builds base map urls', () => {
    expect(baseUrl(6, 17, 25)).toBe('https://basemaps.cartocdn.com/dark_all/6/17/25.png');
  });
  it('adds the CARTO key only when one is set', () => {
    expect(baseUrl(6, 17, 25, 'test-key')).toBe('https://basemaps.cartocdn.com/dark_all/6/17/25.png?key=test-key');
    expect(baseUrl(6, 17, 25, '')).toBe('https://basemaps.cartocdn.com/dark_all/6/17/25.png');
    expect(baseUrl(6, 17, 25, undefined)).not.toContain('key');
    expect(baseUrl(6, 17, 25, 'a b&c')).toContain('key=a%20b%26c');
  });
});

describe('frameLabel', () => {
  const now = Date.UTC(2026, 11, 1, 1, 37, 58);
  it('names the latest frame and ages the others', () => {
    expect(frameLabel(now, 0, 'en-US')).toBe('Latest radar');
    expect(frameLabel(now, 35, 'en-US')).toMatch(/^35 min earlier · /);
  });
});

describe('inRadarCoverage', () => {
  it('covers the US and territories', () => {
    expect(inRadarCoverage(35.78, -78.64)).toBe(true); // Raleigh
    expect(inRadarCoverage(61.2, -149.9)).toBe(true); // Anchorage
    expect(inRadarCoverage(21.3, -157.9)).toBe(true); // Honolulu
    expect(inRadarCoverage(18.4, -66.1)).toBe(true); // San Juan
    expect(inRadarCoverage(13.4, 144.8)).toBe(true); // Guam
  });
  it('rejects places outside it', () => {
    expect(inRadarCoverage(51.5, -0.1)).toBe(false); // London
    expect(inRadarCoverage(19.4, -99.1)).toBe(false); // Mexico City
    expect(inRadarCoverage(0, 0)).toBe(false);
    expect(inRadarCoverage(60, -100)).toBe(false); // northern Canada
  });
});

describe('needsRefresh', () => {
  it('is true after five minutes', () => {
    expect(needsRefresh(0, 4 * 60_000)).toBe(false);
    expect(needsRefresh(0, 5 * 60_000)).toBe(true);
  });
});

describe('radarStatus', () => {
  const on = { online: true };
  it('reports offline first', () => {
    expect(radarStatus({ online: false, loaded: 5, failed: 0, total: 5 })).toBe('offline');
  });
  it('says so when the view is outside radar coverage, with no retry-worthy error', () => {
    expect(radarStatus({ online: true, loaded: 0, failed: 6, total: 6, covered: false })).toBe('uncovered');
    expect(radarStatus({ online: false, loaded: 0, failed: 0, total: 0, covered: false })).toBe('uncovered');
    expect(radarStatus({ online: true, loaded: 6, failed: 0, total: 6, covered: true })).toBe('ready');
  });
  it('tracks loading, ready, partial and error', () => {
    expect(radarStatus({ ...on, loaded: 0, failed: 0, total: 0 })).toBe('loading');
    expect(radarStatus({ ...on, loaded: 2, failed: 0, total: 6 })).toBe('loading');
    expect(radarStatus({ ...on, loaded: 6, failed: 0, total: 6 })).toBe('ready');
    expect(radarStatus({ ...on, loaded: 4, failed: 2, total: 6 })).toBe('partial');
    expect(radarStatus({ ...on, loaded: 0, failed: 6, total: 6 })).toBe('error');
  });
});
