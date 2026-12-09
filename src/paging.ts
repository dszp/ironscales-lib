/**
 * One page of a paged read, normalised. The AppAPI names its item list differently per endpoint
 * (`data`, `incidents`, `mailboxes`, `emails`, `groups`, ...); a Page always calls it `items`.
 * Every other top-level field the API sent is kept in `meta` (for example `messages`,
 * `all_groups_count`, `campaign_id`).
 */
import { IronscalesApiError } from './errors.js';

export interface Page<T> {
  items: T[];
  /** Absent when the API reported no page number (some endpoints answer `page: null`). */
  page?: number;
  totalPages?: number;
  totalCount?: number;
  meta: Record<string, unknown>;
}

const PAGING_KEYS = new Set(['page', 'total_pages', 'total_count']);

/** Builds a Page from a raw body whose items live under `itemsKey`. */
export function toPage<T>(body: unknown, itemsKey: string): Page<T> {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' ? v : undefined);
  const meta: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(b)) if (k !== itemsKey && !PAGING_KEYS.has(k)) meta[k] = v;
  return {
    items: Array.isArray(b[itemsKey]) ? (b[itemsKey] as T[]) : [],
    page: num(b.page),
    totalPages: num(b.total_pages),
    totalCount: num(b.total_count),
    meta,
  };
}

export interface CollectOptions {
  /** Hard stop. Reaching it throws instead of returning a truncated list. Default 100. */
  maxPages?: number;
}

/**
 * Calls `fetchPage(1)`, `fetchPage(2)`, ... and concatenates the items. Stops after the last page
 * the API reports, on an empty page, or when no page count is reported. Throws when the API
 * reports more than `maxPages` pages, so a caller never mistakes a partial list for the whole.
 *
 * Some endpoints are large (escalated emails run to thousands of pages); filter them, or page
 * them yourself, rather than raising `maxPages` blindly.
 */
export async function collectPages<T>(fetchPage: (page: number) => Promise<Page<T>>, opts: CollectOptions = {}): Promise<T[]> {
  const max = opts.maxPages ?? 100;
  const out: T[] = [];
  for (let page = 1; page <= max; page++) {
    const p = await fetchPage(page);
    out.push(...p.items);
    if (!p.items.length || !p.totalPages || page >= p.totalPages) return out;
  }
  throw new IronscalesApiError(0, 'collectPages', `paging exceeded ${max} pages`);
}
