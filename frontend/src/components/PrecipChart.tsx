import { useEffect, useRef, useState } from 'preact/hooks';
import type { Hour } from '../weather/types';
import { fmtHour, hourAmount, hourWet, precipMode, precipStart, precipSummary } from '../weather/summary';

/** Width of one hour; the chart is as wide as the day needs and scrolls sideways inside its card. */
export const SLOT = 30;
const PAD = 12;
const BASE = 76;
const BAR_MAX = 46;
const HEIGHT = 104;
const LABEL_Y = 96;

/** "0.6" -> ".60", "0.05" -> ".05", "1.2" -> "1.2": short enough to sit above a 30-unit bar. */
export function barLabel(inches: number): string {
  return (inches >= 0.995 ? inches.toFixed(1) : inches.toFixed(2)).replace(/^0/, '');
}

/** Bar height for a value; a wet hour whose amount is unknown still gets a small stub. */
export function barHeight(value: number, peak: number, wet: boolean): number {
  if (peak > 0 && value > 0) return Math.max(4, (value / peak) * BAR_MAX);
  return wet ? 4 : 0;
}

/** The whole day, one bar per hour, scrolled to where the precipitation starts. Snow is blue-grey, rain blue. */
export function PrecipChart({ hours }: { hours: Hour[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const mode = precipMode(hours);
  const start = precipStart(hours);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.scrollLeft = start * SLOT;
    const update = () => setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
    update();
    el.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      el.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [start, hours.length, mode]);
  const summary = precipSummary(hours);
  if (mode === null || summary === null) return null;

  const values = hours.map((h) => (mode === 'amount' ? hourAmount(h) : (h.pop ?? 0)));
  // Amounts scale to the day's wettest hour; chances are percentages, so they scale to 100.
  const peak = mode === 'chance' ? 100 : Math.max(0, ...values);
  const peakAt = values.indexOf(Math.max(0, ...values));
  const width = PAD * 2 + hours.length * SLOT;
  return (
    <div class="pc">
      <p class="ps">{summary}</p>
      <div class="pw">
        <div class="pscroll" ref={ref} tabIndex={0} role="group" aria-label="Hourly precipitation, scrolls sideways">
          <svg viewBox={`0 0 ${width} ${HEIGHT}`} width={width} height={HEIGHT} role="img" aria-label={summary}>
            <line x1="0" x2={width} y1={BASE} y2={BASE} stroke="var(--line)" stroke-width="1" />
            {hours.map((h, i) => {
              const v = values[i] ?? 0;
              const wet = mode === 'amount' && hourWet(h) !== null;
              const bar = barHeight(v, peak, wet);
              const cx = PAD + i * SLOT + SLOT / 2;
              // Chance mode does not know the type, so its bars stay neutral instead of guessing from the temperature.
              const fill = mode === 'chance' ? 'var(--mute)' : hourWet(h) === 'snow' ? '#8aa0c0' : '#4c8df6';
              const labelled = bar > 0 && (mode === 'amount' ? v > 0 : i === peakAt);
              return (
                <g key={h.time}>
                  {bar > 0 ? (
                    <rect x={PAD + i * SLOT + 3} y={BASE - bar} width={SLOT - 6} height={bar} rx="3" fill={fill} opacity={mode === 'chance' ? 0.5 : 0.95} />
                  ) : null}
                  {labelled ? (
                    <text x={cx} y={BASE - bar - 6} text-anchor="middle" style={{ fontSize: '0.7857rem' }} fill={i === peakAt ? 'var(--ink)' : 'var(--mute)'} font-weight={i === peakAt ? 600 : 400}>
                      {mode === 'amount' ? barLabel(v) : `${Math.round(v)}%`}
                    </text>
                  ) : null}
                  {i % 2 === 0 ? (
                    <text x={cx} y={LABEL_Y} text-anchor="middle" style={{ fontSize: '0.7857rem' }} fill="var(--mute)">
                      {fmtHour(h.time).replace(' ', ' ')}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </svg>
        </div>
        {more ? <span class="pfade" aria-hidden="true" /> : null}
      </div>
      {more ? <p class="phint" aria-hidden="true">Swipe to see the rest of the day ›</p> : null}
    </div>
  );
}
