import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';

import { humidityOutlook, rainOutlook, snowOutlook, windOutlook } from '../weather/outlook';
import { fmtHour, fmtTotal, SNOW_MIN_IN, type Tiles } from '../weather/summary';
import type { Current, Hour } from '../weather/types';

type Panel = 'rain' | 'wind' | 'humidity' | 'snow';

const LABELS: Record<Panel, string> = { rain: 'Rain details', wind: 'Wind details', humidity: 'Humidity details', snow: 'Snow details' };

const whole = (v: number | null, unit = '') => (v === null ? '–' : `${Math.round(v)}${unit}`);

/** "2026-11-30T17:00" -> "5p", short enough for a narrow column. */
const shortHour = (time: string) => fmtHour(time).replace(' AM', 'a').replace(' PM', 'p');

/** Inches in a column: "–" for none or unknown, never a zero for a little. Two decimals below `fine`. */
function cell(inches: number | null, fine: number): string {
  if (inches === null || inches <= 0) return '–';
  if (inches < 0.01) return '<.01';
  const two = Math.round(inches * 100) / 100;
  return two < fine ? two.toFixed(2).slice(1) : inches.toFixed(1);
}
const rainCell = (v: number | null) => cell(v, 1);
const snowCell = (v: number | null) => cell(v, 0.1);

/** Inches in a sentence, for screen readers. */
const spoken = (v: number | null) => (v === null ? 'unknown' : v <= 0 ? 'none' : v < 0.01 ? 'under 0.01 inches' : `${Number(v.toFixed(2))} inches`);

/** The 24-hour total under a chart. */
function Total({ inches, ahead, wet }: { inches: number | null; ahead: number; wet?: boolean }) {
  return (
    <p class="ototal">
      <span>Total, next {ahead} hours</span> <b>{fmtTotal(inches, wet)}</b>
    </p>
  );
}

interface Row<B> {
  label: string;
  /** The colour of this row's bar, shown beside the label as a key. */
  swatch?: 'f-wind' | 'f-gust';
  tone: 'main' | 'second' | 'third';
  value: (block: B) => string;
}

/**
 * One column per three hours: bars, rows of figures, then times. The grid is for the eye only;
 * screen readers get a list that says each column's time with its figures.
 */
function Columns<B extends { time: string }>({ blocks, bars, rows, say }: { blocks: B[]; bars: (block: B) => ComponentChildren; rows: Row<B>[]; say: (block: B) => string }) {
  return (
    <>
      <div class="ogw" aria-hidden="true">
        <div class="ogrid">
          <div class="orow">
            <span class="ol" />
            {blocks.map((b) => <span key={b.time} class="obar">{bars(b)}</span>)}
          </div>
          {rows.map((r) => (
            <div key={r.label} class={`orow ${r.tone}`}>
              <span class="ol">
                {r.swatch ? <i class={`oswatch ${r.swatch}`} /> : null}
                {r.label}
              </span>
              {blocks.map((b) => <span key={b.time}>{r.value(b)}</span>)}
            </div>
          ))}
          <div class="orow when">
            <span class="ol" />
            {blocks.map((b, i) => <span key={b.time}>{i === 0 ? 'Now' : shortHour(b.time)}</span>)}
          </div>
        </div>
      </div>
      <ul class="sronly" aria-label="Every 3 hours">
        {blocks.map((b, i) => <li key={b.time}>{`${i === 0 ? 'Now' : fmtHour(b.time)}: ${say(b)}`}</li>)}
      </ul>
    </>
  );
}

const fill = (kind: string, share: number) => <i class={kind} style={{ height: `${share * 100}%` }} />;

function RainDetails({ hours }: { hours: Hour[] }) {
  const r = rainOutlook(hours);
  return (
    <>
      <h2 class="otitle">{r.title}</h2>
      <p class="osub">Chance of rain or snow, and rain in inches.</p>
      <Columns
        blocks={r.blocks}
        bars={(b) => fill('f-rain', (b.pop ?? 0) / 100)}
        rows={[
          { label: 'Chance', tone: 'main', value: (b) => whole(b.pop, '%') },
          { label: 'Inches', tone: 'second', value: (b) => rainCell(b.rain) },
        ]}
        say={(b) => `chance ${b.pop === null ? 'unknown' : whole(b.pop, '%')}, rain ${spoken(b.rain)}`}
      />
      <Total inches={r.total} ahead={r.ahead} wet={r.wet} />
      <a class="olink" href="#/map">See radar on Map ›</a>
    </>
  );
}

function WindDetails({ hours, current }: { hours: Hour[]; current: Current }) {
  const w = windOutlook(hours, current);
  const share = (v: number | null) => (v ?? 0) / (w.scale || 1);
  const said = (v: number | null) => (v === null ? 'unknown' : whole(v, ' mph'));
  return (
    <>
      <h2 class="otitle">{w.title}</h2>
      <p class="osub">Speeds in mph. Gusts are short, stronger bursts.</p>
      <Columns
        blocks={w.blocks}
        bars={(b) => (
          <>
            {fill('f-gust', share(b.gust))}
            {fill('f-wind', share(b.wind))}
          </>
        )}
        rows={[
          { label: 'Wind', swatch: 'f-wind', tone: 'main', value: (b) => whole(b.wind) },
          { label: 'Gusts', swatch: 'f-gust', tone: 'second', value: (b) => whole(b.gust) },
          { label: 'From', tone: 'third', value: (b) => b.from || '–' },
        ]}
        say={(b) => `wind ${said(b.wind)}, gusts ${said(b.gust)}, from ${b.from || 'unknown'}`}
      />
      <a class="olink" href="#/map?layer=wind">See wind on Map ›</a>
    </>
  );
}

function HumidityDetails({ hours, current }: { hours: Hour[]; current: Current }) {
  const o = humidityOutlook(hours, current);
  return (
    <>
      <h2 class="otitle">{o.title}</h2>
      <p class="osub">Dew point is how much moisture is in the air.</p>
      <Columns
        blocks={o.blocks}
        bars={(b) => fill('f-humid', (b.humidity ?? 0) / 100)}
        rows={[
          { label: 'Humidity', tone: 'main', value: (b) => whole(b.humidity, '%') },
          { label: 'Dew pt', tone: 'second', value: (b) => whole(b.dew, '°') },
        ]}
        say={(b) => `humidity ${b.humidity === null ? 'unknown' : whole(b.humidity, '%')}, dew point ${b.dew === null ? 'unknown' : whole(b.dew, '°')}`}
      />
    </>
  );
}

function SnowDetails({ hours }: { hours: Hour[] }) {
  const s = snowOutlook(hours);
  if (s.noAmount) {
    return (
      <>
        <h2 class="otitle">{s.title}</h2>
        <p class="osub">Chance of snow, each 3 hours. No amount is forecast.</p>
        <Columns
          blocks={s.blocks}
          bars={(b) => fill('f-snow', (b.pop ?? 0) / 100)}
          rows={[{ label: 'Chance', tone: 'main', value: (b) => whole(b.pop, '%') }]}
          say={(b) => `chance ${b.pop === null ? 'unknown' : whole(b.pop, '%')}`}
        />
        <a class="olink" href="#/map">See radar on Map ›</a>
      </>
    );
  }
  // At least half an inch to a full bar, so a trace does not look like a storm.
  const tallest = Math.max(0.5, ...s.blocks.map((b) => b.snow ?? 0));
  return (
    <>
      <h2 class="otitle">{s.title}</h2>
      <p class="osub">Snow in inches, each 3 hours.</p>
      <Columns
        blocks={s.blocks}
        bars={(b) => fill('f-snow', (b.snow ?? 0) / tallest)}
        rows={[{ label: 'Inches', tone: 'main', value: (b) => snowCell(b.snow) }]}
        say={(b) => `snow ${spoken(b.snow)}`}
      />
      <Total inches={s.total} ahead={s.ahead} />
      <a class="olink" href="#/map">See radar on Map ›</a>
    </>
  );
}

/** Rain, wind, humidity and snow in one row. Tapping a tile opens its next 24 hours below; one at a time. */
export function StatStrip({ tiles: t, hours, current }: { tiles: Tiles; hours: Hour[]; current: Current }) {
  const [picked, setOpen] = useState<Panel | null>(null);
  // Under 0.005 inches is nothing worth a tile. Snow told only by the weather code (NWS has no amounts) gets a tile too, showing its chance.
  const measured = t.snowIn !== null && t.snowIn >= SNOW_MIN_IN;
  const snowy = measured || t.snowWet;
  // A refresh can take the snow tile away: its card goes with it, and stays closed if the snow comes back.
  const open = picked === 'snow' && !snowy ? null : picked;
  useEffect(() => {
    if (open !== picked) setOpen(open);
  }, [open, picked]);
  const tap = (panel: Panel, children: ComponentChildren) => {
    const on = open === panel;
    return (
      <button type="button" class={on ? 'stat on' : 'stat'} aria-expanded={on} aria-controls={on ? 'stat-details' : undefined} onClick={() => setOpen(on ? null : panel)}>
        {children}
        <span class="more">{on ? 'Close' : 'Details'} <span class={on ? 'chev up' : 'chev'} aria-hidden="true">›</span></span>
      </button>
    );
  };
  return (
    <>
      <section class="stats" aria-label="Rain, wind and humidity">
        {tap('rain', (
          <>
            <span class="stat-v">{t.rainChance ?? '–'}<small>%</small></span>
            <span class="sl">Rain next 24 h</span>
            {t.rainIn === null ? null : <span class="sn">{fmtTotal(t.rainIn, t.rainWet)}</span>}
          </>
        ))}
        {tap('wind', (
          <>
            <span class="stat-v">{t.windNow ?? '–'}<small> mph</small></span>
            <span class="sl">{t.windDir ? `Wind ${t.windDir}` : 'Wind'}</span>
            {t.gust === null ? null : <span class="sn">Gusts {t.gust} mph</span>}
          </>
        ))}
        {tap('humidity', (
          <>
            <span class="stat-v">{t.humidity ?? '–'}<small>%</small></span>
            <span class="sl">Humidity</span>
            {t.dew === null ? null : <span class="sn">Dew point {t.dew}°</span>}
          </>
        ))}
        {snowy ? tap('snow', (
          <>
            {measured ? (
              <span class="stat-v">{fmtTotal(t.snowIn).replace(' in', '')}<small> in</small></span>
            ) : (
              <span class="stat-v">{t.snowChance ?? '–'}{t.snowChance === null ? null : <small>%</small>}</span>
            )}
            <span class="sl">Snow</span>
            <span class="sn">{t.snowWhen}</span>
          </>
        )) : null}
      </section>
      {open ? (
        <div class="card" id="stat-details" role="region" aria-label={LABELS[open]}>
          {open === 'rain' ? <RainDetails hours={hours} /> : null}
          {open === 'wind' ? <WindDetails hours={hours} current={current} /> : null}
          {open === 'humidity' ? <HumidityDetails hours={hours} current={current} /> : null}
          {open === 'snow' ? <SnowDetails hours={hours} /> : null}
        </div>
      ) : null}
    </>
  );
}
