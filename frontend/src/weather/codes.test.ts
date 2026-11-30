import { describe, expect, it } from 'vitest';

import { codePrecip, describeCode } from './codes';

describe('describeCode', () => {
  it('maps common codes to a label and emoji', () => {
    expect(describeCode(0)).toMatchObject({ label: 'Sunny', emoji: '☀️', kind: 'clear' });
    expect(describeCode(63)).toMatchObject({ label: 'Rain', kind: 'rain' });
    expect(describeCode(73)).toMatchObject({ label: 'Snow', kind: 'snow' });
    expect(describeCode(95)).toMatchObject({ kind: 'storm' });
  });
  it('uses night wording and icons after dark', () => {
    expect(describeCode(0, false)).toMatchObject({ label: 'Clear', emoji: '🌙' });
    expect(describeCode(2, false).emoji).toBe('☁️');
  });
  it('falls back for codes it does not know', () => {
    expect(describeCode(1234).label).toBe('Unknown');
  });
  it('knows which codes bring rain or snow', () => {
    expect(codePrecip(61)).toBe('rain');
    expect(codePrecip(96)).toBe('rain');
    expect(codePrecip(86)).toBe('snow');
    expect(codePrecip(3)).toBeNull();
  });
});
