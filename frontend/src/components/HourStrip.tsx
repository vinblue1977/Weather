import { useState } from 'preact/hooks';

import { describeCode } from '../weather/codes';
import { compass, fmtAmount, fmtHour } from '../weather/summary';
import type { Day, Hour } from '../weather/types';
import { Stat } from './Stat';

const SHOWN = 12;

/** An hour is day when its half-hour mark falls between that date's sunrise and sunset; day when they are unknown. Times are local strings, so they compare. */
function isDaylight(time: string, days: Day[]): boolean {
  const day = days.find((d) => time.startsWith(d.date));
  if (!day?.sunrise || !day.sunset) return true;
  const mid = `${time.slice(0, 13)}:30`;
  return mid >= day.sunrise && mid < day.sunset;
}

function whole(v: number | null, unit: string): string {
  return v === null ? '–' : `${Math.round(v)}${unit}`;
}

function HourDetails({ hour, days, hasFeels }: { hour: Hour; days: Day[]; hasFeels: boolean }) {
  // The clock hour, not "Now": these are the hour's forecast values, which can differ from the current reading at the top.
  const name = fmtHour(hour.time);
  const cond = describeCode(hour.code, hour.isDay ?? isDaylight(hour.time, days));
  const dir = hour.wind === null || hour.dir === null ? '' : ` ${compass(hour.dir)}`;
  return (
    <div class="hd" id="hour-details" role="region" aria-label={`${name} details`}>
      <div class="dh">
        <span aria-hidden="true">{cond.emoji}</span> {name} · {cond.label}
      </div>
      <div class="sts">
        {hasFeels ? <Stat label="Feels like" value={whole(hour.feels, '°')} /> : null}
        <Stat label="Precip chance" value={whole(hour.pop, '%')} />
        <Stat label="Rain" value={fmtAmount(hour.rain)} />
        {hour.snow !== null && hour.snow >= 0.005 ? <Stat label="Snow" value={fmtAmount(hour.snow)} /> : null}
        <Stat label="Wind" value={`${whole(hour.wind, ' mph')}${dir}`} />
        <Stat label="Gusts" value={whole(hour.gust, ' mph')} />
        <Stat label="Humidity" value={whole(hour.humidity, '%')} />
        <Stat label="Dew point" value={whole(hour.dew, '°')} />
      </div>
    </div>
  );
}

/** The next hours in one scrolling row: time, temperature and a bar for the chance of rain. Tapping an hour opens its details below. */
export function HourStrip({ hours, days = [], hasFeels = true }: { hours: Hour[]; days?: Day[]; hasFeels?: boolean }) {
  // By time, not position, so a refresh that moves the hours along keeps the same hour open (or closes it once it has passed).
  const [openTime, setOpenTime] = useState<string | null>(null);
  const shown = hours.slice(0, SHOWN);
  const open = shown.find((h) => h.time === openTime);
  return (
    <>
      <ul class="hours" aria-label="Next hours">
        {shown.map((h, i) => {
          const pop = h.pop === null ? null : Math.round(h.pop);
          const on = h.time === openTime;
          return (
            <li key={h.time}>
              <button type="button" class={on ? 'hr on' : 'hr'} aria-expanded={on} aria-controls={on ? 'hour-details' : undefined} onClick={() => setOpenTime(on ? null : h.time)}>
                <span class="ht">{i === 0 ? 'Now' : fmtHour(h.time)}</span>
                <b>{Math.round(h.temp)}°</b>
                <span class="hbar" aria-hidden="true">
                  <i style={{ height: `${pop ?? 0}%` }} />
                </span>
                <span class="hp">{pop === null ? '' : `${pop}%`}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {open ? <HourDetails hour={open} days={days} hasFeels={hasFeels} /> : null}
    </>
  );
}
