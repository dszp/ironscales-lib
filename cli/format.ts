import type { Finding } from '../src/index.js';

const MAX_CELL = 60;

function cell(v: unknown): string {
  if (v === undefined) return '';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > MAX_CELL ? s.slice(0, MAX_CELL - 1) + '…' : s;
}

/** A plain-text table: company | area | path | kind | baseline | actual. */
export function formatFindings(findings: Finding[], names: Map<number, string>): string {
  if (!findings.length) return 'No differences.';
  const header = ['company', 'area', 'path', 'kind', 'baseline', 'actual'];
  const rows = findings.map((f) => [
    names.has(f.companyId) ? `${names.get(f.companyId)} (${f.companyId})` : String(f.companyId),
    f.area,
    f.path,
    f.kind,
    cell(f.baseline),
    cell(f.actual),
  ]);
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (r: string[]) => r.map((c, i) => c.padEnd(widths[i])).join(' | ').trimEnd();
  return [line(header), widths.map((w) => '-'.repeat(w)).join('-|-'), ...rows.map(line)].join('\n');
}

/** One line for stderr when the compared snapshots recorded failed reads; '' when none did. */
export function failureNote(snaps: { failures: unknown[] }[]): string {
  const n = snaps.reduce((sum, s) => sum + s.failures.length, 0);
  return n ? `Note: ${n} read(s) failed when the snapshot(s) were taken; those areas show as unavailable.` : '';
}
