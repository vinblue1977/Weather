import { codePrecip, describeCode } from './codes';
import type { Current, Day, Hour } from './types';

export type Wet = 'rain' | 'snow' | null;

/** What is falling in an hour: measured amounts first, then the weather code. */
export function hourWet(h: Hour): Wet {
  if ((h.snow ?? 0) >= 0.01) return 'snow';
  if ((h.rain ?? 0) >= 0.005) return 'rain';
  return codePrecip(h.code);
}

const AHEAD = 24;

/** "2026-11-29T21:00" -> "9 PM". Works on the place's local time string, so no time zone maths. */
export function fmtHour(time: string): string {
  const m = /^\d{4}-\d{2}-\d{2}T(\d{2})/.exec(time);
  if (!m) return '';
  const hour = Number(m[1]);
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** "2026-11-29T06:52" -> "6:52 AM"; empty when it does not parse. */
export function fmtClock(time: string | null): string {
  const m = time ? /^\d{4}-\d{2}-\d{2}T(\d{2}):(\d{2})/.exec(time) : null;
  if (!m) return '';
  const hour = Number(m[1]);
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:${m[2]} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** An hour is day when its half-hour mark falls between that date's sunrise and sunset; day when they are unknown. Times are local strings, so they compare. */
export function isDaylight(time: string, days: Day[]): boolean {
  const day = days.find((d) => time.startsWith(d.date));
  if (!day?.sunrise || !day.sunset) return true;
  const mid = `${time.slice(0, 13)}:30`;
  return mid >= day.sunrise && mid < day.sunset;
}

/** The hours that fall on a local date (`YYYY-MM-DD`), in order. */
export function dayHours(all: Hour[], date: string): Hour[] {
  return all.filter((h) => h.time.startsWith(`${date}T`));
}

/** Inches for people: "None" under 0.005, one decimal from 0.1 up, two below; "–" when unknown. */
export function fmtAmount(inches: number | null): string {
  if (inches === null) return '–';
  if (inches < 0.005) return 'None';
  return `${inches >= 0.1 ? inches.toFixed(1) : inches.toFixed(2)} in`;
}

/** The day's strongest wind and gust: the daily maxima when sent, else the hourly ones; null when unknown. */
export function dayWind(day: Day, hours: Hour[]): { wind: number | null; gust: number | null } {
  const max = (vals: (number | null)[]): number | null => {
    const known = vals.filter((v): v is number => v !== null);
    return known.length > 0 ? Math.max(...known) : null;
  };
  return {
    wind: day.windMax ?? max(hours.map((h) => h.wind)),
    gust: day.gustMax ?? max(hours.map((h) => h.gust)),
  };
}

/** The direction (degrees) at the hour with the strongest wind, earliest on a tie; null when no hour has both. */
export function peakWindDir(hours: Hour[]): number | null {
  let best: Hour | null = null;
  for (const h of hours) {
    if (h.wind === null || h.dir === null) continue;
    if (best === null || h.wind > (best.wind ?? -1)) best = h;
  }
  return best?.dir ?? null;
}

/** One item of the Today sub-line. `key` says which item it is, so narrow screens can drop the least important first. */
export interface Fact {
  key: 'label' | 'feels' | 'hi' | 'lo';
  /** Dim words such as "Feels like" or "H"; empty for the bare condition word. */
  label: string;
  /** The figure, shown bright; empty for the condition word, which is all label. */
  value: string;
}

const deg = (n: number) => `${Math.round(n)}°`;

const hiLoFacts = (today?: { hi: number; lo: number }): Fact[] =>
  today ? [{ key: 'hi', label: 'H', value: deg(today.hi) }, { key: 'lo', label: 'L', value: deg(today.lo) }] : [];

/** The sub-line under the headline, most important last: condition, feels like, high, low. High and low are left out until the day is known. */
export function summaryFacts(condition: string, feels: number, today?: { hi: number; lo: number }): Fact[] {
  return [{ key: 'label', label: condition, value: '' }, { key: 'feels', label: 'Feels like', value: deg(feels) }, ...hiLoFacts(today)];
}

/** The detail line of a city row: condition, high and low (no "feels like"). */
export function cityFacts(condition: string, today?: { hi: number; lo: number }): Fact[] {
  return [{ key: 'label', label: condition, value: '' }, ...hiLoFacts(today)];
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function weekday(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) return '';
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? '';
}

const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

/** The direction the wind blows FROM, as a compass point. */
export function compass(deg: number | null): string {
  if (deg === null) return '';
  const i = Math.round((((deg % 360) + 360) % 360) / 22.5) % 16;
  return POINTS[i] ?? 'N';
}

export interface Phase {
  kind: 'rain' | 'snow';
  /** Index of the first wet hour of this phase within the window. */
  start: number;
  /** Index after the last wet hour (exclusive). */
  end: number;
}

/** Runs of rain or snow within the next 24 hours. */
export function phases(hours: Hour[]): Phase[] {
  const out: Phase[] = [];
  const win = hours.slice(0, AHEAD);
  win.forEach((h, i) => {
    const w = hourWet(h);
    if (!w) return;
    const last = out[out.length - 1];
    if (last && last.kind === w && last.end === i) last.end = i + 1;
    else out.push({ kind: w, start: i, end: i + 1 });
  });
  return out;
}

/** When a phase stops; undefined when it is still falling past the 24-hour window or the forecast runs out. */
export function phaseEnd(hours: Hour[], p: Phase): string | undefined {
  const next = hours[p.end];
  return next && hourWet(next) !== p.kind ? next.time : undefined;
}

/** "Rain until 8 PM", "Snow from 8 PM": one chip per phase, at most one per kind. */
export function chips(hours: Hour[]): { kind: 'rain' | 'snow'; text: string }[] {
  const seen = new Set<string>();
  const out: { kind: 'rain' | 'snow'; text: string }[] = [];
  for (const p of phases(hours)) {
    if (seen.has(p.kind)) continue;
    seen.add(p.kind);
    const label = p.kind === 'rain' ? 'Rain' : 'Snow';
    const endTime = phaseEnd(hours, p);
    if (p.start <= 0) out.push({ kind: p.kind, text: endTime ? `${label} until ${fmtHour(endTime)}` : `${label} all day` });
    else out.push({ kind: p.kind, text: `${label} from ${fmtHour(hours[p.start]?.time ?? '')}` });
  }
  return out;
}

/** A dry hour with at least this chance of precipitation, in air this cold, could bring a few flakes. */
const FLURRY_POP = 10;
const FLURRY_MAX_TEMP_F = 37;

/**
 * "Flurries possible around 5 PM": the forecast says no snow or rain will fall, but at least two dry hours within
 * three hours of each other are cold enough with a small chance of precipitation. Null when anything is forecast
 * to fall in the next 24 hours, since the chips for that already say so.
 */
export function flurriesChip(hours: Hour[]): { kind: 'snow'; text: string } | null {
  const win = hours.slice(0, AHEAD);
  if (win.some((h) => hourWet(h) !== null)) return null;
  const likely = win.filter((h) => (h.pop ?? 0) >= FLURRY_POP && h.temp <= FLURRY_MAX_TEMP_F);
  const peak = likely.reduce<Hour | null>((best, h) => (best === null || (h.pop ?? 0) > (best.pop ?? 0) ? h : best), null);
  if (!peak) return null;
  const at = win.indexOf(peak);
  const near = likely.filter((h) => Math.abs(win.indexOf(h) - at) <= 3);
  return near.length >= 2 ? { kind: 'snow', text: `Flurries possible around ${fmtHour(peak.time)}` } : null;
}

/** The one-line headline, derived from what is falling now and what comes next. */
export function headline(current: Current, hours: Hour[]): string {
  const win = hours.slice(0, AHEAD);
  const nowWet = win.length > 0 && hourWet(win[0] as Hour) ? hourWet(win[0] as Hour) : null;
  const later = win.map(hourWet).find((w, i) => i > 0 && w !== null && w !== nowWet) ?? null;
  const dryAfter = nowWet !== null && win.slice(1).some((h) => hourWet(h) === null);
  const gear = (w: Wet) => (w === 'snow' ? 'snow shovel' : 'umbrella');

  if (nowWet && later) return `${cap(gear(nowWet))} now, ${gear(later)} later`;
  if (nowWet && dryAfter) return `${cap(gear(nowWet))} now, dry later`;
  if (nowWet) return `${cap(gear(nowWet))} all day`;
  if (later) return `Dry for now, ${gear(later)} later`;

  const { kind } = describeCode(current.code, current.isDay);
  if ((current.gust ?? 0) >= 40) return 'Hold onto your hat';
  if (kind === 'fog') return 'Foggy, take it slow';
  if (kind === 'clear') return current.isDay ? 'Shades on, sky is clear' : 'Clear skies tonight';
  return 'Cloudy, but dry';
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export interface Tip {
  emoji: string;
  title: string;
  text: string;
}

/** "Tonight's tip": the single most useful heads-up from the next 12 hours. */
export function tonightTip(hours: Hour[]): Tip {
  const title = "Tonight's tip";
  const win = hours.slice(0, 12);
  const kinds = win.map(hourWet);

  // Snow following rain with freezing air: wet roads turn to ice.
  const firstRain = kinds.indexOf('rain');
  const snowAfter = kinds.findIndex((k, i) => k === 'snow' && firstRain >= 0 && i > firstRain && (win[i]?.temp ?? 99) <= 34);
  const freezeAfterWet = win.findIndex((h, i) => i > 0 && kinds[i] === null && h.temp <= 32 && kinds.slice(0, i).includes('rain'));
  const iceStart = snowAfter >= 0 ? snowAfter : freezeAfterWet;
  if (iceStart >= 0) {
    return { emoji: '🧂', title, text: `Roads may ice up after ${fmtHour(win[iceStart]?.time ?? '')}. Leave early or stay in.` };
  }
  const freezingRain = win.findIndex((h, i) => kinds[i] === 'rain' && h.temp <= 32);
  if (freezingRain >= 0) {
    return { emoji: '🧊', title, text: `Freezing rain is possible from ${fmtHour(win[freezingRain]?.time ?? '')}. Roads and steps can get slick.` };
  }
  if (kinds.includes('snow')) return { emoji: '🛷', title, text: 'Snow is on the way. Give yourself extra time and drive slowly.' };
  if (Math.max(...win.map((h) => h.gust ?? 0)) >= 40) return { emoji: '🌬️', title, text: 'Gusty tonight. Bring in anything loose from the porch.' };
  if (kinds.includes('rain')) return { emoji: '☔', title, text: 'Rain around. Keep an umbrella by the door.' };
  if (Math.min(...win.map((h) => h.temp)) <= 32) return { emoji: '🥶', title, text: 'Freezing tonight. Cover tender plants and let outdoor taps drip.' };
  if (Math.max(...win.map((h) => h.temp)) >= 90) return { emoji: '🥵', title, text: 'A hot one. Drink water and keep midday plans light.' };
  return { emoji: '🌙', title, text: 'A quiet night ahead. Nothing to plan around.' };
}

/** Dew point (°F) from temperature (°F) and relative humidity (%), by the Magnus formula. */
function dewPoint(temp: number, humidity: number): number {
  const c = ((temp - 32) * 5) / 9;
  const g = Math.log(humidity / 100) + (17.625 * c) / (243.04 + c);
  return ((243.04 * g) / (17.625 - g)) * 1.8 + 32;
}

/**
 * Temperature, humidity and dew point for "now", all from one source so they agree: the current reading
 * (its own dew point if it has one, else worked out), or this hour's forecast when the reading has no humidity.
 */
export function airNow(current: Current, first: Hour): Pick<Hour, 'temp' | 'humidity' | 'dew'> {
  const { temp, humidity } = current;
  if (humidity === null || humidity <= 0) return { temp: first.temp, humidity: first.humidity, dew: first.dew };
  return { temp, humidity, dew: current.dew ?? dewPoint(temp, humidity) };
}

/** Under 0.1 inches in total, as shown to two decimals, snow is only a trace. The tile and the card both ask here. */
export function isTraceSnow(total: number): boolean {
  return Math.round(total * 100) / 100 < 0.1;
}

/** A 24-hour total, written the same on a tile and its card. `wet` says it is forecast to fall even with no amount. */
export function fmtTotal(inches: number | null, wet = false): string {
  if (inches === null) return '–';
  if (inches <= 0) return wet ? 'Trace' : 'None';
  return inches < 0.01 ? '<0.01 in' : fmtAmount(inches);
}

/** Null means the API did not say; the UI shows a dash rather than 0. */
export interface Tiles {
  windNow: number | null;
  windDir: string;
  gust: number | null;
  /** Highest chance of rain or snow in the next 24 hours; null when unknown. */
  precipChance: number | null;
  /** "Rain next 24 h", "Snow next 24 h", "Rain, then snow", "Snow, then rain", or "Precipitation" when none is forecast. */
  precipLabel: string;
  /** Under the label: rain's amount, snow's time, when the second kind starts, or "None expected". Empty when unknown. */
  precipSub: string;
  humidity: number | null;
  dew: number | null;
}

function known(values: (number | null)[]): number[] {
  return values.filter((v): v is number => v !== null);
}

/** Snow of at least this many inches in 24 hours is shown as an amount; the tile and the card both ask here. */
export const SNOW_MIN_IN = 0.005;

/** Numbers for the precipitation, wind and humidity tiles (next 24 hours). */
export function tiles(current: Current, hours: Hour[]): Tiles {
  const win = hours.slice(0, AHEAD);
  const sum = (f: (h: Hour) => number | null): number | null => {
    const v = known(win.map(f));
    // Rounded only to shed floating-point dust: a little rain must not become none.
    return v.length === 0 ? null : Math.round(v.reduce((a, b) => a + b, 0) * 10000) / 10000;
  };
  const max = (vals: (number | null)[]): number | null => {
    const v = known(vals);
    return v.length === 0 ? null : Math.round(Math.max(...v));
  };
  const round = (v: number | null): number | null => (v === null ? null : Math.round(v));
  const all = phases(hours);
  const rainPhase = all.find((p) => p.kind === 'rain');
  const snowPhase = all.find((p) => p.kind === 'snow');
  const rainIn = sum((h) => h.rain);
  const snowIn = sum((h) => h.snow);
  // Amounts too small to make a wet hour can still add up to something worth saying.
  const rains = rainPhase !== undefined || (rainIn ?? 0) > 0;
  const snows = snowPhase !== undefined || (snowIn ?? 0) >= SNOW_MIN_IN;
  // With rain or snow forecast the chance is that of its own hours, not of a dry hour beside them (unless they give none).
  const wetHours = all.flatMap((p) => hours.slice(p.start, p.end));
  const chanceHours = wetHours.length > 0 ? wetHours : win;
  const from = (p: { start: number } | undefined) => (!p || p.start <= 0 ? 'Now' : fmtHour(hours[p.start]?.time ?? ''));
  let precipLabel = 'Precipitation';
  let precipSub = 'None expected';
  if (rains && snows) {
    const snowFirst = snowPhase !== undefined && (rainPhase === undefined || snowPhase.start < rainPhase.start);
    precipLabel = snowFirst ? 'Snow, then rain' : 'Rain, then snow';
    const later = snowFirst ? rainPhase : snowPhase;
    precipSub = later ? `${snowFirst ? 'Rain' : 'Snow'} from ${from(later)}` : 'Rain and snow';
  } else if (rains) {
    precipLabel = 'Rain next 24 h';
    precipSub = rainIn === null ? '' : fmtTotal(rainIn, rainPhase !== undefined);
  } else if (snows) {
    precipLabel = 'Snow next 24 h';
    // Snow can add up without any one hour having enough to give a time.
    precipSub = isTraceSnow(snowIn ?? 0) ? 'Trace' : 'Light';
    if (snowPhase) {
      const to = phaseEnd(hours, snowPhase);
      precipSub = to ? `${from(snowPhase)} – ${fmtHour(to)}` : `From ${from(snowPhase)}`;
    }
  }
  return {
    windNow: round(current.wind),
    windDir: compass(current.dir),
    gust: max([current.gust, ...win.slice(0, 6).map((h) => h.gust)]),
    precipChance: max(chanceHours.map((h) => h.pop)) ?? max(win.map((h) => h.pop)),
    precipLabel,
    precipSub,
    humidity: round(current.humidity),
    dew: round(hours[0] ? airNow(current, hours[0]).dew : null),
  };
}

/** Low/high for the bars of the 10-day list. */
export function tempRange(days: Day[]): { min: number; max: number } {
  return { min: Math.min(...days.map((d) => d.lo)), max: Math.max(...days.map((d) => d.hi)) };
}

/** Inches that fell (or will fall) in an hour: snow when there is any, else rain; 0 when unknown. */
export function hourAmount(h: Hour): number {
  return (h.snow ?? 0) >= 0.01 ? (h.snow ?? 0) : (h.rain ?? 0);
}

/** Chance (%) from which a day with nothing measured still gets an hourly chart. */
const CHANCE_MIN = 20;

/** "12 AM" for the hour that starts when `hour` (0-23) ends. */
function fmtHourEnd(hour: number): string {
  const end = (hour + 1) % 24;
  const h12 = end % 12 === 0 ? 12 : end % 12;
  return `${h12} ${end < 12 ? 'AM' : 'PM'}`;
}

/** What the day's hourly chart draws: measured precipitation, chance only, or nothing. */
export function precipMode(hours: Hour[]): 'amount' | 'chance' | null {
  if (hours.some((h) => hourWet(h) !== null)) return 'amount';
  return hours.some((h) => (h.pop ?? 0) >= CHANCE_MIN) ? 'chance' : null;
}

/** Index to scroll the chart to: one hour before the first wet (or likely) hour, else the start of the day. */
export function precipStart(hours: Hour[]): number {
  const mode = precipMode(hours);
  const first = hours.findIndex((h) => (mode === 'amount' ? hourWet(h) !== null : (h.pop ?? 0) >= CHANCE_MIN));
  return Math.max(0, first - 1);
}

/** The line above the hourly chart: "Snow 2 AM – 11 AM · 3.1 in total", or the peak chance when nothing is measured. */
export function precipSummary(hours: Hour[]): string | null {
  const mode = precipMode(hours);
  if (mode === null) return null;
  if (mode === 'chance') {
    const peak = hours.reduce<Hour | null>((best, h) => (best === null || (h.pop ?? 0) > (best.pop ?? 0) ? h : best), null);
    return peak ? `Up to ${Math.round(peak.pop ?? 0)}% chance around ${fmtHour(peak.time)}` : null;
  }
  const wet = hours.map((h) => ({ h, kind: hourWet(h) })).filter((w) => w.kind !== null);
  const first = wet[0];
  const last = wet[wet.length - 1];
  if (!first || !last) return null;
  const kinds = (['snow', 'rain'] as const).filter((k) => wet.some((w) => w.kind === k));
  const name = kinds.length === 2 ? 'Snow and rain' : kinds[0] === 'snow' ? 'Snow' : 'Rain';
  const totals = kinds
    .map((k) => {
      const sum = wet.filter((w) => w.kind === k).reduce((t, w) => t + hourAmount(w.h), 0);
      return sum >= 0.005 ? `${fmtAmount(sum)}${kinds.length === 2 ? ` ${k}` : ''}` : null;
    })
    .filter((t): t is string => t !== null);
  const lastHour = Number(/T(\d{2})/.exec(last.h.time)?.[1] ?? 0);
  return `${name} ${fmtHour(first.h.time)} – ${fmtHourEnd(lastHour)}${totals.length > 0 ? ` · ${totals.join(', ')} total` : ''}`;
}
