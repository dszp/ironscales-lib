/**
 * Shared test helpers: a recording mock `fetch` that speaks the IRONSCALES AppAPI's shapes.
 *
 * Build-excluded and never exported from the package barrel, but type-checked by
 * `tsconfig.test.json` and, like the rest of the source, Node-free. Every value here is fictional.
 */

/** One request the client made. */
export interface RecordedCall {
  method: string;
  url: string;
  /** Header names lowercased. */
  headers: Record<string, string>;
  /** Parsed JSON request body, if there was one. */
  body?: any;
}

/** What the mock answers with. */
export interface MockResponse {
  status?: number;
  /** JSON body. Ignored when `rawBody` is set. */
  body?: unknown;
  /** Non-JSON body, such as an HTML error page. */
  rawBody?: string;
  headers?: Record<string, string>;
}

export interface MockFetchOptions {
  /** JWT the token endpoint hands out. Defaults to `fakeJwt()` (expires in 7 days). */
  jwt?: string;
  /** Status for the token endpoint. Defaults to 200. */
  tokenStatus?: number;
  /** Body for the token endpoint; overrides `jwt`. */
  tokenBody?: unknown;
  /** Raw (non-JSON) body for the token endpoint. */
  tokenRawBody?: string;
  /** Answer for a non-token call. Consulted before `responses`. */
  handler?: (call: RecordedCall) => MockResponse | undefined;
  /** Queue of answers for non-token calls, consumed in order. */
  responses?: MockResponse[];
}

export interface MockFetch {
  fetchImpl: typeof fetch;
  /** Every call, in order, including token calls. */
  calls: RecordedCall[];
  /** Non-token calls only. */
  dataCalls(): RecordedCall[];
}

function b64url(s: string): string {
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** An unsigned JWT whose payload carries an ISO `expiration`, as IRONSCALES issues. */
export function fakeJwt(expiration: Date = new Date(Date.now() + 7 * 24 * 3600 * 1000), tag = 'a'): string {
  const payload = { company: 10000, scopes: ['partner.company.view', 'company.view'], expiration: expiration.toISOString(), tag };
  return `${b64url('{"alg":"HS256"}')}.${b64url(JSON.stringify(payload))}.sig-${tag}`;
}

function respond(r: MockResponse): Response {
  const status = r.status ?? 200;
  const text = r.rawBody ?? (r.body === undefined ? '' : JSON.stringify(r.body));
  return new Response(status === 204 ? null : text, { status, headers: r.headers });
}

export function mockFetch(opts: MockFetchOptions = {}): MockFetch {
  const calls: RecordedCall[] = [];
  const queue = [...(opts.responses ?? [])];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => { headers[k.toLowerCase()] = v; });
    const call: RecordedCall = { method: init?.method ?? 'GET', url, headers };
    if (typeof init?.body === 'string') call.body = JSON.parse(init.body);
    calls.push(call);
    if (url.endsWith('/get-token/')) {
      return respond({
        status: opts.tokenStatus ?? 200,
        rawBody: opts.tokenRawBody,
        body: opts.tokenBody ?? { jwt: opts.jwt ?? fakeJwt() },
      });
    }
    const answer = opts.handler?.(call) ?? queue.shift();
    if (!answer) throw new Error(`mockFetch: no response queued for ${call.method} ${url}`);
    return respond(answer);
  }) as typeof fetch;
  return { fetchImpl, calls, dataCalls: () => calls.filter((c) => !c.url.endsWith('/get-token/')) };
}
