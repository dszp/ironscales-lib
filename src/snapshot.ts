/**
 * The one orchestrator: reads every area of every company into a Snapshot.
 *
 * Takes a structural reader rather than the concrete client, so anything satisfying it (a cache,
 * a fixture) substitutes cleanly, and anything satisfying it is read-only by construction.
 * Failures are collected per company and area, never thrown, so one broken tenant cannot sink a
 * sweep, and they are returned visibly, because a snapshot that silently covers less than it
 * claims is worse than one that fails.
 */
import { IronscalesApiError } from './errors.js';
import type { IronscalesReadClient } from './readClient.js';

/** Snapshot areas, each read by one client method. */
export const AREAS = [
  'company', 'stats', 'features', 'accountTakeover', 'allowList', 'incidentAlerts', 'challengedAlerts',
  'satSetup', 'satIgnoreIps', 'campaignReportRecipients', 'email911', 'autoSync',
] as const;
export type AreaName = (typeof AREAS)[number];

const METHOD = {
  company: 'getCompany',
  stats: 'getStats',
  features: 'getFeatures',
  accountTakeover: 'getAccountTakeover',
  allowList: 'getAllowList',
  incidentAlerts: 'getIncidentAlerts',
  challengedAlerts: 'getChallengedAlerts',
  satSetup: 'getSatSetup',
  satIgnoreIps: 'getSatIgnoreIps',
  campaignReportRecipients: 'getCampaignReportRecipients',
  email911: 'get911Email',
  autoSync: 'getAutoSync',
} as const satisfies Record<AreaName, keyof IronscalesReadClient>;

export type SnapshotReader = Pick<IronscalesReadClient, 'listCompanies' | (typeof METHOD)[AreaName]>;

export interface CompanySnapshot {
  id: number;
  name: string;
  areas: Partial<Record<AreaName, unknown>>;
}

export interface SnapshotFailure {
  /** null when the company list itself failed. */
  companyId: number | null;
  area: AreaName | 'list';
  /** HTTP status; 0 for a network or non-API error; 404 for a requested id not in the list. */
  status: number;
  message: string;
}

export interface Snapshot {
  version: 1;
  takenAt: string;
  companies: CompanySnapshot[];
  failures: SnapshotFailure[];
}

export interface GatherOptions {
  /** Only these companies. Default: every company the list returns. */
  companyIds?: number[];
  /** Companies read at once; each company's areas are read one after another. Default 4. */
  concurrency?: number;
  now?: () => Date;
}

function failureOf(e: unknown): { status: number; message: string } {
  if (e instanceof IronscalesApiError) return { status: e.status, message: e.message };
  return { status: 0, message: e instanceof Error ? e.message : 'unknown error' };
}

export async function gatherSnapshot(reader: SnapshotReader, opts: GatherOptions = {}): Promise<Snapshot> {
  const takenAt = (opts.now ?? (() => new Date()))().toISOString();
  const failures: SnapshotFailure[] = [];

  let listed: { id: number; name: string }[];
  try {
    listed = (await reader.listCompanies()).map((c) => ({ id: c.id, name: c.name }));
  } catch (e) {
    return { version: 1, takenAt, companies: [], failures: [{ companyId: null, area: 'list', ...failureOf(e) }] };
  }

  let targets = listed;
  if (opts.companyIds) {
    const byId = new Map(listed.map((c) => [c.id, c]));
    targets = [];
    for (const id of new Set(opts.companyIds)) {
      const c = byId.get(id);
      if (c) targets.push(c);
      else failures.push({ companyId: id, area: 'list', status: 404, message: `company ${id} is not in the company list` });
    }
  }

  const companies: CompanySnapshot[] = [];
  const queue = [...targets];
  const worker = async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      const snap: CompanySnapshot = { id: c.id, name: c.name, areas: {} };
      for (const area of AREAS) {
        try {
          snap.areas[area] = await (reader[METHOD[area]] as (id: number) => Promise<unknown>).call(reader, c.id);
        } catch (e) {
          failures.push({ companyId: c.id, area, ...failureOf(e) });
        }
      }
      companies.push(snap);
    }
  };
  const n = Math.max(1, Math.min(opts.concurrency ?? 4, targets.length || 1));
  await Promise.all(Array.from({ length: n }, worker));

  companies.sort((a, b) => a.id - b.id);
  failures.sort((a, b) => (a.companyId ?? -1) - (b.companyId ?? -1) || AREAS.indexOf(a.area as AreaName) - AREAS.indexOf(b.area as AreaName));
  return { version: 1, takenAt, companies, failures };
}
