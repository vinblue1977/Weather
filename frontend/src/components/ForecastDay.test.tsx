import type { VNode } from 'preact';
import { describe, expect, it } from 'vitest';

import type { Day, Hour } from '../weather/types';
import { ForecastDay } from './ForecastDay';

const day: Day = { date: '2026-11-30', code: 61, hi: 50, lo: 30, pop: 80, rain: 0.3, snow: 0, sunrise: '2026-11-30T06:52', sunset: null, windMax: 20, gustMax: null };
const hours: Hour[] = Array.from({ length: 24 }, (_, i) => ({
  time: `2026-11-30T${String(i).padStart(2, '0')}:00`, temp: 40, feels: 38, pop: 0, rain: 0, snow: 0, wind: 5, gust: 9, dir: 90, code: 0, humidity: 50, dew: 30,
}));

type Node = VNode<{ children?: Node | Node[]; [key: string]: unknown }>;

function render(open: boolean, d: Day = day): Node {
  return ForecastDay({ day: d, index: 1, allHours: hours, min: 20, span: 40, open, onToggle: () => {} }) as Node;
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
    expect(closed[0]?.props).toMatchObject({ type: 'button', 'aria-expanded': false });
    expect(closed[0]?.props['aria-controls']).toBeUndefined();
  });

  it('shows the panel the button controls when open', () => {
    const open = kids(render(true));
    expect(open[0]?.props).toMatchObject({ 'aria-expanded': true, 'aria-controls': 'day-2026-11-30' });
    expect(open[1]?.props).toMatchObject({ id: 'day-2026-11-30', role: 'region', 'aria-label': 'Mon details' });
  });

  it('shows the precipitation chance for every day, 0% included, and a dash only when unknown', () => {
    const label = (pop: number | null) => {
      const btn = kids(render(false, { ...day, pop }))[0] as Node;
      const p = kids(btn).find((c) => c.props.class === 'p') as Node;
      return String(p.props.children);
    };
    expect(label(0)).toBe('0%');
    expect(label(4.4)).toBe('4%');
    expect(label(80)).toBe('80%');
    expect(label(null)).toBe('–');
    expect(label(0.4)).toBe('0%');
    expect(label(99.6)).toBe('100%');

    // The open panel says the same thing.
    const panel = kids(render(true, { ...day, pop: 0 }))[1] as Node;
    const stat = JSON.stringify(panel.props.children);
    expect(stat).toContain('Precip chance');
    expect(stat).toContain('0%');
  });

  it('adds the hourly chart between the temperature chart and the stats only when the day is wet', () => {
    const panelTypes = (hs: Hour[], d: Day) => {
      const panel = kids(ForecastDay({ day: d, index: 1, allHours: hs, min: 20, span: 40, open: true, onToggle: () => {} }) as Node)[1] as Node;
      return kids(panel).map((c) => (typeof c.type === 'string' ? (c.props.class as string) : (c.type as { name: string }).name));
    };
    const withHour = (i: number, over: Partial<Hour>) => hours.map((h, n) => (n === i ? { ...h, ...over } : h));
    expect(panelTypes(hours, day)).toEqual(['dh', 'TempChart', 'sts']);
    expect(panelTypes(withHour(8, { snow: 0.4, pop: 70, code: 73 }), { ...day, snow: 0.4 })).toEqual(['dh', 'TempChart', 'PrecipChart', 'sts']);
    expect(panelTypes(withHour(8, { rain: 0.2, pop: 70, code: 63 }), day)).toEqual(['dh', 'TempChart', 'PrecipChart', 'sts']);
  });

  it('has no block elements inside the button', () => {
    const btn = kids(render(false))[0] as Node;
    expect(kids(btn).map((c) => c.type)).not.toContain('div');
  });

  it('omits sunrise and sunset when the time is missing or malformed, and shows valid ones', () => {
    const labels = (d: Day) => {
      const panel = kids(ForecastDay({ day: d, index: 1, allHours: hours, min: 20, span: 40, open: true, onToggle: () => {} }) as Node)[1] as Node;
      const sts = kids(panel).find((c) => c.props.class === 'sts') as Node;
      return kids(sts).map((s) => s.props.label as string);
    };
    expect(labels({ ...day, sunrise: 'garbage', sunset: null })).not.toContain('Sunrise');
    expect(labels({ ...day, sunrise: 'garbage', sunset: null })).not.toContain('Sunset');
    expect(labels({ ...day, sunrise: '2026-11-30T06:52', sunset: '2026-11-30T17:11' })).toEqual(expect.arrayContaining(['Sunrise', 'Sunset']));
  });
});
