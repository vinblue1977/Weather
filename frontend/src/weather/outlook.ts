import { chips, compass, fmtHour, peakWindDir, phaseEnd, phases } from './summary';
import type { Current, Hour } from './types';

const AHEAD = 24;
/** Below this chance, with nothing forecast to fall, the card says no rain is expected. */
const POSSIBLE = 20;

function highest(hours: Hour[], value: (h: Hour) => number | null): Hour | null {
  let best: Hour | null = null;
  for (const h of hours) {
    const v = value(h);
    if (v !== null && (best === null || v > (value(best) as number))) best = h;
  }
  return best;
}

/** What the Rain card on Today says about the next 24 hours. */
export function rainOutlook(all: Hour[]) {
  const hours = all.slice(0, AHEAD);
  const pops = hours.map((h) => h.pop).filter((v): v is number => v !== null);
  const peakChance = pops.length > 0 ? Math.round(Math.max(...pops)) : null;
  const phase = phases(all).find((p) => p.kind === 'rain');
  // With no rain coming, name the snow rather than calling its chance a chance of rain.
  const said = chips(all);
  const title =
    (said.find((c) => c.kind === 'rain') ?? said.find((c) => c.kind === 'snow'))?.text ??
    (peakChance === null ? 'No rain forecast to show' : peakChance >= POSSIBLE ? `Rain possible, up to ${peakChance}% chance` : 'No rain expected');
  // When the rain showing now stops, or when the next rain starts.
  let change: { label: 'Rain ends' | 'Rain starts'; time: string } | null = null;
  if (phase) {
    const time = phase.start > 0 ? hours[phase.start]?.time : phaseEnd(all, phase);
    if (time) change = { label: phase.start > 0 ? 'Rain starts' : 'Rain ends', time };
  }
  const top = highest(hours, (h) => h.rain);
  const wettest = top && (top.rain ?? 0) >= 0.005 ? top : null;
  // A wet hour can come from the weather code alone, with no amount to measure.
  return { hours, title, peakChance, wettest, change, wet: phase !== undefined };
}

/** What the Wind card on Today says about the next 24 hours. */
export function windOutlook(all: Hour[], current: Current) {
  const hours = all.slice(0, AHEAD);
  // The tile above counts the current reading, so "now" here does too.
  const first = hours[0];
  if (first) {
    const stronger = (current.wind ?? -1) > (first.wind ?? -1);
    hours[0] = {
      ...first,
      wind: stronger ? current.wind : first.wind,
      dir: stronger ? (current.dir ?? first.dir) : first.dir,
      gust: (current.gust ?? -1) > (first.gust ?? -1) ? current.gust : first.gust,
    };
  }
  const windiest = highest(hours, (h) => h.wind);
  const gustiest = highest(hours, (h) => h.gust);
  const wind = windiest?.wind ?? null;
  const gust = gustiest?.gust ?? null;
  const around = (h: Hour) => (h === hours[0] ? 'now' : `around ${fmtHour(h.time)}`);
  const title = gustiest
    ? `Gusts up to ${Math.round(gust as number)} mph ${around(gustiest)}`
    : windiest
      ? `Wind up to ${Math.round(wind as number)} mph ${around(windiest)}`
      : 'No wind forecast to show';
  return { hours, title, wind, gust, scale: Math.max(wind ?? 0, gust ?? 0), from: compass(peakWindDir(hours)) };
}
