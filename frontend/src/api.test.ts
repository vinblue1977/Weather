import { describe, expect, it, vi } from 'vitest';

import { ApiError, createApi } from './api';

const ID = '3b241101-e2bb-4255-8caf-4136c566a962';
const settings = { minSeverity: 'Severe', allClear: true, notifications: false };

function reply(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status });
}

describe('device API client', () => {
  it('sends the device ID as a bearer token and JSON bodies with a content type', async () => {
    const fetcher = vi.fn().mockResolvedValue(reply(200, settings));
    const api = createApi(fetcher, 'https://api.example.com', ID);
    await api.putSettings({ minSeverity: 'Extreme' });
    const [url, init] = fetcher.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.example.com/settings');
    expect(init.method).toBe('PUT');
    expect(init.headers).toMatchObject({ Authorization: `Bearer ${ID}`, 'Content-Type': 'application/json' });
    expect(init.body).toBe('{"minSeverity":"Extreme"}');
  });

  it('sends no content type or body on a GET', async () => {
    const fetcher = vi.fn().mockResolvedValue(reply(200, []));
    await createApi(fetcher, 'https://api.example.com', ID).listCities();
    const init = (fetcher.mock.calls[0] as [string, RequestInit])[1];
    expect(init.headers).not.toHaveProperty('Content-Type');
    expect(init.body).toBeUndefined();
  });

  it('registers again and retries once when the server forgot the device (403)', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(reply(403, { error: 'Unknown device' }))
      .mockResolvedValueOnce(reply(201, settings))
      .mockResolvedValueOnce(reply(200, []));
    const cities = await createApi(fetcher, 'https://api.example.com', ID).listCities();
    expect(cities).toEqual([]);
    expect(fetcher.mock.calls.map((c) => `${(c[1] as RequestInit).method} ${c[0] as string}`)).toEqual([
      'GET https://api.example.com/cities',
      'PUT https://api.example.com/device',
      'GET https://api.example.com/cities',
    ]);
  });

  it('retries only once when the retry is refused again', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(reply(403, { error: 'Unknown device' }))
      .mockResolvedValueOnce(reply(201, settings))
      .mockResolvedValue(reply(403, { error: 'Unknown device' }));
    await expect(createApi(fetcher, 'https://api.example.com', ID).getSettings()).rejects.toMatchObject({ status: 403 });
    expect(fetcher).toHaveBeenCalledTimes(3); // the call, the registration, the retry
  });

  it('gives up when registering again is refused', async () => {
    const fetcher = vi.fn().mockResolvedValue(reply(403, { error: 'Unknown device' }));
    await expect(createApi(fetcher, 'https://api.example.com', ID).getSettings()).rejects.toMatchObject({ status: 403 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('does not loop when registration itself is refused', async () => {
    const fetcher = vi.fn().mockResolvedValue(reply(429, { error: 'Too many new devices today' }));
    await expect(createApi(fetcher, 'https://api.example.com', ID).register()).rejects.toMatchObject({ status: 429, message: 'Too many new devices today' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('turns a network failure into status 0 and an empty 204 into null', async () => {
    const down = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(createApi(down, 'https://api.example.com', ID).test()).rejects.toBeInstanceOf(ApiError);
    await expect(createApi(down, 'https://api.example.com', ID).test()).rejects.toMatchObject({ status: 0 });
    const none = vi.fn().mockResolvedValue(reply(204));
    expect(await createApi(none, 'https://api.example.com', ID).removeCity('abc123abc123')).toBeNull();
  });

  it('uses a generic message when an error reply is not the expected JSON', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response('<html>', { status: 502 }));
    await expect(createApi(fetcher, 'https://api.example.com', ID).getSettings()).rejects.toMatchObject({
      status: 502,
      message: 'The alert service refused the request',
    });
  });
});

describe('deleting this device', () => {
  const make = (fetcher: typeof fetch, mayRegister?: () => boolean) => createApi(fetcher, 'https://api.example.com', ID, mayRegister);
  const sent = (fetcher: ReturnType<typeof vi.fn>) => fetcher.mock.calls.map((c) => `${(c[1] as RequestInit).method} ${new URL(c[0] as string).pathname}`);

  it('sends DELETE /device as this device, and nothing can be sent afterwards', async () => {
    const fetcher = vi.fn().mockResolvedValue(reply(204));
    const api = make(fetcher);
    await api.forget();
    await expect(api.register()).rejects.toMatchObject({ status: 0 });
    await expect(api.listCities()).rejects.toMatchObject({ status: 0 });
    expect(sent(fetcher)).toEqual(['DELETE /device']);
    expect((fetcher.mock.calls[0] as [string, RequestInit])[1].headers).toMatchObject({ Authorization: `Bearer ${ID}` });
  });

  it('waits for a running request, including its re-registration, before deleting', async () => {
    let answer: (r: Response) => void = () => {};
    const fetcher = vi
      .fn()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => (answer = resolve)))
      .mockResolvedValueOnce(reply(201, settings))
      .mockResolvedValueOnce(reply(200, []))
      .mockResolvedValueOnce(reply(204));
    const api = make(fetcher);
    const listing = api.listCities();
    const deleting = api.forget();
    expect(fetcher).toHaveBeenCalledTimes(1);
    answer(reply(403, { error: 'Unknown device' }));
    await Promise.all([listing, deleting]);
    expect(sent(fetcher)).toEqual(['GET /cities', 'PUT /device', 'GET /cities', 'DELETE /device']);
  });

  it('counts "Unknown device" as nothing stored', async () => {
    const fetcher = vi.fn().mockResolvedValue(reply(403, { error: 'Unknown device' }));
    await expect(make(fetcher).forget()).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['offline', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a server error', () => Promise.resolve(reply(500, { error: 'Something went wrong' }))],
    ['some other 403', () => Promise.resolve(reply(403, { Message: 'Forbidden' }))],
  ])('fails on %s, and the client keeps working', async (_, first) => {
    const fetcher = vi.fn().mockImplementationOnce(first).mockResolvedValue(reply(200, []));
    const api = make(fetcher);
    await expect(api.forget()).rejects.toBeInstanceOf(ApiError);
    await expect(api.listCities()).resolves.toEqual([]);
  });

  it('does not register again when the ID has been discarded elsewhere', async () => {
    const fetcher = vi.fn().mockResolvedValue(reply(403, { error: 'Unknown device' }));
    await expect(make(fetcher, () => false).listCities()).rejects.toMatchObject({ status: 403 });
    expect(sent(fetcher)).toEqual(['GET /cities']);
  });
});
