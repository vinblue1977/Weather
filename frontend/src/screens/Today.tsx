import type { City } from '../cities';
import { AlertBanner } from '../components/AlertBanner';
import { Header } from '../components/Header';
import { Loading, RetryCard } from '../components/Status';
import { Facts } from '../components/Facts';
import { ForecastDay } from '../components/ForecastDay';
import { HourStrip } from '../components/HourStrip';
import { OfflineNotice } from '../components/OfflineNotice';
import { useActiveAlerts, useCities, useForecasts, useOnline } from '../hooks';
import { alertsOfflineText, offlineText } from '../offlineCache';
import { describeCode } from '../weather/codes';
import { chips, headline, tiles, summaryFacts, tonightTip, tempRange } from '../weather/summary';
import type { Forecast } from '../weather/types';
import { cityStore } from '../data';
import { useMemo, useState } from 'preact/hooks';

function updated(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function Menu() {
  return <a class="ib" href="#/settings" aria-label="Settings">☰</a>;
}
function Plus() {
  return <a class="ib" href="#/cities/add" aria-label="Add a city">＋</a>;
}

export function Today() {
  const { cities } = useCities();
  const city = cityStore.selected();
  if (!city || cities.length === 0) {
    return (
      <>
        <Header left={<Menu />} title="Weather" right={<Plus />} />
        <div class="card status">
          <p class="status-title">Where to?</p>
          <p class="muted">Add a US city or ZIP code to see its forecast.</p>
          <a class="btn" href="#/cities/add">Add a city</a>
        </div>
      </>
    );
  }
  return <CityToday city={city} />;
}

function CityToday({ city }: { city: City }) {
  const { data, failed, stale, retry } = useForecasts([city]);
  const alerts = useActiveAlerts(useMemo(() => [city], [city.id]));
  const f = data[city.id];
  const online = useOnline();
  return (
    <>
      <Header left={<Menu />} title={city.name} sub={f ? `Updated ${updated(f.fetchedAt)}${f.source === 'nws' ? ' · From NWS' : ''}${stale[city.id] ? " · Couldn't refresh" : ''}` : undefined} right={<Plus />} />
      {f && stale[city.id] ? (
        <OfflineNotice text={offlineText(online, f.fetchedAt, Date.now())} />
      ) : alerts.failed ? (
        <OfflineNotice text={alertsOfflineText(online, alerts.checkedAt, Date.now())} />
      ) : null}
      <AlertBanner alerts={alerts.byCity[city.id]} />
      {f ? <Body key={city.id} f={f} /> : failed[city.id] ? <RetryCard onRetry={retry} online={online} /> : <Loading what="forecast" />}
    </>
  );
}

function Body({ f }: { f: Forecast }) {
  const cond = describeCode(f.current.code, f.current.isDay);
  const [openDay, setOpenDay] = useState<string | null>(null);
  const today = f.days[0];
  const t = tiles(f.current, f.hours);
  const tip = tonightTip(f.hours);
  const range = tempRange(f.days);
  const span = range.max - range.min || 1;
  return (
    <>
      <section class="now">
        <div class="nowrow">
          <div>
            <div class="t">{Math.round(f.current.temp)}<sup>°F</sup></div>
            <div class="cond">{headline(f.current, f.hours)}</div>
          </div>
          <div class="icon" aria-hidden="true">{cond.emoji}</div>
        </div>
        <Facts facts={summaryFacts(cond.label, f.current.feels, today)} />
      </section>

      <section class="stats" aria-label="Rain, wind and humidity">
        <div class="stat">
          <div class="stat-v">{t.rainChance ?? '–'}<small>%</small></div>
          <div class="sl">Rain next 24 h</div>
          {t.rainIn === null ? null : <div class="sn">{t.rainIn} in</div>}
        </div>
        <div class="stat">
          <div class="stat-v">{t.windNow ?? '–'}<small> mph</small></div>
          <div class="sl">{t.windDir ? `Wind ${t.windDir}` : 'Wind'}</div>
          {t.gust === null ? null : <div class="sn">Gusts {t.gust} mph</div>}
        </div>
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

      <section class="card">
        <h2>Next hours</h2>
        <HourStrip hours={f.hours} />
        <div class="chips">
          {chips(f.hours).map((c) => (
            <div class={`chip ${c.kind}`}>● {c.text}</div>
          ))}
        </div>
      </section>

      <section class="tip"><span aria-hidden="true">{tip.emoji}</span><div><b>{tip.title}</b><small>{tip.text}</small></div></section>

      <section class="card fc">
        <h2>10-day forecast</h2>
        {f.days.map((d, i) => (
          <ForecastDay day={d} index={i} allHours={f.allHours} min={range.min} span={span} open={openDay === d.date} onToggle={() => setOpenDay(openDay === d.date ? null : d.date)} />
        ))}
      </section>
    </>
  );
}
