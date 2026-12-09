import { describe, expect, expectTypeOf, it } from 'vitest';
import { IronscalesReadClient, READ_SCOPES } from './readClient.js';
import { DEFAULT_BASE_URL } from './http.js';
import { mockFetch, type MockResponse } from './testkit.js';

const KEY = 'key-0000-not-a-real-key';
const make = (m: ReturnType<typeof mockFetch>) => new IronscalesReadClient({ apiKey: KEY, fetchImpl: m.fetchImpl, sleep: async () => {} });
const path = (u: string) => u.slice(DEFAULT_BASE_URL.length);

const entry = (n: number) => ({ id: n, value: `sender${n}@acme.example`, type: 3, scope: 1, is_expired: false });
const allowPage = (page: number, pages_count: number | undefined, entries: unknown[]): MockResponse => ({
  body: { allow_list: entries, internal_active: true, external_active: false, pages_count, page, items_per_page: 100 },
});

describe('IronscalesReadClient', () => {
  it('requests exactly the read scopes', async () => {
    const m = mockFetch({ responses: [{ body: { companies: [] } }] });
    await make(m).listCompanies();
    expect(m.calls[0].body.scopes).toEqual(['partner.company.view', 'company.view', 'partner.license.view', 'partner.mitigation.view']);
    expect(READ_SCOPES).toEqual(['partner.company.view', 'company.view', 'partner.license.view', 'partner.mitigation.view']);
    expect(Object.isFrozen(READ_SCOPES)).toBe(true);
  });

  it('requests a narrower set of read scopes when asked', async () => {
    const m = mockFetch({ responses: [{ body: { companies: [] } }] });
    await new IronscalesReadClient({ apiKey: KEY, fetchImpl: m.fetchImpl, scopes: ['partner.company.view', 'company.view'] }).listCompanies();
    expect(m.calls[0].body.scopes).toEqual(['partner.company.view', 'company.view']);
  });

  it('refuses a scope that is not a read scope', () => {
    // @ts-expect-error a write scope is not a ReadScope
    expect(() => new IronscalesReadClient({ apiKey: KEY, scopes: ['partner.company.edit'] })).toThrow(/not a read scope/);
    expect(() => new IronscalesReadClient({ apiKey: KEY, scopes: ['company.all' as never] })).toThrow(/not a read scope/);
  });

  it('listCompanies reads /company/list/ and unwraps companies', async () => {
    const rows = [{ id: 10001, name: 'Acme' }, { id: 10002, name: 'Acme Division 1' }];
    const m = mockFetch({ responses: [{ body: { companies: rows } }] });
    expect(await make(m).listCompanies()).toEqual(rows);
    expect(path(m.dataCalls()[0].url)).toBe('/company/list/');
  });

  const single: [string, (c: IronscalesReadClient) => Promise<unknown>, string][] = [
    ['getCompany', (c) => c.getCompany(10001), '/company/10001'],
    ['getStats', (c) => c.getStats(10001), '/company/10001/stats/'],
    ['getFeatures', (c) => c.getFeatures(10001), '/company/10001/features/'],
    ['getAccountTakeover', (c) => c.getAccountTakeover(10001), '/settings/10001/account-takeover/'],
    ['getIncidentAlerts', (c) => c.getIncidentAlerts(10001), '/settings/10001/incident-alerts/'],
    ['getChallengedAlerts', (c) => c.getChallengedAlerts(10001), '/settings/10001/challenged-alerts/'],
    ['getSatSetup', (c) => c.getSatSetup(10001), '/sat/10001/setup/'],
    ['get911Email', (c) => c.get911Email(10001), '/company/10001/911-email/'],
    ['getAutoSync', (c) => c.getAutoSync(10001), '/company/10001/auto-sync/'],
  ];
  for (const [name, call, expected] of single) {
    it(`${name} reads ${expected}`, async () => {
      const m = mockFetch({ responses: [{ body: { x: 1 } }] });
      expect(await call(make(m))).toEqual({ x: 1 });
      expect(path(m.dataCalls()[0].url)).toBe(expected);
    });
  }

  it('merges every allow-list page', async () => {
    const m = mockFetch({ responses: [allowPage(1, 3, [entry(1)]), allowPage(2, 3, [entry(2)]), allowPage(3, 3, [entry(3)])] });
    const got = await make(m).getAllowList(10001);
    expect(got.entries.map((e) => e.id)).toEqual([1, 2, 3]);
    expect(got.internal_active).toBe(true);
    expect(got.external_active).toBe(false);
    expect(m.dataCalls().map((c) => path(c.url))).toEqual([
      '/settings/10001/allow-list/?page=1', '/settings/10001/allow-list/?page=2', '/settings/10001/allow-list/?page=3',
    ]);
  });

  it('never requests an allow-list page past pages_count (the API answers 400)', async () => {
    const m = mockFetch({ responses: [allowPage(1, 1, [entry(1)]), { status: 400, body: { message: 'Invalid page.' } }] });
    expect((await make(m).getAllowList(10001)).entries).toHaveLength(1);
    expect(m.dataCalls()).toHaveLength(1);
  });

  const stops: [string, MockResponse[], number][] = [
    ['missing pages_count', [allowPage(1, undefined, [entry(1)])], 1],
    ['zero pages_count', [allowPage(1, 0, [])], 1],
    ['an empty page before the end', [allowPage(1, 5, [entry(1)]), allowPage(2, 5, [])], 2],
  ];
  for (const [label, responses, calls] of stops) {
    it(`stops paging on ${label}`, async () => {
      const m = mockFetch({ responses });
      await make(m).getAllowList(10001);
      expect(m.dataCalls()).toHaveLength(calls);
    });
  }

  it('stops at 100 pages and fails rather than return a truncated list', async () => {
    const m = mockFetch({ handler: (c) => {
      const page = Number(new URL(c.url).searchParams.get('page'));
      return allowPage(page, 1000, [entry(page)]);
    } });
    await expect(make(m).getAllowList(10001)).rejects.toMatchObject({ status: 0, path: '/settings/10001/allow-list/', message: 'paging exceeded 100 pages' });
    expect(m.dataCalls()).toHaveLength(100);
  });

  it('reads exactly 100 pages without failing', async () => {
    const m = mockFetch({ handler: (c) => {
      const page = Number(new URL(c.url).searchParams.get('page'));
      return allowPage(page, 100, [entry(page)]);
    } });
    expect((await make(m).getAllowList(10001)).entries).toHaveLength(100);
  });

  it('getSatIgnoreIps merges total_pages pages of data', async () => {
    const rule = (n: number) => ({ id: n, raw_values: `192.0.2.${n}` });
    const m = mockFetch({ responses: [
      { body: { page: 1, total_pages: 2, total_count: 2, data: [rule(1)] } },
      { body: { page: 2, total_pages: 2, total_count: 2, data: [rule(2)] } },
    ] });
    expect((await make(m).getSatIgnoreIps(10001)).map((r) => r.id)).toEqual([1, 2]);
    expect(path(m.dataCalls()[1].url)).toBe('/sat/10001/ignore-ips/?page=2');
  });

  it('getCampaignReportRecipients merges pages', async () => {
    const m = mockFetch({ responses: [{ body: { page: 1, total_pages: 1, total_count: 1, data: [{ id: 7, email: 'reports@acme.example' }] } }] });
    expect(await make(m).getCampaignReportRecipients(10001)).toEqual([{ id: 7, email: 'reports@acme.example' }]);
    expect(path(m.dataCalls()[0].url)).toBe('/sat/10001/campaign-report-recipients/?page=1');
  });

  it('exposes no write or generic request method', () => {
    expectTypeOf<IronscalesReadClient>().not.toHaveProperty('request');
    expectTypeOf<IronscalesReadClient>().not.toHaveProperty('post');
    expectTypeOf<IronscalesReadClient>().not.toHaveProperty('put');
    expectTypeOf<keyof IronscalesReadClient>().toEqualTypeOf<
      | 'listCompanies' | 'getCompany' | 'getStats' | 'getFeatures' | 'getAccountTakeover' | 'getAllowList'
      | 'getIncidentAlerts' | 'getChallengedAlerts' | 'getSatSetup' | 'getSatIgnoreIps'
      | 'getCampaignReportRecipients' | 'get911Email' | 'getAutoSync'
      | 'companies' | 'licensing' | 'mailboxes' | 'incidents' | 'mitigation' | 'emails' | 'sat' | 'vendors'
    >();
  });

  it('barrel does not export the transport', async () => {
    const mod = await import('./index.js');
    expect(Object.keys(mod)).not.toContain('IronscalesHttp');
    expect(Object.keys(mod)).toContain('IronscalesReadClient');
  });
});
