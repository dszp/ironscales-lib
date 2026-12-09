/**
 * Private transport: token minting, request execution, error normalization.
 *
 * NOT exported from the barrel. A client holds one of these in a `#private` field, built with the
 * scopes that client is allowed; the scopes are fixed at construction, so a read client's
 * transport can only ever carry a view-scoped token.
 */
import { IronscalesApiError } from './errors.js';

export const DEFAULT_BASE_URL = 'https://appapi.ironscales.com/appapi';

/** Re-mint this long before the token's stated expiration. */
const EXPIRY_MARGIN_MS = 60_000;
/** Retries after a 429, not counting the first attempt. */
const MAX_429_RETRIES = 3;
const DEFAULT_429_WAIT_MS = 5_000;
const MAX_429_WAIT_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_DETAIL = 300;

export interface IronscalesHttpConfig {
  apiKey: string;
  scopes: readonly string[];
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Per-request timeout; a request that takes longer fails as a network error. Default 30 s. */
  timeoutMs?: number;
}

/** A query value: arrays repeat the key, booleans are written as true/false, undefined is skipped. */
export type QueryValue = string | number | boolean | readonly (string | number)[] | undefined;
export type Query = Record<string, QueryValue>;

/**
 * The only POSTs a read client may send: documented reads that take their filters in a JSON body.
 * Each is a view-scope endpoint in the Swagger. Anything else is refused before a request is made.
 */
const READ_POSTS: readonly RegExp[] = [
  /^\/mitigation\/\d+\/details\/$/,
  /^\/mitigation\/\d+\/impersonation\/details\/$/,
  /^\/sat\/\d+\/participants\/search\/$/,
];

function queryString(query?: Query): string {
  if (!query) return '';
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) for (const item of v) qs.append(k, String(item));
    else qs.append(k, String(v));
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
}

interface Token {
  jwt: string;
  /** Epoch ms, or undefined when the JWT's payload had no readable expiration. */
  expiresAt?: number;
}

function assertBaseUrl(raw: string): string {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error('baseUrl is not a valid URL'); }
  if (u.protocol !== 'https:') throw new Error('baseUrl must use https');
  return raw.replace(/\/+$/, '');
}

/** IRONSCALES puts an ISO `expiration` in the payload; accept a numeric `exp` too. */
function expiryOf(jwt: string): number | undefined {
  const part = jwt.split('.')[1];
  if (!part) return undefined;
  try {
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
    const payload = JSON.parse(json) as { expiration?: unknown; exp?: unknown };
    if (typeof payload.expiration === 'string') {
      const t = Date.parse(payload.expiration);
      if (!Number.isNaN(t)) return t;
    }
    if (typeof payload.exp === 'number') return payload.exp * 1000;
  } catch {
    // Not a decodable JWT: treat as no expiration and rely on the 401 fallback.
  }
  return undefined;
}

export class IronscalesHttp {
  readonly #apiKey: string;
  readonly #scopes: readonly string[];
  readonly #baseUrl: string;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #timeoutMs: number;
  #token?: Token;

  constructor(cfg: IronscalesHttpConfig) {
    this.#apiKey = cfg.apiKey;
    this.#scopes = [...cfg.scopes];
    this.#baseUrl = assertBaseUrl(cfg.baseUrl ?? DEFAULT_BASE_URL);
    this.#fetch = cfg.fetchImpl ?? ((input, init) => fetch(input, init));
    this.#now = cfg.now ?? Date.now;
    this.#sleep = cfg.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.#timeoutMs = cfg.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  get<T>(path: string, query?: Query): Promise<T> {
    return this.#request<T>(path, this.#baseUrl + path + queryString(query), { method: 'GET' });
  }

  /** A documented read that takes a JSON body. Refuses any path not on the READ_POSTS list. */
  postRead<T>(path: string, body: unknown): Promise<T> {
    if (!READ_POSTS.some((r) => r.test(path))) {
      return Promise.reject(new Error(`POST ${path} is not a read endpoint`));
    }
    return this.#request<T>(path, this.#baseUrl + path, {
      method: 'POST', body: JSON.stringify(body), contentType: 'application/json',
    });
  }

  async #request<T>(path: string, url: string, req: { method: 'GET' | 'POST'; body?: string; contentType?: string }): Promise<T> {
    let reminted = false;
    let retries429 = 0;
    for (;;) {
      const token = await this.#currentToken();
      const headers: Record<string, string> = { Authorization: `JWT ${token.jwt}`, Accept: 'application/json' };
      if (req.contentType) headers['Content-Type'] = req.contentType;
      const res = await this.#send(path, url, { method: req.method, headers, body: req.body });
      if (res.status === 401 && !reminted) {
        reminted = true;
        this.#token = undefined;
        await res.body?.cancel();
        continue;
      }
      if (res.status === 429 && retries429 < MAX_429_RETRIES) {
        retries429++;
        const after = Number(res.headers.get('retry-after'));
        await res.body?.cancel();
        await this.#sleep(Number.isFinite(after) && after > 0 ? Math.min(after * 1000, MAX_429_WAIT_MS) : DEFAULT_429_WAIT_MS);
        continue;
      }
      if (!res.ok) throw await this.#error(res, path);
      const text = await res.text();
      return (text ? JSON.parse(text) : null) as T;
    }
  }

  async #currentToken(): Promise<Token> {
    const t = this.#token;
    if (t && (t.expiresAt === undefined || this.#now() < t.expiresAt - EXPIRY_MARGIN_MS)) return t;
    const path = '/get-token/';
    const res = await this.#send(path, this.#baseUrl + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ key: this.#apiKey, scopes: this.#scopes }),
    });
    if (!res.ok) throw await this.#error(res, path);
    let jwt: unknown;
    try { jwt = ((await res.json()) as { jwt?: unknown })?.jwt; } catch { jwt = undefined; }
    if (typeof jwt !== 'string' || !jwt) {
      throw new IronscalesApiError(res.status, path, 'token response carried no jwt');
    }
    this.#token = { jwt, expiresAt: expiryOf(jwt) };
    return this.#token;
  }

  async #send(path: string, url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.#fetch(url, { ...init, signal: AbortSignal.timeout(this.#timeoutMs) });
    } catch {
      // The underlying error can echo the request (URL, body); none of it is kept.
      throw new IronscalesApiError(0, path, 'network error');
    }
  }

  async #error(res: Response, path: string): Promise<IronscalesApiError> {
    let detail: string | undefined;
    try {
      const body = JSON.parse(await res.text()) as Record<string, unknown>;
      const raw = body?.detail ?? body?.error_message ?? body?.message;
      if (typeof raw === 'string') detail = this.#redact(raw).slice(0, MAX_DETAIL);
    } catch {
      // Non-JSON body (HTML error page): drop it.
    }
    return new IronscalesApiError(res.status, path, `IRONSCALES API ${res.status} on ${path}`, detail);
  }

  #redact(s: string): string {
    let out = s.split(this.#apiKey).join('[redacted]');
    if (this.#token) out = out.split(this.#token.jwt).join('[redacted]');
    return out;
  }
}
