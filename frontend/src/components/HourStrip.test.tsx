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
  it('names the new day where the strip crosses midnight, and nowhere else', () => {
    const across = Array.from({ length: 30 }, (_, i) => ({ ...hour(i % 24, 50), time: `${i < 24 ? '2026-11-30' : '2026-12-01'}T${String(i % 24).padStart(2, '0')}:00` }));
    const days = mount(across.slice(14)).querySelectorAll('.hday');
    expect(days).toHaveLength(1);
    expect(days[0]?.textContent).toBe('Tue');
    expect(mount(across.slice(0, 20)).querySelectorAll('.hday')).toHaveLength(0);
  });

  it('labels the first hour Now, rounds temperatures and shows at most 24 hours', () => {
    const box = mount(Array.from({ length: 30 }, (_, i) => hour(i % 24, 50)));
    const rows = box.querySelectorAll('.hr');
    expect(rows).toHaveLength(24);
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

  it('opens the tapped hour below the strip, switches to another, and closes on a second tap', () => {
    const box = mount([
      { ...hour(14, 70), feels: 52, wind: 12, dir: 90, rain: 0.08, humidity: 84 },
      hour(15, 10),
    ]);
    const [first, second] = [...box.querySelectorAll<HTMLButtonElement>('button.hr')];
    expect(box.querySelector('[role="region"]')).toBeNull();

    act(() => first?.click());
    expect(first?.getAttribute('aria-expanded')).toBe('true');
    const text = box.querySelector('[role="region"]')?.textContent;
    expect(text).toContain('2 PM · Sunny');
    expect(text).toContain('Feels like52°');
    expect(text).toContain('Wind12 mph E');
    expect(text).toContain('Rain0.08 in');
    expect(text).toContain('Gusts–');
    expect(text).not.toContain('Snow');

    act(() => second?.click());
    expect(box.querySelector('[role="region"]')?.getAttribute('aria-label')).toBe('3 PM details');
    expect(first?.getAttribute('aria-expanded')).toBe('false');

    act(() => second?.click());
    expect(box.querySelector('[role="region"]')).toBeNull();
  });

  it('describes an hour after sunset as night', () => {
    const days = [{ date: '2026-11-30', code: 0, hi: 60, lo: 40, pop: null, rain: null, snow: null, sunrise: '2026-11-30T07:05', sunset: '2026-11-30T17:02', windMax: null, gustMax: null }];
    const box = document.createElement('div');
    act(() => {
      render(<HourStrip hours={[hour(21, 0)]} days={days} />, box);
    });
    act(() => box.querySelector<HTMLButtonElement>('button.hr')?.click());
    expect(box.querySelector('.dh')?.textContent).toContain('9 PM · Clear');
  });

  it("uses the source's own day or night, and leaves out Feels like when it has none", () => {
    const box = document.createElement('div');
    act(() => {
      render(<HourStrip hours={[{ ...hour(23, 0), isDay: false }]} hasFeels={false} />, box);
    });
    act(() => box.querySelector<HTMLButtonElement>('button.hr')?.click());
    expect(box.querySelector('.dh')?.textContent).toContain('11 PM · Clear');
    expect(box.textContent).not.toContain('Feels like');
  });
});
