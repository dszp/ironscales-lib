import { describe, expect, it } from 'vitest';
import { diffSnapshots, drift } from './compare.js';
import type { AreaName, CompanySnapshot, Snapshot } from './snapshot.js';

const co = (id: number, areas: CompanySnapshot['areas']): CompanySnapshot => ({ id, name: `Acme ${id}`, areas });
const snap = (...companies: CompanySnapshot[]): Snapshot => ({ version: 1, takenAt: '2030-01-01T00:00:00.000Z', companies, failures: [] });
const failed = (s: Snapshot, ...f: [number, AreaName][]): Snapshot => ({ ...s, failures: f.map(([companyId, area]) => ({ companyId, area, status: 500, message: 'x' })) });

describe('drift', () => {
  it('flags a scalar that differs from the baseline', () => {
    const f = drift(snap(co(10001, { features: { linksScan: true, ato: true } }), co(10002, { features: { linksScan: false, ato: true } })), 10001);
    expect(f).toEqual([{ companyId: 10002, area: 'features', path: 'linksScan', kind: 'value', baseline: true, actual: false, flagged: true }]);
  });

  it('treats a missing flag as different from false', () => {
    const f = drift(snap(co(10001, { features: { ato: false } }), co(10002, { features: {} })), 10001);
    expect(f).toEqual([{ companyId: 10002, area: 'features', path: 'ato', kind: 'value', baseline: false, actual: undefined, flagged: true }]);
  });

  it('compares nested objects by dotted path', () => {
    const f = drift(snap(
      co(10001, { satSetup: { default_training_reminder_content_training: { en: { subject: 'A' } } } }),
      co(10002, { satSetup: { default_training_reminder_content_training: { en: { subject: 'B' } } } }),
    ), 10001);
    expect(f.map((x) => x.path)).toEqual(['default_training_reminder_content_training.en.subject']);
  });

  const entry = (value: string, extra = {}) => ({ id: Math.random(), value, type: 3, scope: 1, user_email: 'x@acme.example', is_expired: false, ...extra });

  it('lists show added and removed items but flag only shared lists', () => {
    const s = snap(
      co(10001, { allowList: { internal_active: true, entries: [entry('a.example')] } }),
      co(10002, { allowList: { internal_active: true, entries: [entry('a.example'), entry('b.example')] } }),
    );
    expect(drift(s, 10001)).toEqual([
      { companyId: 10002, area: 'allowList', path: 'entries', kind: 'list-added', actual: { type: 3, value: 'b.example', scope: 1 }, flagged: false },
    ]);
    expect(drift(s, 10001, { sharedLists: ['allowList'] })[0].flagged).toBe(true);
  });

  it('ignores allow-list bookkeeping (id, who added it) when matching entries', () => {
    const s = snap(
      co(10001, { allowList: { entries: [entry('a.example', { id: 1, user_email: 'p@acme.example' })] } }),
      co(10002, { allowList: { entries: [entry('a.example', { id: 2, user_email: 'q@acme.example' })] } }),
    );
    expect(drift(s, 10001)).toEqual([]);
  });

  it('list order and email case do not matter', () => {
    const s = snap(
      co(10001, { incidentAlerts: { recipients: ['soc@acme.example', 'it@acme.example'] } }),
      co(10002, { incidentAlerts: { recipients: ['IT@acme.example', 'soc@acme.example'] } }),
    );
    expect(drift(s, 10001)).toEqual([]);
  });

  it('reports a removed recipient with the baseline value', () => {
    const s = snap(
      co(10001, { incidentAlerts: { recipients: ['soc@acme.example'] } }),
      co(10002, { incidentAlerts: { recipients: [] } }),
    );
    expect(drift(s, 10001, { sharedLists: ['incidentAlerts'] })).toEqual([
      { companyId: 10002, area: 'incidentAlerts', path: 'recipients', kind: 'list-removed', baseline: 'soc@acme.example', flagged: true },
    ]);
  });

  it('matches top-level list areas by their identity field', () => {
    const s = snap(
      co(10001, { satIgnoreIps: [{ id: 1, raw_values: '192.0.2.0/24' }], campaignReportRecipients: [{ id: 1, email: 'r@acme.example' }] }),
      co(10002, { satIgnoreIps: [{ id: 9, raw_values: '192.0.2.0/24' }], campaignReportRecipients: [{ id: 9, email: 'R@acme.example' }] }),
    );
    expect(drift(s, 10001)).toEqual([]);
  });

  it('an area missing on one side is unavailable, not a field-by-field diff', () => {
    const f = drift(snap(co(10001, { features: { ato: true, linksScan: true } }), co(10002, {})), 10001);
    expect(f).toEqual([{ companyId: 10002, area: 'features', path: '', kind: 'unavailable', flagged: true }]);
  });

  it('baseline area missing makes that area unavailable for everyone', () => {
    const f = drift(snap(co(10001, {}), co(10002, { features: { ato: true } }), co(10003, { features: { ato: false } })), 10001);
    expect(f.map((x) => [x.companyId, x.kind])).toEqual([[10002, 'unavailable'], [10003, 'unavailable']]);
  });

  it('an area that failed for the baseline and for others is unavailable for every company', () => {
    const s = failed(snap(co(10001, {}), co(10002, {}), co(10003, { features: { ato: true } })), [10001, 'features'], [10002, 'features']);
    expect(drift(s, 10001).map((x) => [x.companyId, x.area, x.kind])).toEqual([[10002, 'features', 'unavailable'], [10003, 'features', 'unavailable']]);
  });

  it('an area that failed everywhere is reported, not silently clean', () => {
    const s = failed(snap(co(10001, {}), co(10002, {})), [10001, 'satSetup'], [10002, 'satSetup']);
    expect(drift(s, 10001)).toEqual([{ companyId: 10002, area: 'satSetup', path: '', kind: 'unavailable', flagged: true }]);
  });

  it('compares SAT languages per language, flagging enabled and default changes', () => {
    const lang = (short_name: string, enabled: boolean, def = false) => ({ id: short_name.length, name: short_name, short_name, enabled, default: def });
    const f = drift(snap(
      co(10001, { satSetup: { languages: [lang('en', true, true), lang('es', true)] } }),
      co(10002, { satSetup: { languages: [lang('en', true, false), lang('es', false)] } }),
    ), 10001);
    expect(f.map((x) => [x.path, x.kind, x.baseline, x.actual, x.flagged])).toEqual([
      ['languages.en.default', 'value', true, false, true],
      ['languages.es.enabled', 'value', true, false, true],
    ]);
  });

  it('skips state areas: company, stats and autoSync', () => {
    const f = drift(snap(
      co(10001, { company: { name: 'A' }, stats: { protected_mailboxes: 1 }, autoSync: { in_progress: false } }),
      co(10002, { company: { name: 'B' }, stats: { protected_mailboxes: 9 }, autoSync: { in_progress: true } }),
    ), 10001);
    expect(f).toEqual([]);
  });

  it('unknown baseline id throws', () => {
    expect(() => drift(snap(co(10001, {})), 99999)).toThrow('baseline company 99999 is not in the snapshot');
  });

  it('sorts findings by company, area, path', () => {
    const f = drift(snap(
      co(10001, { features: { b: 1, a: 1 }, accountTakeover: { sensitivity: 1 } }),
      co(10003, { features: { b: 2, a: 2 }, accountTakeover: { sensitivity: 2 } }),
      co(10002, { features: { b: 2, a: 1 }, accountTakeover: { sensitivity: 1 } }),
    ), 10001);
    expect(f.map((x) => `${x.companyId}:${x.area}:${x.path}`)).toEqual([
      '10002:features:b', '10003:accountTakeover:sensitivity', '10003:features:a', '10003:features:b',
    ]);
  });
});

describe('diffSnapshots', () => {
  it('reports changed values per company, including state areas', () => {
    const f = diffSnapshots(
      snap(co(10001, { stats: { protected_mailboxes: 10 }, features: { ato: true } })),
      snap(co(10001, { stats: { protected_mailboxes: 12 }, features: { ato: true } })),
    );
    expect(f).toEqual([{ companyId: 10001, area: 'stats', path: 'protected_mailboxes', kind: 'value', baseline: 10, actual: 12, flagged: true }]);
  });

  it('flags list changes in diff', () => {
    const f = diffSnapshots(
      snap(co(10001, { incidentAlerts: { recipients: [] } })),
      snap(co(10001, { incidentAlerts: { recipients: ['soc@acme.example'] } })),
    );
    expect(f).toEqual([{ companyId: 10001, area: 'incidentAlerts', path: 'recipients', kind: 'list-added', actual: 'soc@acme.example', flagged: true }]);
  });

  it('reports a changed allow-list entry flag over time', () => {
    const e = (ignore_auth: boolean) => ({ id: 5, value: 'a.example', type: 3, scope: 1, ignore_auth });
    const f = diffSnapshots(snap(co(10001, { allowList: { entries: [e(false)] } })), snap(co(10001, { allowList: { entries: [e(true)] } })));
    expect(f.map((x) => x.kind).sort()).toEqual(['list-added', 'list-removed']);
    expect(f.every((x) => x.flagged)).toBe(true);
  });

  it('reports an area that failed in the later snapshot', () => {
    const f = diffSnapshots(snap(co(10001, { features: { ato: true } })), failed(snap(co(10001, {})), [10001, 'features']));
    expect(f).toEqual([{ companyId: 10001, area: 'features', path: '', kind: 'unavailable', flagged: true }]);
  });

  it('reports a company added or removed between snapshots', () => {
    const f = diffSnapshots(snap(co(10001, {}), co(10002, {})), snap(co(10002, {}), co(10003, {})));
    expect(f).toEqual([
      { companyId: 10001, area: 'company', path: '', kind: 'unavailable', baseline: 'present', actual: 'absent', flagged: true },
      { companyId: 10003, area: 'company', path: '', kind: 'unavailable', baseline: 'absent', actual: 'present', flagged: true },
    ]);
  });
});
