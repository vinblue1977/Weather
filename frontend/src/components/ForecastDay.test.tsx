import type { VNode } from 'preact';
import { describe, expect, it } from 'vitest';

import type { Day, Hour } from '../weather/types';
import { ForecastDay } from './ForecastDay';

const day: Day = { date: '2026-11-30', code: 61, hi: 50, lo: 30, pop: 80, rain: 0.3, snow: 0, sunrise: '2026-11-30T06:52', sunset: null, windMax: 20, gustMax: null };
const hours: Hour[] = Array.from({ length: 24 }, (_, i) => ({
  time: `2026-11-30T${String(i).padStart(2, '0')}:00`, temp: 40, feels: 38, pop: 0, rain: 0, snow: 0, wind: 5, gust: 9, dir: 90, code: 0, humidity: 50, dew: 30,
}));

type Node = VNode<{ children?: Node | Node[]; [key: string]: unknown }>;

function render(open: boolean): Node {
  return ForecastDay({ day, index: 1, allHours: hours, min: 20, span: 40, open, onToggle: () => {} }) as Node;
}

function kids(n: Node): Node[] {
  const c: unknown = n.props.children;
  return ((Array.isArray(c) ? c : [c]) as unknown[]).filter((x): x is Node => Boolean(x));
}

describe('ForecastDay', () => {
  it('is a button that says whether its panel is open, and shows no panel when closed', () => {
    const closed = kids(render(false));
    expect(closed).toHaveLength(1);
    expect(closed[0]?.type).toBe('button');
    expect(closed[0]?.props).toMatchObject({ type: 'button', 'aria-expanded': false, 'aria-controls': 'day-2026-11-30' });
  });

  it('shows the panel the button controls when open', () => {
    const open = kids(render(true));
    expect(open[0]?.props['aria-expanded']).toBe(true);
    expect(open[1]?.props).toMatchObject({ id: 'day-2026-11-30', role: 'region', 'aria-label': 'Mon details' });
  });
});
