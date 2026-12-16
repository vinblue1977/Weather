import { describe, expect, it } from 'vitest';

import { barHeight, barLabel } from './PrecipChart';

describe('barLabel', () => {
  it('drops the leading zero and keeps two decimals under an inch', () => {
    expect(barLabel(0.6)).toBe('.60');
    expect(barLabel(0.05)).toBe('.05');
    expect(barLabel(0.994)).toBe('.99');
  });
  it('uses one decimal from an inch up', () => {
    expect(barLabel(1)).toBe('1.0');
    expect(barLabel(1.24)).toBe('1.2');
  });
});

describe('barHeight', () => {
  it('scales to the peak, with a 4-unit floor for any hour with an amount', () => {
    expect(barHeight(0.6, 0.6, true)).toBe(46);
    expect(barHeight(0.3, 0.6, true)).toBe(23);
    expect(barHeight(0.001, 0.6, true)).toBe(4);
  });
  it('gives a wet hour with unknown amount a stub, and a dry hour nothing', () => {
    expect(barHeight(0, 0.6, true)).toBe(4);
    expect(barHeight(0, 0, true)).toBe(4);
    expect(barHeight(0, 0.6, false)).toBe(0);
  });
});
