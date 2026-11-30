export interface Current {
  time: string;
  temp: number;
  feels: number;
  /** Fields the API did not report are null, never a made-up zero. */
  humidity: number | null;
  code: number;
  isDay: boolean;
  wind: number | null;
  gust: number | null;
  dir: number | null;
}

export interface Hour {
  /** Local time at the place, `YYYY-MM-DDTHH:00`. */
  time: string;
  temp: number;
  feels: number;
  /** Chance of precipitation, 0-100; null when unknown. */
  pop: number | null;
  /** Inches, rain plus showers; null when unknown. */
  rain: number | null;
  /** Inches; null when unknown. */
  snow: number | null;
  wind: number | null;
  gust: number | null;
  dir: number | null;
  /** -1 when unknown. */
  code: number;
  humidity: number | null;
  dew: number | null;
}

export interface Day {
  /** `YYYY-MM-DD` */
  date: string;
  code: number;
  hi: number;
  lo: number;
  pop: number | null;
  rain: number | null;
  snow: number | null;
}

export interface Forecast {
  /** When this data was fetched, ms since epoch. */
  fetchedAt: number;
  current: Current;
  /** Starts at the current hour. */
  hours: Hour[];
  days: Day[];
}

export type ErrorCode = 'network' | 'bad-response' | 'not-found' | 'invalid-input' | 'aborted';

/** The only error type the data layer throws; its message is never shown to people. */
export class WeatherError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode) {
    super(code);
    this.name = 'WeatherError';
    this.code = code;
  }
}

export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

export interface Place {
  name: string;
  /** Two-letter code, or the full name when the code is unknown. */
  state: string;
  stateName: string;
  county: string;
  lat: number;
  lon: number;
}
