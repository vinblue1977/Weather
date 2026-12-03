import { describe, expect, it } from 'vitest';

import { activeTab, screenFor } from './routes';

describe('activeTab', () => {
  it('maps hashes to tabs and falls back to Today', () => {
    expect(activeTab('#/')).toBe('#/');
    expect(activeTab('#/map')).toBe('#/map');
    expect(activeTab('#/cities/add')).toBe('#/cities');
    expect(activeTab('#/alerts')).toBe('#/alerts');
    expect(activeTab('#/nope')).toBe('#/');
    expect(activeTab('#/mapping')).toBe('#/');
    expect(activeTab('#/alerts-archive')).toBe('#/');
    expect(activeTab('#/map?layer=snow')).toBe('#/map');
    expect(activeTab('')).toBe('#/');
  });
});

describe('screenFor', () => {
  it('matches whole paths only', () => {
    expect(screenFor('#/')).toBe('today');
    expect(screenFor('')).toBe('today');
    expect(screenFor('#/cities')).toBe('cities');
    expect(screenFor('#/cities/')).toBe('cities');
    expect(screenFor('#/cities/add')).toBe('add');
    expect(screenFor('#/settings')).toBe('alerts');
    expect(activeTab('#/settings')).toBe('#/alerts');
    // A tapped push notification opens `/#alerts`.
    expect(screenFor('#alerts')).toBe('alerts');
    expect(activeTab('#alerts')).toBe('#/alerts');
    expect(screenFor('#/map?layer=snow')).toBe('map');
    expect(screenFor('#/mapping')).toBe('today');
    expect(screenFor('#/cities/addition')).toBe('today');
    expect(screenFor('#/__proto__')).toBe('today');
    expect(screenFor('#/constructor')).toBe('today');
  });
});
