import type { City } from './cities';

export type MinSeverity = 'Moderate' | 'Severe' | 'Extreme';
export const MIN_SEVERITIES: readonly MinSeverity[] = ['Moderate', 'Severe', 'Extreme'];

export interface Settings {
  minSeverity: MinSeverity;
  allClear: boolean;
  /** True when the server holds a push subscription for this device. */
  notifications: boolean;
}

export interface RemoteCity {
  id: string;
  name: string;
  state: string;
  lat: number;
  lon: number;
  alerts: boolean;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Fetcher = typeof fetch;

/** The device API (backend/api/handler.py). The device ID is a random UUID kept on the phone; it is the only credential. */
export function createApi(fetcher: Fetcher, origin: string, deviceId: string) {
  async function call(method: string, path: string, body?: unknown, retried = false): Promise<unknown> {
    let res: Response;
    try {
      res = await fetcher(`${origin}${path}`, {
        method,
        headers: { Authorization: `Bearer ${deviceId}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new ApiError(0, 'Could not reach the alert service');
    }
    // 403 means the server forgot this device (it expires after 90 days without use): register again, once.
    if (res.status === 403 && path !== '/device' && !retried) {
      await call('PUT', '/device');
      return call(method, path, body, true);
    }
    if (!res.ok) {
      let message = 'The alert service refused the request';
      try {
        const j: unknown = await res.json();
        if (typeof j === 'object' && j !== null && typeof (j as { error?: unknown }).error === 'string') message = (j as { error: string }).error;
      } catch {
        // keep the generic message
      }
      throw new ApiError(res.status, message);
    }
    if (res.status === 204) return null;
    try {
      return await res.json();
    } catch {
      throw new ApiError(res.status, 'Unreadable reply from the alert service');
    }
  }

  return {
    register: () => call('PUT', '/device') as Promise<Settings>,
    forget: () => call('DELETE', '/device'),
    getSettings: () => call('GET', '/settings') as Promise<Settings>,
    putSettings: (s: Partial<Pick<Settings, 'minSeverity' | 'allClear'>>) => call('PUT', '/settings', s) as Promise<Settings>,
    putSubscription: (sub: PushSubscriptionJSON) => call('PUT', '/subscription', sub),
    deleteSubscription: () => call('DELETE', '/subscription'),
    test: () => call('POST', '/test'),
    listCities: () => call('GET', '/cities') as Promise<RemoteCity[]>,
    addCity: (c: Pick<City, 'name' | 'state' | 'lat' | 'lon' | 'alerts'>) => call('POST', '/cities', c) as Promise<RemoteCity>,
    setCityAlerts: (id: string, alerts: boolean) => call('PATCH', `/cities/${id}`, { alerts }),
    removeCity: (id: string) => call('DELETE', `/cities/${id}`),
  };
}

export type Api = ReturnType<typeof createApi>;
