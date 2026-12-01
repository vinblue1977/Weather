import { describe, expect, it } from 'vitest';
import { chartMarks, clampX, labelUnits, pickMarks, tickStride, labelY, rootScale, tickY } from './TempChart';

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
  it('keeps the 12px and 11px label sizes at normal width', () => {
    expect(labelUnits(12, 1, 354)).toBeCloseTo(12);
    expect(labelUnits(11, 1, 354)).toBeCloseTo(11);
  });
  it('survives a zero width', () => {
    expect(labelUnits(14, 1, 0)).toBeCloseTo(14);
  });
});

describe('label clamps', () => {
  it('keeps edge labels inside the chart, with more margin for bigger text', () => {
    expect(clampX(0, 14)).toBe(21);
    expect(clampX(0, 21)).toBe(31.5);
    expect(clampX(354, 21)).toBe(354 - 31.5);
    expect(clampX(100, 21)).toBe(100);
  });
  it('keeps top labels below the top edge', () => {
    expect(labelY(50, 14)).toBe(41);
    expect(labelY(10, 21)).toBe(21);
  });
});

describe('tickStride', () => {
  it('labels every 6 hours normally and every 12 when large labels would touch', () => {
    expect(tickStride(13, 14.9)).toBe(6);
    expect(tickStride(27, 14.9)).toBe(12);
  });
});

describe('tickY', () => {
  it('sits below the bars (y 130) and moves down as labels grow', () => {
    expect(tickY(13)).toBe(147);
    expect(tickY(27)).toBe(161);
  });
});

describe('pickMarks', () => {
  it('keeps the extremes and drops an endpoint label that would sit on top of one', () => {
    expect(pickMarks([12, 2, 0, 23])).toEqual([12, 2, 23]);
    expect(pickMarks([5, 5, 20])).toEqual([5, 20]);
    expect(pickMarks([])).toEqual([]);
  });
});

describe('chartMarks', () => {
  it('keeps the first (Now) label on the main chart even next to a low, and thins the day panel', () => {
    expect(chartMarks(12, 2, 23, false)).toEqual([0, 12, 2, 23]);
    expect(chartMarks(12, 2, 23, true)).toEqual([12, 2, 23]);
  });
});
