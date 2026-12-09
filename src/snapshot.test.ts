import { describe, expect, it } from 'vitest';
import { AREAS, gatherSnapshot, type SnapshotReader } from './snapshot.js';
import { IronscalesApiError } from './errors.js';

type Fail = { [id: number]: Partial<Record<string, Error>> };

function fakeReader(companies = [{ id: 10002, name: 'Acme Division 1' }, { id: 10001, name: 'Acme' }], fail: Fail = {}, delay = 0) {
  const state = { inFlight: 0, maxInFlight: 0 };
  const area = (name: string) => async (id: number) => {
    const err = fail[id]?.[name];
    if (err) throw err;
    return { area: name, id };
  };
  const methods = {
    getCompany: area('company'), getStats: area('stats'), getFeatures: area('features'),
    getAccountTakeover: area('accountTakeover'), getAllowList: area('allowList'),
    getIncidentAlerts: area('incidentAlerts'), getChallengedAlerts: area('challengedAlerts'),
    getSatSetup: area('satSetup'), getSatIgnoreIps: area('satIgnoreIps'),
    getCampaignReportRecipients: area('campaignReportRecipients'), get911Email: area('email911'),
    getAutoSync: area('autoSync'),
  };
  // Wrap getCompany to measure concurrency at the company level (it is each company's first read).
  const reader = {
    ...methods,
    listCompanies: async () => companies,
    getCompany: async (id: number) => {
      state.inFlight++;
      state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
      await new Promise((r) => setTimeout(r, delay));
      try { return await methods.getCompany(id); } finally { state.inFlight--; }
    },
  } as unknown as SnapshotReader;
  return { reader, state };
}

const NOW = () => new Date('2030-01-02T03:04:05Z');

describe('gatherSnapshot', () => {
  it('reads every area of every listed company, sorted by id', async () => {
    const snap = await gatherSnapshot(fakeReader().reader, { now: NOW });
    expect(snap.version).toBe(1);
    expect(snap.takenAt).toBe('2030-01-02T03:04:05.000Z');
    expect(snap.companies.map((c) => c.id)).toEqual([10001, 10002]);
    expect(snap.companies[0].name).toBe('Acme');
    for (const c of snap.companies) expect(Object.keys(c.areas).sort()).toEqual([...AREAS].sort());
    expect(snap.failures).toEqual([]);
  });

  it('restricts to companyIds when given, and reports an unknown id', async () => {
    const snap = await gatherSnapshot(fakeReader().reader, { companyIds: [10002, 99999], now: NOW });
    expect(snap.companies.map((c) => c.id)).toEqual([10002]);
    expect(snap.failures).toEqual([{ companyId: 99999, area: 'list', status: 404, message: 'company 99999 is not in the company list' }]);
  });

  it('reads a repeated company id once', async () => {
    const snap = await gatherSnapshot(fakeReader().reader, { companyIds: [10002, 10002], now: NOW });
    expect(snap.companies.map((c) => c.id)).toEqual([10002]);
    expect(snap.failures).toEqual([]);
  });

  it('records a failing area and keeps going', async () => {
    const fail = { 10002: { features: new IronscalesApiError(403, '/company/10002/features/', 'IRONSCALES API 403 on /company/10002/features/') } };
    const snap = await gatherSnapshot(fakeReader(undefined, fail).reader, { now: NOW });
    expect(snap.failures).toEqual([{ companyId: 10002, area: 'features', status: 403, message: 'IRONSCALES API 403 on /company/10002/features/' }]);
    const c2 = snap.companies.find((c) => c.id === 10002)!;
    expect(c2.areas.features).toBeUndefined();
    expect(Object.keys(c2.areas)).toHaveLength(AREAS.length - 1);
    expect(Object.keys(snap.companies.find((c) => c.id === 10001)!.areas)).toHaveLength(AREAS.length);
  });

  it('records a non-API error as status 0 with its message', async () => {
    const snap = await gatherSnapshot(fakeReader(undefined, { 10001: { stats: new TypeError('boom') } }).reader, { now: NOW });
    expect(snap.failures).toEqual([{ companyId: 10001, area: 'stats', status: 0, message: 'boom' }]);
  });

  it('a failed company list is a failure, not a throw', async () => {
    const { reader } = fakeReader();
    (reader as unknown as { listCompanies: () => Promise<never> }).listCompanies = async () => {
      throw new IronscalesApiError(500, '/company/list/', 'IRONSCALES API 500 on /company/list/');
    };
    const snap = await gatherSnapshot(reader, { now: NOW });
    expect(snap.companies).toEqual([]);
    expect(snap.failures).toEqual([{ companyId: null, area: 'list', status: 500, message: 'IRONSCALES API 500 on /company/list/' }]);
  });

  it('never runs more than concurrency companies at once', async () => {
    const companies = Array.from({ length: 6 }, (_, i) => ({ id: 10001 + i, name: `Acme ${i}` }));
    const { reader, state } = fakeReader(companies, {}, 5);
    const snap = await gatherSnapshot(reader, { concurrency: 2, now: NOW });
    expect(snap.companies).toHaveLength(6);
    expect(state.maxInFlight).toBe(2);
  });
});
