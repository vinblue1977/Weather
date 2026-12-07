import { REFRESH_MS } from '../refresh';
import { isDaylight } from './summary';
import type { Current, Forecast } from './types';

const HOUR_MS = 3_600_000;
/** A reading this fresh stays on screen even when the clock hour has just changed. */
const FRESH_MS = 2 * REFRESH_MS;

/**
 * How far the place's clock is ahead of UTC, in ms, for forecasts without a time zone name. Those saved before
 * `utcOffset` was kept work it out from the local time of the reading and when it was fetched; US offsets are whole
 * hours. An NWS reading is stamped with the start of its hour, so it can be up to an hour old; otherwise 5 minutes
 * allow for a phone clock that runs a little slow.
 */
function offsetMs(f: Forecast): number {
  if (f.utcOffset !== undefined) return f.utcOffset * 1000;
  const slack = f.source === 'nws' ? 0 : 5 * 60_000;
  return Math.ceil((Date.parse(`${f.current.time}Z`) - f.fetchedAt - slack) / HOUR_MS) * HOUR_MS;
}

/** The current hour at the place, `YYYY-MM-DDTHH:00`; null when it cannot be worked out. The zone name follows daylight saving. */
function hourAt(f: Forecast, now: number): string | null {
  if (f.timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone: f.timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now);
      const get = (type: string) => parts.find((p) => p.type === type)?.value;
      return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:00`;
    } catch {
      // A zone name this browser does not know: use the offset.
    }
  }
  const local = new Date(now + offsetMs(f));
  return Number.isNaN(local.getTime()) ? null : `${local.toISOString().slice(0, 13)}:00`;
}

/**
 * A saved forecast as it reads at `now`: hours that have ended and days that are over are dropped, and a reading
 * from an earlier hour gives way to the forecast for this one.
 */
export function upToDate(f: Forecast, now: number): Forecast {
  const nowHour = hourAt(f, now);
  if (!nowHour) return f;
  const hours = f.allHours.filter((h) => h.time >= nowHour).slice(0, 48);
  const days = f.days.filter((d) => d.date >= nowHour.slice(0, 10));
  const first = hours[0];
  if (!first || days.length === 0) return f;
  const fresh = now - f.fetchedAt <= FRESH_MS || f.current.time.slice(0, 13) >= nowHour.slice(0, 13);
  const current: Current = fresh
      ? f.current
      : {
          time: first.time,
          temp: first.temp,
          feels: first.feels,
          humidity: first.humidity,
          code: first.code,
          isDay: first.isDay ?? isDaylight(first.time, f.days),
          wind: first.wind,
          gust: first.gust,
          dir: first.dir,
          dew: first.dew,
        };
  return { ...f, current, hours, days, currentIsForecast: !fresh };
}
