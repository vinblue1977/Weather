import { isDaylight } from './summary';
import type { Current, Forecast } from './types';

const HOUR_MS = 3_600_000;

/**
 * How far the place's clock is ahead of UTC, in ms. Forecasts saved before `utcOffset` was kept (or sent without it)
 * work it out from the local time of the reading and when it was fetched; US offsets are whole hours, and the
 * 5 minutes allow for a phone clock that runs a little slow.
 */
function offsetMs(f: Forecast): number {
  if (f.utcOffset !== undefined) return f.utcOffset * 1000;
  return Math.ceil((Date.parse(`${f.current.time}Z`) - f.fetchedAt - 5 * 60_000) / HOUR_MS) * HOUR_MS;
}

/**
 * A saved forecast as it reads at `now`: hours that have ended and days that are over are dropped, and a reading
 * from an earlier hour gives way to the forecast for this one.
 */
export function upToDate(f: Forecast, now: number): Forecast {
  const local = new Date(now + offsetMs(f));
  if (Number.isNaN(local.getTime())) return f;
  const nowHour = `${local.toISOString().slice(0, 13)}:00`;
  const hours = f.allHours.filter((h) => h.time >= nowHour).slice(0, 48);
  const days = f.days.filter((d) => d.date >= nowHour.slice(0, 10));
  const first = hours[0];
  if (!first || days.length === 0) return f;
  const current: Current =
    f.current.time.slice(0, 13) >= nowHour.slice(0, 13)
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
        };
  return { ...f, current, hours, days };
}
