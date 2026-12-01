export interface Config {
  /** Null when the build has no API address: the app then works without push, sync or settings. */
  apiOrigin: string | null;
  /** Null when the build has no VAPID public key: "Enable alerts" is then unavailable. */
  vapidKey: string | null;
}

const ORIGIN = /^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/;
/** A P-256 public key: 65 bytes, URL-safe base64 without padding, is 87 characters. */
const VAPID = /^[A-Za-z0-9_-]{87}$/;

/** Reads the build-time values, ignoring anything malformed (an unusable value would only fail later, and less clearly). */
export function readConfig(env: { VITE_API_ORIGIN?: string; VITE_VAPID_PUBLIC_KEY?: string }): Config {
  const origin = (env.VITE_API_ORIGIN ?? '').trim().replace(/\/+$/, '');
  const key = (env.VITE_VAPID_PUBLIC_KEY ?? '').trim();
  return { apiOrigin: ORIGIN.test(origin) ? origin : null, vapidKey: VAPID.test(key) ? key : null };
}

export const config: Config = readConfig(import.meta.env);
