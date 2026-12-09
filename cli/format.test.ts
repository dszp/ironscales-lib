import { describe, expect, it } from 'vitest';
import { failureNote, formatFindings } from './format.js';
import type { Finding } from '../src/index.js';

const names = new Map([[10002, 'Acme Division 1']]);

describe('formatFindings', () => {
  it('renders a header and one row per finding with the company name', () => {
    const f: Finding[] = [
      { companyId: 10002, area: 'features', path: 'linksScan', kind: 'value', baseline: true, actual: false, flagged: true },
      { companyId: 10002, area: 'allowList', path: 'entries', kind: 'list-added', actual: { value: 'b.example' }, flagged: false },
      { companyId: 10003, area: 'features', path: '', kind: 'unavailable', flagged: true },
    ];
    const lines = formatFindings(f, names).split('\n');
    expect(lines[0]).toMatch(/^company\s+\|\s*area\s+\|\s*path\s+\|\s*kind\s+\|\s*baseline\s+\|\s*actual/);
    expect(lines).toHaveLength(5); // header, rule, 3 rows
    expect(lines[2]).toContain('Acme Division 1 (10002)');
    expect(lines[2]).toContain('linksScan');
    expect(lines[2]).toMatch(/\btrue\b.*\bfalse\b/);
    expect(lines[3]).toContain('{"value":"b.example"}');
    expect(lines[4]).toContain('10003');
    expect(lines[4]).toContain('unavailable');
  });

  it('truncates long values to 60 characters', () => {
    const long = 'x'.repeat(200);
    const out = formatFindings([{ companyId: 10002, area: 'satSetup', path: 'p', kind: 'value', baseline: long, actual: 'y', flagged: true }], names);
    expect(out).not.toContain(long);
    expect(out).toContain('…');
    const cell = out.split('\n')[2].split('|')[4].trim();
    expect(cell.length).toBeLessThanOrEqual(60);
  });

  it('says so when there are no findings', () => {
    expect(formatFindings([], names)).toBe('No differences.');
  });
});

describe('failureNote', () => {
  it('counts failed reads across snapshots', () => {
    const f = (n: number) => Array.from({ length: n }, () => ({ companyId: 10001, area: 'features' as const, status: 403, message: 'x' }));
    expect(failureNote([{ failures: f(2) }, { failures: f(1) }])).toBe('Note: 3 read(s) failed when the snapshot(s) were taken; those areas show as unavailable.');
    expect(failureNote([{ failures: [] }])).toBe('');
  });
});
