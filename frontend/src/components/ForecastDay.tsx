import { describeCode } from '../weather/codes';
import { compass, dayHours, dayWind, fmtAmount, fmtClock, weekday } from '../weather/summary';
import type { Day, Hour } from '../weather/types';
import { TempChart } from './TempChart';

interface Props {
  day: Day;
  index: number;
  allHours: Hour[];
  min: number;
  span: number;
  open: boolean;
  onToggle: () => void;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div class="st">
      <div class="sl">{label}</div>
      <div class="sv">{value}</div>
    </div>
  );
}

/** One row of the 10-day forecast: a button that opens that day's details right under it. */
export function ForecastDay({ day, index, allHours, min, span, open, onToggle }: Props) {
  const cond = describeCode(day.code);
  const name = index === 0 ? 'Today' : weekday(day.date);
  const panelId = `day-${day.date}`;
  const hours = open ? dayHours(allHours, day.date) : [];
  const wind = open ? dayWind(day, hours) : { wind: null, gust: null };
  const dir = hours.find((h) => h.dir !== null)?.dir ?? null;
  return (
    <div class="dw">
      <button type="button" class="d" aria-expanded={open} aria-controls={panelId} onClick={onToggle}>
        <b>{name}</b>
        <div aria-hidden="true">{cond.emoji}</div>
        <div class="p">{day.pop === null ? '–' : day.pop >= 10 ? `${Math.round(day.pop)}%` : ''}</div>
        <div class="r"><i style={{ left: `${((day.lo - min) / span) * 100}%`, right: `${100 - ((day.hi - min) / span) * 100}%` }} /></div>
        <div class="tt"><b>{Math.round(day.hi)}°</b> {Math.round(day.lo)}°<span class={open ? 'chev up' : 'chev'} aria-hidden="true">›</span></div>
      </button>
      {open ? (
        <div class="dp" id={panelId} role="region" aria-label={`${name} details`}>
          <div class="dh"><span aria-hidden="true">{cond.emoji}</span> {cond.label}</div>
          {hours.length >= 2 ? <TempChart hours={hours} metric="temp" startLabel={null} /> : null}
          <div class="sts">
            <Stat label="High / Low" value={`${Math.round(day.hi)}° / ${Math.round(day.lo)}°`} />
            <Stat label="Precip chance" value={day.pop === null ? '–' : `${Math.round(day.pop)}%`} />
            <Stat label="Rain" value={fmtAmount(day.rain)} />
            <Stat label="Snow" value={fmtAmount(day.snow)} />
            <Stat label="Wind" value={wind.wind === null ? '–' : `${Math.round(wind.wind)} mph${dir === null ? '' : ` ${compass(dir)}`}`} />
            <Stat label="Gusts" value={wind.gust === null ? '–' : `${Math.round(wind.gust)} mph`} />
            {day.sunrise ? <Stat label="Sunrise" value={fmtClock(day.sunrise)} /> : null}
            {day.sunset ? <Stat label="Sunset" value={fmtClock(day.sunset)} /> : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
