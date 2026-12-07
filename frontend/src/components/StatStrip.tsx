import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';

import { rainOutlook, windOutlook } from '../weather/outlook';
import { fmtAmount, fmtHour, type Tiles } from '../weather/summary';
import type { Current, Hour } from '../weather/types';
import { Stat } from './Stat';

type Panel = 'rain' | 'wind';

const mph = (v: number | null) => (v === null ? '–' : `${Math.round(v)} mph`);

/** "Now" and every sixth hour under a chart. */
function Axis({ hours }: { hours: Hour[] }) {
  return (
    <div class="axis" aria-hidden="true">
      {hours.map((h, i) => (i % 6 === 0 ? <span key={h.time}>{i === 0 ? 'Now' : fmtHour(h.time)}</span> : null))}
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

/** Rain, wind, humidity and snow in one row. Tapping Rain or Wind opens its next 24 hours below; one at a time. */
export function StatStrip({ tiles: t, hours, current }: { tiles: Tiles; hours: Hour[]; current: Current }) {
  const [open, setOpen] = useState<Panel | null>(null);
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
        <div class="stat">
          <div class="stat-v">{t.humidity ?? '–'}<small>%</small></div>
          <div class="sl">Humidity</div>
          {t.dew === null ? null : <div class="sn">Dew point {t.dew}°</div>}
        </div>
        {t.snowIn !== null && t.snowIn > 0 ? (
          <div class="stat">
            <div class="stat-v">{t.snowIn}<small> in</small></div>
            <div class="sl">Snow</div>
            <div class="sn">{t.snowWhen}</div>
          </div>
        ) : null}
      </section>
      {open ? (
        <div class="card" id="stat-details" role="region" aria-label={open === 'rain' ? 'Rain details' : 'Wind details'}>
          {open === 'rain' ? <RainDetails hours={hours} total={t.rainIn} /> : <WindDetails hours={hours} current={current} />}
        </div>
      ) : null}
    </>
  );
}
