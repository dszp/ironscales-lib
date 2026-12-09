import { describe, expect, it } from 'vitest';
import { IronscalesHttp, DEFAULT_BASE_URL } from './http.js';
import { IronscalesApiError } from './errors.js';
import { fakeJwt, mockFetch, type MockFetchOptions } from './testkit.js';

const KEY = 'key-0000-not-a-real-key';
const SCOPES = ['partner.company.view', 'company.view'];

function client(m: ReturnType<typeof mockFetch>, extra: { now?: () => number; sleep?: (ms: number) => Promise<void>; baseUrl?: string } = {}) {
  return new IronscalesHttp({ apiKey: KEY, scopes: SCOPES, fetchImpl: m.fetchImpl, sleep: async () => {}, ...extra });
}

async function caught(p: Promise<unknown>): Promise<IronscalesApiError> {
  try { await p; } catch (e) { expect(e).toBeInstanceOf(IronscalesApiError); return e as IronscalesApiError; }
  throw new Error('expected a rejection');
}

describe('IronscalesHttp', () => {
  it('mints a token with exactly the configured scopes', async () => {
    const m = mockFetch({ responses: [{ body: { ok: 1 } }] });
    const h = client(m);
    expect(await h.get('/company/list/')).toEqual({ ok: 1 });
    expect(m.calls[0].method).toBe('POST');
    expect(m.calls[0].url).toBe(`${DEFAULT_BASE_URL}/get-token/`);
    expect(m.calls[0].body).toEqual({ key: KEY, scopes: SCOPES });
    expect(m.calls[1].url).toBe(`${DEFAULT_BASE_URL}/company/list/`);
    expect(m.calls[1].headers['authorization']).toMatch(/^JWT /);
  });

  it('reuses the token until 60s before its expiration, then re-mints', async () => {
    let now = Date.parse('2030-01-01T00:00:00Z');
    const exp = new Date(now + 3600_000);
    const m = mockFetch({ jwt: fakeJwt(exp), handler: () => ({ body: {} }) });
    const h = client(m, { now: () => now });
    await h.get('/a/');
    now = exp.getTime() - 61_000;
    await h.get('/b/');
    expect(m.calls.filter((c) => c.url.endsWith('/get-token/'))).toHaveLength(1);
    now = exp.getTime() - 59_000;
    await h.get('/c/');
    expect(m.calls.filter((c) => c.url.endsWith('/get-token/'))).toHaveLength(2);
  });

  it('keeps a token with no decodable expiration until a 401', async () => {
    const m = mockFetch({ jwt: 'opaque-token', handler: () => ({ body: {} }) });
    const h = client(m);
    await h.get('/a/');
    await h.get('/b/');
    expect(m.calls.filter((c) => c.url.endsWith('/get-token/'))).toHaveLength(1);
  });

  it('re-mints once on 401 and retries the call once', async () => {
    const m = mockFetch({ responses: [{ status: 401, body: { detail: 'expired' } }, { body: { ok: 2 } }] });
    expect(await client(m).get('/company/list/')).toEqual({ ok: 2 });
    expect(m.calls.filter((c) => c.url.endsWith('/get-token/'))).toHaveLength(2);
    expect(m.dataCalls()).toHaveLength(2);
  });

  it('throws IronscalesApiError after a second 401', async () => {
    const m = mockFetch({ responses: [{ status: 401, body: {} }, { status: 401, body: { detail: 'nope' } }] });
    const err = await caught(client(m).get('/company/list/', { page: 2 }));
    expect(err.status).toBe(401);
    expect(err.path).toBe('/company/list/');
    expect(m.dataCalls()).toHaveLength(2);
  });

  it('retries a 429 after Retry-After seconds, at most 3 times', async () => {
    const waits: number[] = [];
    const m = mockFetch({
      responses: [
        { status: 429, headers: { 'Retry-After': '2' }, body: {} },
        { status: 429, body: {} },
        { status: 429, body: {} },
        { status: 429, body: {} },
      ],
    });
    const err = await caught(client(m, { sleep: async (ms) => { waits.push(ms); } }).get('/x/'));
    expect(err.status).toBe(429);
    expect(waits[0]).toBe(2000);
    expect(waits).toHaveLength(3);
    expect(m.dataCalls()).toHaveLength(4);
  });

  it('succeeds when a 429 clears', async () => {
    const m = mockFetch({ responses: [{ status: 429, body: {} }, { body: { ok: 3 } }] });
    expect(await client(m).get('/x/')).toEqual({ ok: 3 });
  });

  const tokenFailures: [string, MockFetchOptions][] = [
    ['400 JSON echoing the key', { tokenStatus: 400, tokenBody: { error_message: `bad key ${KEY}` } }],
    ['403 HTML page echoing the key', { tokenStatus: 403, tokenRawBody: `<html>${KEY}</html>` }],
    ['200 without a jwt', { tokenBody: { nope: KEY } }],
  ];
  for (const [label, opts] of tokenFailures) {
    it(`never puts the key in an error: token ${label}`, async () => {
      const err = await caught(client(mockFetch(opts)).get('/x/'));
      expect(err.message).not.toContain(KEY);
      expect(String(err.detail ?? '')).not.toContain(KEY);
      expect(JSON.stringify(err)).not.toContain(KEY);
      expect(err.path).toBe('/get-token/');
    });
  }

  it('never puts the jwt in an error from a data call', async () => {
    const jwt = fakeJwt(undefined, 'secret');
    const m = mockFetch({ jwt, responses: [{ status: 500, body: { detail: `boom ${jwt}` } }] });
    const err = await caught(client(m).get('/x/'));
    expect(err.status).toBe(500);
    expect(err.message).not.toContain(jwt);
    expect(String(err.detail)).not.toContain(jwt);
    expect(String(err.detail)).toContain('[redacted]');
  });

  it('keeps a short safe detail and drops HTML bodies', async () => {
    const m = mockFetch({ responses: [{ status: 403, body: { detail: 'You do not have permission to perform this action.' } }] });
    expect((await caught(client(m).get('/x/'))).detail).toBe('You do not have permission to perform this action.');
    const m2 = mockFetch({ responses: [{ status: 502, rawBody: '<html>bad gateway</html>' }] });
    expect((await caught(client(m2).get('/x/'))).detail).toBeUndefined();
  });

  it('maps a fetch rejection to status 0 with a fixed message', async () => {
    const fetchImpl = (async () => { throw new TypeError(`connect failed ${KEY}`); }) as typeof fetch;
    const err = await caught(new IronscalesHttp({ apiKey: KEY, scopes: SCOPES, fetchImpl }).get('/x/'));
    expect(err.status).toBe(0);
    expect(err.message).toBe('network error');
    expect(JSON.stringify(err)).not.toContain(KEY);
  });

  it('times out a hung request as a network error', async () => {
    const fetchImpl = ((url: string, init?: RequestInit) => new Promise((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'TimeoutError')));
    })) as unknown as typeof fetch;
    const h = new IronscalesHttp({ apiKey: KEY, scopes: SCOPES, fetchImpl, timeoutMs: 20 });
    const err = await caught(h.get('/x/'));
    expect(err.status).toBe(0);
    expect(err.message).toBe('network error');
  });

  it('caps a Retry-After wait at 60 seconds', async () => {
    const waits: number[] = [];
    const m = mockFetch({ responses: [{ status: 429, headers: { 'Retry-After': '86400' }, body: {} }, { body: {} }] });
    await client(m, { sleep: async (ms) => { waits.push(ms); } }).get('/x/');
    expect(waits).toEqual([60_000]);
  });

  it('builds query strings', async () => {
    const m = mockFetch({ responses: [{ body: {} }] });
    await client(m).get('/settings/10001/allow-list/', { page: 2, q: 'a b' });
    expect(m.dataCalls()[0].url).toBe(`${DEFAULT_BASE_URL}/settings/10001/allow-list/?page=2&q=a+b`);
  });

  it('repeats array query values, writes booleans, and skips undefined', async () => {
    const m = mockFetch({ responses: [{ body: {} }] });
    await client(m).get('/x/', { state: ['open', 'closed'], is_enabled: true, skip: undefined, page: 1 });
    expect(m.dataCalls()[0].url).toBe(`${DEFAULT_BASE_URL}/x/?state=open&state=closed&is_enabled=true&page=1`);
  });

  it('sends a read POST only to an allow-listed path', async () => {
    const m = mockFetch({ responses: [{ body: { items: [] } }] });
    expect(await client(m).postRead('/sat/10001/participants/search/', { search: 'adm' })).toEqual({ items: [] });
    const call = m.dataCalls()[0];
    expect(call.method).toBe('POST');
    expect(call.body).toEqual({ search: 'adm' });
    expect(call.headers.authorization).toMatch(/^JWT /);
  });

  it('refuses a POST to any path that is not a known read', async () => {
    const m = mockFetch();
    for (const p of ['/sat/10001/participants/', '/settings/10001/allow-list/', '/sat/10001/participants/search/x', '/mitigation/1/details/../../company/create/']) {
      await expect(client(m).postRead(p, {})).rejects.toThrow(/not a read endpoint/);
    }
    expect(m.calls).toHaveLength(0);
  });

  it('rejects a non-https baseUrl', () => {
    expect(() => new IronscalesHttp({ apiKey: KEY, scopes: SCOPES, baseUrl: 'http://appapi.example.com/appapi' })).toThrow(/https/);
  });
});
