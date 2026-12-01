import { describe, expect, it } from 'vitest';
import { labelUnits, rootScale } from './TempChart';

describe('rootScale', () => {
  it('is relative to 16px and falls back to 1', () => {
    expect(rootScale(16)).toBe(1);
    expect(rootScale(24)).toBe(1.5);
    expect(rootScale(Number.NaN)).toBe(1);
    expect(rootScale(0)).toBe(1);
  });
});

describe('labelUnits', () => {
  it('renders the requested CSS size on a full-width card', () => {
    expect(labelUnits(14, 1, 354)).toBeCloseTo(14);
  });
  it('grows with the text size', () => {
    expect(labelUnits(14, 1.5, 354)).toBeCloseTo(21);
  });
  it('is clamped on narrow cards so labels do not collide', () => {
    expect(labelUnits(14, 1, 200)).toBe(16);
    expect(labelUnits(13, 1, 1000)).toBe(10);
  });
  it('survives a zero width', () => {
    expect(labelUnits(14, 1, 0)).toBeCloseTo(14);
  });
});
