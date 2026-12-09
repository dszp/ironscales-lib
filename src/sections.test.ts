import { describe, expect, expectTypeOf, it } from 'vitest';
import { IronscalesReadClient } from './readClient.js';
import { collectPages } from './paging.js';
import { DEFAULT_BASE_URL } from './http.js';
import { mockFetch } from './testkit.js';

const make = (m: ReturnType<typeof mockFetch>) => new IronscalesReadClient({ apiKey: 'key-0000-not-a-real-key', fetchImpl: m.fetchImpl, sleep: async () => {} });
const path = (u: string) => decodeURIComponent(u.slice(DEFAULT_BASE_URL.length));
type C = IronscalesReadClient;

// [label, call, expected path+query, response body, expected result]
const single: [string, (c: C) => Promise<unknown>, string][] = [
  ['licensing.plan', (c) => c.licensing.plan(10001), '/plans/10001'],
  ['licensing.planDetails', (c) => c.licensing.planDetails(10001), '/plans-details/10001'],
  ['licensing.domains', (c) => c.licensing.domains(10001), '/plans/domains/10001/'],
  ['licensing.domainsDetails', (c) => c.licensing.domainsDetails(10001), '/plans-details/domains/10001/'],
  ['licensing.domainStats', (c) => c.licensing.domainStats(10001), '/plans/domains-stats/10001/'],
  ['incidents.openIds', (c) => c.incidents.openIds(10001), '/incident/10001/open/'],
  ['incidents.get', (c) => c.incidents.get(10001, 555), '/incident/10001/details/555'],
  ['incidents.remediationStatuses', (c) => c.incidents.remediationStatuses(10001, { start_time: '2030-01-01T00:00:00Z', end_time: '2030-01-31T00:00:00Z', include_scanback: true }),
    '/incident/10001/stats/remediation-statuses/?start_time=2030-01-01T00:00:00Z&end_time=2030-01-31T00:00:00Z&include_scanback=true'],
  ['mitigation.stats', (c) => c.mitigation.stats(10001, 2), '/mitigation/10001/stats/?period=2'],
  ['mitigation.statsV2', (c) => c.mitigation.statsV2(10001, 2), '/mitigation/10001/stats/v2/?period=2'],
  ['mitigation.emailStats', (c) => c.mitigation.emailStats(10001, { start_time: 'a', end_time: 'b' }), '/mitigation/10001/stats/emails/?start_time=a&end_time=b'],
  ['sat.participants', (c) => c.sat.participants(10001), '/sat/10001/participants/'],
  ['sat.campaign', (c) => c.sat.campaign(10001, 77), '/sat/10001/campaigns/77/'],
  ['sat.campaignStats', (c) => c.sat.campaignStats(10001, 77), '/sat/10001/campaigns/77/stats/'],
  ['sat.trainingPreview', (c) => c.sat.trainingPreview(10001, 9, 1), '/sat/10001/trainings/9/preview/?locale_id=1'],
  ['incidents.accountTakeoverDetails', (c) => c.incidents.accountTakeoverDetails(10001, 555, { page: 2, ip: ['192.0.2.1'] }), '/incident/10001/account-takeover/555/details/?page=2&ip=192.0.2.1'],
  ['vendors.list', (c) => c.vendors.list(10001, { limit: 5, offset: 10, window: '30d' }), '/vendors/10001/?limit=5&offset=10&window=30d'],
];

// [label, call, expected path+query, items key in the API body]
const paged: [string, (c: C) => Promise<unknown>, string, string][] = [
  ['companies.listPage', (c) => c.companies.listPage({ page: 2 }), '/company/list/v2/?page=2', 'data'],
  ['companies.autoSyncGroups', (c) => c.companies.autoSyncGroups(10001, { page: 2 }), '/company/10001/auto-sync/groups/?page=2', 'groups'],
  ['companies.syncedMailboxes', (c) => c.companies.syncedMailboxes(10001, { page: 2 }), '/company/10001/auto-sync/mailboxes/?page=2', 'emails'],
  ['mailboxes.list', (c) => c.mailboxes.list(10001, { page: 2, items_per_page: 50, is_enabled: true }), '/mailboxes/10001/list/?page=2&items_per_page=50&is_enabled=true', 'mailboxes'],
  ['mailboxes.complianceReport', (c) => c.mailboxes.complianceReport(10001, { period: 1, page: 2 }), '/mailboxes/10001/compliance-report/?period=1&page=2', 'data'],
  ['mailboxes.campaignPerformance', (c) => c.mailboxes.campaignPerformance(10001, { period: 5, customPeriodFrom: '11-01-2030', customPeriodTo: '11-30-2030', page: 2 }),
    '/mailboxes/10001/user-campaigns-performance/?period=5&customPeriodFrom=11-01-2030&customPeriodTo=11-30-2030&page=2', 'data'],
  ['incidents.list', (c) => c.incidents.list(10001, { page: 2, period: 2, state: ['open', 'closed'], reportType: 'ato' }), '/incident/10001/list/?page=2&period=2&state=open&state=closed&reportType=ato', 'incidents'],
  ['incidents.scanbackList', (c) => c.incidents.scanbackList(10001, { page: 2 }), '/incident/10001/scanback-list/?page=2', 'incidents'],
  ['mitigation.incidentDetails', (c) => c.mitigation.incidentDetails(10001, { page: 2, period: '2' }), '/mitigation/10001/incidents/details/?page=2&period=2', 'incidents'],
  ['emails.list', (c) => c.emails.list(10001, { start_time: 'a', end_time: 'b', page: 2, page_size: 50 }), '/emails/10001/?start_time=a&end_time=b&page=2&page_size=50', 'emails'],
  ['sat.campaigns', (c) => c.sat.campaigns(10001, { page: 2, statuses: [1, 2] }), '/sat/10001/campaigns/?page=2&statuses=1&statuses=2', 'data'],
  ['sat.campaignLookup', (c) => c.sat.campaignLookup(10001, { page: 2 }), '/sat/10001/campaigns/lookup/?page=2', 'data'],
  ['sat.campaignSummaries', (c) => c.sat.campaignSummaries(10001, { period: 2, page: 2 }), '/campaigns/10001/details?period=2&page=2', 'campaigns'],
  ['sat.campaignParticipants', (c) => c.sat.campaignParticipants(10001, 77, { page: 2 }), '/campaigns/10001/participants-details?campaign_id=77&page=2', 'participants'],
  ['sat.templates', (c) => c.sat.templates(10001, { page: 2, sort: 'name' }), '/sat/10001/templates/?page=2&sort=name', 'data'],
  ['sat.trainings', (c) => c.sat.trainings(10001, { vendor: 1, page: 2 }), '/sat/10001/trainings/?vendor=1&page=2', 'data'],
  ['sat.ctaPages', (c) => c.sat.ctaPages(10001, { page: 2 }), '/sat/10001/cta/?page=2', 'data'],
  ['sat.landingPages', (c) => c.sat.landingPages(10001, { page: 2 }), '/sat/10001/landing-pages/?page=2', 'data'],
];

describe('read sections', () => {
  for (const [label, call, expected] of single) {
    it(`${label} reads ${expected}`, async () => {
      const m = mockFetch({ responses: [{ body: { x: 1 } }] });
      expect(await call(make(m))).toEqual({ x: 1 });
      expect(m.dataCalls()[0].method).toBe('GET');
      expect(path(m.dataCalls()[0].url)).toBe(expected);
    });
  }

  for (const [label, call, expected, key] of paged) {
    it(`${label} reads one page of ${expected} as a Page`, async () => {
      const m = mockFetch({ responses: [{ body: { page: 2, total_pages: 5, total_count: 42, [key]: [{ id: 1 }], extra: 'kept' } }] });
      expect(await call(make(m))).toEqual({ items: [{ id: 1 }], page: 2, totalPages: 5, totalCount: 42, meta: { extra: 'kept' } });
      expect(m.dataCalls()[0].method).toBe('GET');
      expect(path(m.dataCalls()[0].url)).toBe(expected);
    });
  }

  const unwrapped: [string, (c: C) => Promise<unknown>, string, unknown][] = [
    ['mitigation.mostTargetedDepartments', (c) => c.mitigation.mostTargetedDepartments(10001, { start_time: 'a', end_time: 'b' }), '/mitigation/10001/stats/most-targeted-departments/?start_time=a&end_time=b', { items: [{ name: 'Finance', emails_count: 3 }] }],
    ['mitigation.mostTargetedEmployees', (c) => c.mitigation.mostTargetedEmployees(10001, { start_time: 'a', end_time: 'b' }), '/mitigation/10001/stats/most-targeted-employees/?start_time=a&end_time=b', { items: [{ name: 'Finance', emails_count: 3 }] }],
    ['sat.templateCategories', (c) => c.sat.templateCategories(10001), '/sat/10001/templates/categories/', { data: [{ name: 'Finance', emails_count: 3 }] }],
    ['sat.trainingProviders', (c) => c.sat.trainingProviders(10001), '/sat/10001/trainings/providers/', { data: [{ name: 'Finance', emails_count: 3 }] }],
  ];
  for (const [label, call, expected, body] of unwrapped) {
    it(`${label} reads ${expected} and unwraps its list`, async () => {
      const m = mockFetch({ responses: [{ body }, { body: {} }] });
      const c = make(m);
      expect(await call(c)).toEqual([{ name: 'Finance', emails_count: 3 }]);
      expect(path(m.dataCalls()[0].url)).toBe(expected);
      expect(await call(c)).toEqual([]);
    });
  }

  it('mitigation.latestImpersonation reads the unpaged GET as a Page', async () => {
    const m = mockFetch({ responses: [{ body: { page: null, total_pages: null, incidents: [{ incidentID: 1 }], messages: ['capped'] } }] });
    expect(await make(m).mitigation.latestImpersonation(10001, 0)).toEqual({ items: [{ incidentID: 1 }], page: undefined, totalPages: undefined, totalCount: undefined, meta: { messages: ['capped'] } });
    expect(path(m.dataCalls()[0].url)).toBe('/mitigation/10001/impersonation/details/?period=0');
  });

  it('a page with no items key reads as empty, not a crash', async () => {
    const m = mockFetch({ responses: [{ body: { page: null, total_pages: null } }] });
    expect(await make(m).incidents.scanbackList(10001)).toEqual({ items: [], page: undefined, totalPages: undefined, totalCount: undefined, meta: {} });
  });

  it('mitigation.impersonation pages through the read POST', async () => {
    const m = mockFetch({ responses: [{ body: { page: 1, total_pages: 22, incidents: [{ incidentID: 1 }], messages: [] } }] });
    const got = await make(m).mitigation.impersonation(10001, { page: 1, period: '2' });
    expect(got).toMatchObject({ items: [{ incidentID: 1 }], totalPages: 22, meta: { messages: [] } });
    expect(m.dataCalls()[0]).toMatchObject({ method: 'POST', body: { page: 1, period: '2' } });
    expect(path(m.dataCalls()[0].url)).toBe('/mitigation/10001/impersonation/details/');
  });

  it('mitigation.mitigations reads per-mailbox mitigations through the read POST', async () => {
    const m = mockFetch({ responses: [{ body: { page: 1, total_pages: 1, mitigations: [{ mitigationID: 3 }], messages: [] } }] });
    const got = await make(m).mitigation.mitigations(10001, { incidents: [555], period: '6' });
    expect(got.items).toEqual([{ mitigationID: 3 }]);
    expect(m.dataCalls()[0]).toMatchObject({ method: 'POST', body: { incidents: [555], period: '6' } });
    expect(path(m.dataCalls()[0].url)).toBe('/mitigation/10001/details/');
  });

  it('sat.searchParticipants posts the search and unwraps items', async () => {
    const m = mockFetch({ responses: [{ body: { items: [{ mail: 'a@acme.example' }] } }] });
    expect(await make(m).sat.searchParticipants(10001, 'acme')).toEqual([{ mail: 'a@acme.example' }]);
    expect(m.dataCalls()[0]).toMatchObject({ method: 'POST', body: { search: 'acme' } });
  });

  it('sat.searchParticipants refuses a search under 3 characters before calling the API', async () => {
    const m = mockFetch();
    await expect(make(m).sat.searchParticipants(10001, 'ab')).rejects.toThrow(/at least 3/);
    expect(m.calls).toHaveLength(0);
  });

  it('companies.listDetailed merges every v2 page', async () => {
    const m = mockFetch({ responses: [
      { body: { page: 1, total_pages: 2, data: [{ id: 1, name: 'A' }] } },
      { body: { page: 2, total_pages: 2, data: [{ id: 2, name: 'B' }] } },
    ] });
    expect((await make(m).companies.listDetailed()).map((c) => c.id)).toEqual([1, 2]);
  });
});

describe('collectPages', () => {
  it('follows totalPages and concatenates items', async () => {
    const seen: number[] = [];
    const got = await collectPages(async (page) => { seen.push(page); return { items: [page], page, totalPages: 3, meta: {} }; });
    expect(got).toEqual([1, 2, 3]);
    expect(seen).toEqual([1, 2, 3]);
  });

  it('stops on an empty page or a missing page count', async () => {
    expect(await collectPages(async (page) => ({ items: page === 1 ? [1] : [], page, totalPages: 9, meta: {} }))).toEqual([1]);
    expect(await collectPages(async (page) => ({ items: [page], page, meta: {} }))).toEqual([1]);
  });

  it('throws rather than truncate past maxPages', async () => {
    await expect(collectPages(async (page) => ({ items: [page], page, totalPages: 50, meta: {} }), { maxPages: 10 }))
      .rejects.toThrow('paging exceeded 10 pages');
  });
});

describe('read surface', () => {
  it('no section exposes a write or generic request method', () => {
    for (const s of ['companies', 'licensing', 'mailboxes', 'incidents', 'mitigation', 'emails', 'sat', 'vendors'] as const) {
      const c = make(mockFetch());
      const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(c[s])).filter((n) => n !== 'constructor');
      expect(methods.length, s).toBeGreaterThan(0);
      for (const n of methods) expect(n, `${s}.${n}`).not.toMatch(/^(create|update|delete|add|remove|set|put|patch|post|request|classify|recluster|uncluster|approve|stop|copy|send|activate|disable|cancel|authorize|generate|bulk)/i);
    }
    expectTypeOf<C['sat']>().not.toHaveProperty('post');
    expectTypeOf<C['incidents']>().not.toHaveProperty('classify');
    expectTypeOf<C['mailboxes']>().not.toHaveProperty('request');
  });
});
