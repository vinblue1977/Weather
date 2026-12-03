import { fmtHour } from '../weather/summary';
import type { Hour } from '../weather/types';

const SHOWN = 12;

/** The next hours in one scrolling row: time, temperature and a small bar for the chance of rain. Replaces the old per-metric chart tabs. */
export function HourStrip({ hours }: { hours: Hour[] }) {
  return (
    <ul class="hours" aria-label="Next hours">
      {hours.slice(0, SHOWN).map((h, i) => {
        const pop = h.pop === null ? null : Math.round(h.pop);
        return (
          <li class="hr" key={h.time}>
            <span class="ht">{i === 0 ? 'Now' : fmtHour(h.time)}</span>
            <b>{Math.round(h.temp)}°</b>
            <span class="hbar" aria-hidden="true">
              <i style={{ height: `${pop ?? 0}%` }} />
            </span>
            <span class="hp">{pop !== null && pop >= 10 ? `${pop}%` : ''}</span>
          </li>
        );
      })}
    </ul>
  );
}
