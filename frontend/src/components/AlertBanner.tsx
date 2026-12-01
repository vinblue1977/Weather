import { isUrgent, SEVERITY_RANK, stillActive, untilText, type WeatherAlert } from '../weather/alerts';

/** The most serious alert for the city on Today; nothing when there is none worth interrupting for (Minor and Unknown stay on the Alerts screen). */
export function AlertBanner({ alerts, now = Date.now() }: { alerts: WeatherAlert[] | undefined; now?: number }) {
  const shown = stillActive(alerts, now).filter((a) => SEVERITY_RANK[a.severity] >= SEVERITY_RANK.Moderate);
  const top = shown[0];
  if (!top) return null;
  const more = shown.length - 1;
  const urgent = isUrgent(top);
  const detail = [untilText(top.ends, now), top.area].filter(Boolean).join(' · ');
  return (
    <div role={urgent ? 'alert' : undefined}>
      <a class={`banner ${urgent ? 'urgent' : 'caution'}`} href="#/alerts">
        <span class="mark" aria-hidden="true">⚠</span>
        <span class="msg">
          <b>{top.event}</b>
          <small>{detail || 'In effect now'}</small>
        </span>
        <span class="go">{more > 0 ? `+${more} more` : 'Details'} ›</span>
      </a>
    </div>
  );
}
