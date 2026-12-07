import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';

import { humidityOutlook, rainOutlook, snowOutlook, windOutlook } from '../weather/outlook';
import { fmtAmount, fmtHour, type Tiles } from '../weather/summary';
import type { Current, Hour } from '../weather/types';
import { Stat } from './Stat';

type Panel = 'rain' | 'wind' | 'humidity' | 'snow';

const LABELS: Record<Panel, string> = { rain: 'Rain details', wind: 'Wind details', humidity: 'Humidity details', snow: 'Snow details' };

const mph = (v: number | null) => (v === null ? '–' : `${Math.round(v)} mph`);
const degrees = (v: number | null) => (v === null ? '–' : `${Math.round(v)}°`);

/** The hours named under a chart: now and every sixth one. */
const marks = (hours: Hour[]) => hours.filter((_, i) => i % 6 === 0);
const markName = (h: Hour, i: number) => (i === 0 ? 'Now' : fmtHour(h.time));

/** "Now" and every sixth hour under a chart. */
function Axis({ hours }: { hours: Hour[] }) {
  return (
    <div class="axis" aria-hidden="true">
      {marks(hours).map((h, i) => <span key={h.time}>{markName(h, i)}</span>)}
    </div>
  );
}

function RainDetails({ hours, total }: { hours: Hour[]; total: number | null }) {
  const r = rainOutlook(hours);
  const trace = r.wet && total !== null && total < 0.005;
  return (
    <>
      <h2 class="otitle">{r.title}</h2>
      <p class="osub">Chance of rain or snow, next 24 hours</p>
      <div class="bars" role="img" aria-label={r.peakChance === null ? 'No chance data' : `Highest chance ${r.peakChance}%`}>
        {r.hours.map((h) => (
          <span key={h.time} class="bar wet" style={{ height: `${h.pop ?? 0}%` }} />
        ))}
      </div>
      <Axis hours={r.hours} />
      <div class="sts">
        <Stat label="Rain total" value={trace ? 'Trace' : fmtAmount(total)} />
        <Stat label="Wettest hour" value={r.wettest ? `${fmtHour(r.wettest.time)} · ${fmtAmount(r.wettest.rain)}` : total === null || trace ? '–' : 'None'} />
        {r.change ? <Stat label={r.change.label} value={fmtHour(r.change.time)} /> : null}
      </div>
      <a class="olink" href="#/map">See radar on Map ›</a>
    </>
  );
}

function WindDetails({ hours, current }: { hours: Hour[]; current: Current }) {
  const w = windOutlook(hours, current);
  const pct = (v: number | null) => `${((v ?? 0) / (w.scale || 1)) * 100}%`;
  return (
    <>
      <h2 class="otitle">{w.title}</h2>
      <p class="osub">
        Next 24 hours, mph · <i class="key speed" /> wind {w.gust === null ? null : <><i class="key peak" /> gusts</>}
      </p>
      <div class="bars" role="img" aria-label={w.title}>
        {w.hours.map((h) => (
          <span key={h.time} class="barbox">
            <span class="bar peak" style={{ height: pct(h.gust) }} />
            <span class="bar speed" style={{ height: pct(h.wind) }} />
          </span>
        ))}
      </div>
      <Axis hours={w.hours} />
      <div class="sts">
        <Stat label="Strongest wind" value={mph(w.wind)} />
        <Stat label="Top gust" value={mph(w.gust)} />
        <Stat label="Strongest from" value={w.from || '–'} />
      </div>
      <a class="olink" href="#/map?layer=wind">See wind on Map ›</a>
    </>
  );
}

function HumidityDetails({ hours, current }: { hours: Hour[]; current: Current }) {
  const o = humidityOutlook(hours, current);
  const at = (h: Hour | null) => (h ? `${h === o.hours[0] ? 'Now' : fmtHour(h.time)} · ${Math.round(h.humidity as number)}%` : '–');
  const range = o.dewRange;
  return (
    <>
      <h2 class="otitle">{o.title}</h2>
      {o.comfort ? <p class="osub">{o.comfort}</p> : null}
      <p class="olabel">Humidity, next 24 hours</p>
      <div class="bars" role="img" aria-label={o.most && o.least ? `Humidity from ${Math.round(o.least.humidity as number)}% to ${Math.round(o.most.humidity as number)}%` : 'No humidity data'}>
        {o.hours.map((h) => (
          <span key={h.time} class="bar moist" style={{ height: `${h.humidity ?? 0}%` }} />
        ))}
      </div>
      <Axis hours={o.hours} />
      <p class="olabel">Dew point</p>
      <div class="dews" role="img" aria-label={`Dew point: ${marks(o.hours).map((h, i) => `${markName(h, i)} ${h.dew === null ? 'unknown' : degrees(h.dew)}`).join(', ')}`}>
        {marks(o.hours).map((h) => <span key={h.time}>{degrees(h.dew)}</span>)}
      </div>
      <div class="sts">
        <Stat label="Most humid" value={at(o.most)} />
        <Stat label="Least humid" value={at(o.least)} />
        <Stat label="Dew point range" value={!range ? '–' : range.min === range.max ? `${range.min}°` : `${range.min}° to ${range.max}°`} />
      </div>
    </>
  );
}

function SnowDetails({ hours, total }: { hours: Hour[]; total: number | null }) {
  const s = snowOutlook(hours, total);
  const tallest = s.snowiest ? fmtAmount(s.largest) : s.largest > 0 ? 'under 0.01 in' : null;
  return (
    <>
      <h2 class="otitle">{s.title}</h2>
      <p class="osub">Snow each hour, next 24 hours{tallest === null ? '' : ` · tallest bar ${tallest}`}</p>
      <div class="bars" role="img" aria-label={`${s.title}, ${fmtAmount(total)} in total`}>
        {s.hours.map((h) => (
          <span key={h.time} class="bar flake" style={{ height: `${((h.snow ?? 0) / (s.largest || 1)) * 100}%` }} />
        ))}
      </div>
      <Axis hours={s.hours} />
      <div class="sts">
        <Stat label="Snow total" value={fmtAmount(total)} />
        <Stat label="Snowiest hour" value={s.snowiest ? `${fmtHour(s.snowiest.time)} · ${tallest}` : '–'} />
        {s.change ? <Stat label={s.change.label} value={fmtHour(s.change.time)} /> : null}
      </div>
      <a class="olink" href="#/map">See radar on Map ›</a>
    </>
  );
}

/** Rain, wind, humidity and snow in one row. Tapping a tile opens its next 24 hours below; one at a time. */
export function StatStrip({ tiles: t, hours, current }: { tiles: Tiles; hours: Hour[]; current: Current }) {
  const [picked, setOpen] = useState<Panel | null>(null);
  const snowy = t.snowIn !== null && t.snowIn > 0;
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
            {t.rainIn === null ? null : <span class="sn">{t.rainIn} in</span>}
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
            <span class="stat-v">{t.snowIn}<small> in</small></span>
            <span class="sl">Snow</span>
            <span class="sn">{t.snowWhen}</span>
          </>
        )) : null}
      </section>
      {open ? (
        <div class="card" id="stat-details" role="region" aria-label={LABELS[open]}>
          {open === 'rain' ? <RainDetails hours={hours} total={t.rainIn} /> : null}
          {open === 'wind' ? <WindDetails hours={hours} current={current} /> : null}
          {open === 'humidity' ? <HumidityDetails hours={hours} current={current} /> : null}
          {open === 'snow' ? <SnowDetails hours={hours} total={t.snowIn} /> : null}
        </div>
      ) : null}
    </>
  );
}
