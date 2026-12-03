// @vitest-environment jsdom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, expect, it } from 'vitest';

import type { Hour } from '../weather/types';
import { HourStrip } from './HourStrip';

const hour = (i: number, pop: number | null, temp = 50.4): Hour => ({
  time: `2026-11-30T${String(i).padStart(2, '0')}:00`,
  temp,
  feels: temp,
  pop,
  rain: null,
  snow: null,
  wind: null,
  gust: null,
  dir: null,
  code: 0,
  humidity: null,
  dew: null,
});

function mount(hours: Hour[]): HTMLElement {
  const box = document.createElement('div');
  act(() => {
    render(<HourStrip hours={hours} />, box);
  });
  return box;
}

describe('HourStrip', () => {
  it('labels the first hour Now, rounds temperatures and shows at most 12 hours', () => {
    const box = mount(Array.from({ length: 20 }, (_, i) => hour(i, 50)));
    const rows = box.querySelectorAll('.hr');
    expect(rows).toHaveLength(12);
    expect(rows[0]?.querySelector('.ht')?.textContent).toBe('Now');
    expect(rows[1]?.querySelector('.ht')?.textContent).toBe('1 AM');
    expect(rows[0]?.querySelector('b')?.textContent).toBe('50°');
  });

  it('always shows the rain chance, 0% included, and leaves it blank with an empty bar only when it is unknown', () => {
    const box = mount([hour(0, 0), hour(1, 10), hour(2, null)]);
    const labels = [...box.querySelectorAll('.hp')].map((e) => e.textContent);
    expect(labels).toEqual(['0%', '10%', '']);
    const heights = [...box.querySelectorAll<HTMLElement>('.hbar i')].map((e) => e.style.height);
    expect(heights).toEqual(['0%', '10%', '0%']);
  });
});
