/**
 * Drift and diff. Pure: no I/O, no client.
 *
 * Objects flatten to dotted paths and compare value by value. Arrays compare as sets, matched by
 * an identity per list (from live discovery): bookkeeping such as an allow-list entry's id or who
 * added it differs between tenants by nature and must not read as drift.
 */
import type { AreaName, CompanySnapshot, Snapshot } from './snapshot.js';

export type FindingKind = 'value' | 'list-added' | 'list-removed' | 'unavailable';

export interface Finding {
  companyId: number;
  area: AreaName;
  /** Path within the area, dotted; '' for the area as a whole. */
  path: string;
  kind: FindingKind;
  /** The baseline's value (drift) or the earlier snapshot's (diff); absent for an added list item. */
  baseline?: unknown;
  /** The compared company's value; absent for a removed list item. */
  actual?: unknown;
  /** Shown by default and counted for the exit code. */
  flagged: boolean;
}

export interface DriftOptions {
  /** Areas whose lists are meant to match across clients; their list differences are flagged. Default none. */
  sharedLists?: AreaName[];
}

/** Identity and counts, not configuration: kept in snapshots for diff, skipped by drift. */
const STATE_AREAS: ReadonlySet<AreaName> = new Set(['company', 'stats', 'autoSync']);

interface Identity { key: string; show: unknown }

const lower = (v: unknown) => (typeof v === 'string' ? v.toLowerCase() : canonical(v));

/** List identity by `area:path`, from the discovery findings. */
const IDENTITY: Record<string, (item: any) => Identity> = {
  'allowList:entries': (e) => {
    const show = { type: e?.type, value: e?.value, scope: e?.scope };
    return { key: canonical(show), show };
  },
  'incidentAlerts:recipients': (s) => ({ key: lower(s), show: s }),
  'challengedAlerts:recipients': (s) => ({ key: lower(s), show: s }),
  'satIgnoreIps:': (r) => ({ key: String(r?.raw_values ?? canonical(r)), show: r?.raw_values ?? r }),
  'campaignReportRecipients:': (r) => ({ key: lower(r?.email), show: r?.email ?? r }),
};

/**
 * SAT languages are a fixed catalogue, so they compare as per-language settings, not a list:
 * `languages.<short_name>.enabled` / `.default` become ordinary (flagged) value findings.
 */
function normalize(area: AreaName, value: unknown): unknown {
  if (area === 'satSetup' && isObject(value) && Array.isArray(value.languages)) {
    const languages: Record<string, unknown> = {};
    for (const l of value.languages as Record<string, unknown>[]) {
      languages[String(l?.short_name)] = { enabled: l?.enabled, default: l?.default };
    }
    return { ...value, languages };
  }
  return value;
}

/**
 * drift matches list items by identity, ignoring per-tenant bookkeeping. diff compares one
 * tenant with itself over time, where every field of an item matters (an allow-list entry's
 * `ignore_auth` flipping, say), so it matches on the whole item.
 */
type Mode = 'drift' | 'diff';

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'undefined';
}

const WHOLE = (item: unknown): Identity => ({ key: canonical(item), show: item });

function identityOf(area: AreaName, path: string, mode: Mode): (item: unknown) => Identity {
  return mode === 'diff' ? WHOLE : IDENTITY[`${area}:${path}`] ?? WHOLE;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Compare one area's value on two sides; `listFlag` says whether list differences are flagged. */
function compareArea(companyId: number, area: AreaName, base: unknown, actual: unknown, listFlag: boolean, mode: Mode, out: Finding[], path = ''): void {
  if (Array.isArray(base) || Array.isArray(actual)) {
    if (!Array.isArray(base) || !Array.isArray(actual)) {
      out.push({ companyId, area, path, kind: 'value', baseline: base, actual, flagged: true });
      return;
    }
    const id = identityOf(area, path, mode);
    const baseKeys = new Map(base.map((i) => { const x = id(i); return [x.key, x.show]; }));
    const actKeys = new Map(actual.map((i) => { const x = id(i); return [x.key, x.show]; }));
    for (const [k, show] of actKeys) if (!baseKeys.has(k)) out.push({ companyId, area, path, kind: 'list-added', actual: show, flagged: listFlag });
    for (const [k, show] of baseKeys) if (!actKeys.has(k)) out.push({ companyId, area, path, kind: 'list-removed', baseline: show, flagged: listFlag });
    return;
  }
  if (isObject(base) && isObject(actual)) {
    for (const k of new Set([...Object.keys(base), ...Object.keys(actual)])) {
      compareArea(companyId, area, base[k], actual[k], listFlag, mode, out, path ? `${path}.${k}` : k);
    }
    return;
  }
  if (canonical(base) !== canonical(actual)) {
    out.push({ companyId, area, path, kind: 'value', baseline: base, actual, flagged: true });
  }
}

function sortFindings(f: Finding[]): Finding[] {
  return f.sort((a, b) => a.companyId - b.companyId || a.area.localeCompare(b.area) || a.path.localeCompare(b.path) || a.kind.localeCompare(b.kind));
}

interface Side { company: CompanySnapshot; failed: ReadonlySet<string> }

function failedAreas(snap: Snapshot): Map<number, Set<string>> {
  const m = new Map<number, Set<string>>();
  for (const f of snap.failures) {
    if (f.companyId === null) continue;
    if (!m.has(f.companyId)) m.set(f.companyId, new Set());
    m.get(f.companyId)!.add(f.area);
  }
  return m;
}

/**
 * An area absent on either side is one `unavailable` finding. Absent on both sides it is skipped
 * only when neither side recorded a failure for it, i.e. it was never part of either snapshot;
 * a read that failed everywhere must not look like agreement.
 */
function compareCompanies(base: Side, other: Side, areas: AreaName[], listFlag: (a: AreaName) => boolean, mode: Mode, out: Finding[]): void {
  for (const area of areas) {
    const has = (s: Side) => Object.prototype.hasOwnProperty.call(s.company.areas, area);
    const hb = has(base);
    const ho = has(other);
    if (hb && ho) {
      compareArea(other.company.id, area, normalize(area, base.company.areas[area]), normalize(area, other.company.areas[area]), listFlag(area), mode, out);
    } else if (hb || ho || base.failed.has(area) || other.failed.has(area)) {
      out.push({ companyId: other.company.id, area, path: '', kind: 'unavailable', flagged: true });
    }
  }
}

function areasIn(snaps: Snapshot[], ...companies: CompanySnapshot[]): AreaName[] {
  const ids = new Set(companies.map((c) => c.id));
  const fromFailures = snaps.flatMap((s) => s.failures.filter((f) => f.companyId !== null && ids.has(f.companyId) && f.area !== 'list').map((f) => f.area as AreaName));
  return [...new Set([...companies.flatMap((c) => Object.keys(c.areas) as AreaName[]), ...fromFailures])];
}

const NONE: ReadonlySet<string> = new Set();

/** Every company against the baseline company, configuration areas only. */
export function drift(snap: Snapshot, baselineId: number, opts: DriftOptions = {}): Finding[] {
  const base = snap.companies.find((c) => c.id === baselineId);
  if (!base) throw new Error(`baseline company ${baselineId} is not in the snapshot`);
  const shared = new Set(opts.sharedLists ?? []);
  const failed = failedAreas(snap);
  const areas = areasIn([snap], ...snap.companies).filter((a) => !STATE_AREAS.has(a));
  const baseSide: Side = { company: base, failed: failed.get(baselineId) ?? NONE };
  const out: Finding[] = [];
  for (const c of snap.companies) {
    if (c.id === baselineId) continue;
    compareCompanies(baseSide, { company: c, failed: failed.get(c.id) ?? NONE }, areas, (a) => shared.has(a), 'drift', out);
  }
  return sortFindings(out);
}

/** The same companies in two snapshots, every area, every difference flagged. */
export function diffSnapshots(before: Snapshot, after: Snapshot): Finding[] {
  const out: Finding[] = [];
  const prev = new Map(before.companies.map((c) => [c.id, c]));
  const next = new Map(after.companies.map((c) => [c.id, c]));
  const failedBefore = failedAreas(before);
  const failedAfter = failedAreas(after);
  for (const [id, b] of prev) {
    const a = next.get(id);
    if (!a) {
      out.push({ companyId: id, area: 'company', path: '', kind: 'unavailable', baseline: 'present', actual: 'absent', flagged: true });
      continue;
    }
    compareCompanies(
      { company: b, failed: failedBefore.get(id) ?? NONE },
      { company: a, failed: failedAfter.get(id) ?? NONE },
      areasIn([before, after], b, a), () => true, 'diff', out,
    );
  }
  for (const id of next.keys()) {
    if (!prev.has(id)) out.push({ companyId: id, area: 'company', path: '', kind: 'unavailable', baseline: 'absent', actual: 'present', flagged: true });
  }
  return sortFindings(out);
}
