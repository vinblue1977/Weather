import { useEffect, useRef, useState } from 'preact/hooks';
import type { Hour } from '../weather/types';
import { fmtHour, hourWet } from '../weather/summary';

export type Metric = 'temp' | 'pop' | 'wind';

const W = 354;
const BASE = 130;
const BAR_MAX = 34;
const LINE_TOP = 42;
const LINE_BOTTOM = 106;
const HOURS = 24;
/** One precipitation bar per this many hours. */
const GROUP = 3;

function value(h: Hour, m: Metric): number | null {
  return m === 'temp' ? h.temp : m === 'pop' ? h.pop : h.wind;
}

function label(v: number, m: Metric): string {
  return m === 'temp' ? `${Math.round(v)}°` : m === 'pop' ? `${Math.round(v)}%` : `${Math.round(v)}`;
}

/** The user's text size relative to the 16px default; 1 when unknown. */
export function rootScale(rootPx: number): number {
  return Number.isFinite(rootPx) && rootPx > 0 ? rootPx / 16 : 1;
}

/**
 * Font size in viewBox units that renders at `cssPx` (scaled by the text-size setting) on a card `cardPx` wide.
 * Clamped so narrow cards do not blow the labels up until they collide.
 */
export function labelUnits(cssPx: number, scale: number, cardPx: number): number {
  const units = (cssPx * scale * W) / (cardPx > 0 ? cardPx : W);
  return Math.min(Math.max(units, 10), 16 * Math.max(scale, 1));
}

/** Keep a centred label inside the chart: about 1.5 font sizes of margin at each side. */
export function clampX(x: number, fontUnits: number): number {
  const m = 1.5 * fontUnits;
  return Math.min(Math.max(x, m), W - m);
}

/** Indexes to label, in priority order, dropping any that sits within `gap` hours of one already kept. */
export function pickMarks(priority: number[], gap = 3): number[] {
  const kept: number[] = [];
  for (const i of priority) if (kept.every((k) => Math.abs(k - i) > gap)) kept.push(i);
  return kept;
}

/** Which points get a temperature label. The day panel (`thin`) drops labels that crowd a high or low; the main chart always keeps the first ("Now"). */
export function chartMarks(iMax: number, iMin: number, last: number, thin: boolean): number[] {
  return thin ? pickMarks([iMax, iMin, 0, last]) : [...new Set([0, iMax, iMin, last])];
}

/** Hours between x-axis labels: 6, or 12 when the (large) labels would touch. `stepUnits` is the x distance per hour. */
export function tickStride(fontUnits: number, stepUnits: number): number {
  return 4.5 * fontUnits > 6 * stepUnits ? 12 : 6;
}

/** Baseline of the x-axis labels: below the bars even when the labels are large. */
export function tickY(fontUnits: number): number {
  return Math.max(143, BASE + 4 + fontUnits);
}

/** Baseline for a label above a point: 9 units above it, but never higher than one font size from the top. */
export function labelY(pointY: number, fontUnits: number): number {
  return Math.max(pointY - 9, fontUnits);
}

/** Curve plus precipitation bars for the next 24 hours, drawn as plain SVG. */
/** `startLabel` names the first x-axis tick ("Now" by default); pass null to show its clock time, as for a later day. */
export function TempChart({ hours, metric, startLabel = 'Now' }: { hours: Hour[]; metric: Metric; startLabel?: string | null }) {
  // The SVG scales with its card, so label sizes are set in viewBox units that come out as a fixed number of CSS px
  // (times the user's text-size setting, read from the root font size).
  const ref = useRef<SVGSVGElement>(null);
  const [px, setPx] = useState(W);
  const [scale, setScale] = useState(1);
  const drawn = hours.length >= 2;
  useEffect(() => {
    const el = ref.current;
    if (!drawn || !el) return;
    const measure = () => {
      setPx(el.getBoundingClientRect().width || W);
      setScale(rootScale(parseFloat(getComputedStyle(document.documentElement).fontSize)));
    };
    measure();
    window.addEventListener('resize', measure);
    // A text-size change while the PWA was in the background shows up when it returns.
    window.addEventListener('focus', measure);
    document.addEventListener('visibilitychange', measure);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('focus', measure);
      document.removeEventListener('visibilitychange', measure);
      ro?.disconnect();
    };
  }, [drawn]);
  const win = hours.slice(0, HOURS);
  if (win.length < 2) return null;
  const raw = win.map((h) => value(h, metric));
  const firstKnown = raw.find((v): v is number => v !== null);
  if (firstKnown === undefined) return <p class="muted center">No data for this view.</p>;
  // Unknown points hold the previous known value so the curve stays continuous.
  let last = firstKnown;
  const vals = raw.map((v) => (last = v ?? last));
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = hi - lo || 1;
  const step = (W - 20) / (win.length - 1);
  const xs = win.map((_, i) => 10 + i * step);
  const ys = vals.map((v) => LINE_BOTTOM - ((v - lo) / span) * (LINE_BOTTOM - LINE_TOP));
  const top = (i: number) => ys[i] ?? BASE;
  const x = (i: number) => xs[i] ?? 0;

  let line = `M${x(0).toFixed(1)} ${top(0).toFixed(1)}`;
  for (let i = 1; i < win.length; i++) {
    const mid = (x(i - 1) + x(i)) / 2;
    line += ` C${mid.toFixed(1)} ${top(i - 1).toFixed(1)} ${mid.toFixed(1)} ${top(i).toFixed(1)} ${x(i).toFixed(1)} ${top(i).toFixed(1)}`;
  }
  const area = `${line} L${x(win.length - 1).toFixed(1)} ${BASE} L${x(0).toFixed(1)} ${BASE}Z`;

  const iMax = vals.indexOf(hi);
  const iMin = vals.indexOf(lo);
  const marks = chartMarks(iMax, iMin, win.length - 1, startLabel === null);
  

  const fTop = labelUnits(12, scale, px);
  const fTick = labelUnits(11, scale, px);
  const stride = tickStride(fTick, step);
  const ticks = win.map((_, i) => i).filter((i) => i % stride === 0);
  return (
    <svg ref={ref} overflow="visible" viewBox={`0 0 ${W} ${Math.ceil(tickY(fTick) + 0.3 * fTick)}`} width="100%" role="img" aria-label="Next 24 hours">
      <path d={area} fill="#8ab4f8" opacity=".12" />
      <path d={line} fill="none" stroke="#8ab4f8" stroke-width="3" stroke-linecap="round" />
      {win.map((h, i) => {
        if (i % GROUP !== 0) return null;
        const group = win.slice(i, i + GROUP);
        const wet = group.map(hourWet).find((w) => w !== null) ?? null;
        const chance = Math.max(0, ...group.map((g) => g.pop ?? 0));
        const bar = Math.max(wet ? 4 : 0, (chance / 100) * BAR_MAX);
        return bar > 0 ? (
          <rect x={x(i) - 2} y={BASE - bar} width={step * GROUP - 10} height={bar} rx="4" fill={wet === 'snow' ? '#8aa0c0' : '#4c8df6'} opacity=".85" />
        ) : null;
      })}
      <g font-size={fTop} fill="var(--ink)" text-anchor="middle">
        {marks.map((i) => (
          <text x={clampX(x(i), fTop)} y={labelY(top(i), fTop)}>{label(vals[i] ?? 0, metric)}</text>
        ))}
      </g>
      <g font-size={fTick} fill="var(--mute)" text-anchor="middle">
        {ticks.map((i) => (
          <text x={clampX(x(i), fTick)} y={tickY(fTick)}>{i === 0 && startLabel !== null ? startLabel : fmtHour(win[i]?.time ?? '')}</text>
        ))}
      </g>
    </svg>
  );
}
