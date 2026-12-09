/**
 * Live smoke test against the real AppAPI. Self-skips without IRONSCALES_API_KEY, so `pnpm test`
 * stays green on a fresh clone. Asserts only that each read succeeds and has its top-level keys;
 * it prints no tenant data.
 */
import { describe, expect, it } from 'vitest';
import { IronscalesReadClient } from './readClient.js';
import { IronscalesApiError } from './errors.js';

const apiKey = process.env.IRONSCALES_API_KEY;

describe.skipIf(!apiKey)('IronscalesReadClient (live)', () => {
  const client = new IronscalesReadClient({ apiKey: apiKey ?? '' });

  it('lists companies and reads every area of one child company', async () => {
    const companies = await client.listCompanies();
    expect(companies.length).toBeGreaterThan(0);
    const child = companies.find((c) => c.partner_id !== undefined && c.partner_id !== c.id) ?? companies[0];

    expect(await client.getCompany(child.id)).toHaveProperty('id', child.id);
    expect(await client.getStats(child.id)).toHaveProperty('protected_mailboxes');
    expect(typeof (await client.getFeatures(child.id))).toBe('object');
    expect(await client.getAccountTakeover(child.id)).toHaveProperty('sensitivity');
    expect(await client.getAllowList(child.id)).toHaveProperty('entries');
    expect(await client.getIncidentAlerts(child.id)).toHaveProperty('recipients');
    expect(await client.getChallengedAlerts(child.id)).toHaveProperty('recipients');
    expect(await client.getSatSetup(child.id)).toHaveProperty('timezone');
    expect(Array.isArray(await client.getSatIgnoreIps(child.id))).toBe(true);
    expect(Array.isArray(await client.getCampaignReportRecipients(child.id))).toBe(true);
    expect(await client.get911Email(child.id)).toHaveProperty('is_enabled');
    expect(await client.getAutoSync(child.id)).toHaveProperty('in_progress');
  }, 60_000);

  it('reads every section of one child company', async () => {
    const child = (await client.listCompanies()).find((c) => c.partner_id !== undefined && c.partner_id !== c.id)!;
    const id = child.id;
    const now = new Date();
    const win = { start_time: new Date(now.getTime() - 30 * 864e5).toISOString().replace(/\.\d+Z$/, 'Z'), end_time: now.toISOString().replace(/\.\d+Z$/, 'Z') };

    expect((await client.companies.listPage()).items.length).toBeGreaterThan(0);
    expect(await client.companies.autoSyncGroups(id)).toHaveProperty('items');
    expect(await client.companies.syncedMailboxes(id)).toHaveProperty('items');
    expect(await client.licensing.plan(id)).toHaveProperty('planType');
    expect(await client.licensing.planDetails(id)).toHaveProperty('planType');
    expect(await client.licensing.domains(id)).toHaveProperty('licensed_domains');
    expect(await client.licensing.domainsDetails(id)).toHaveProperty('licensed_domains');
    expect(Array.isArray(await client.licensing.domainStats(id))).toBe(true);
    expect((await client.mailboxes.list(id, { items_per_page: 5 })).totalCount).toBeGreaterThanOrEqual(0);
    expect(await client.mailboxes.complianceReport(id, { period: 1 })).toHaveProperty('items');
    expect(await client.mailboxes.campaignPerformance(id, { period: 1 })).toHaveProperty('items');
    const incidents = await client.incidents.list(id, { items_per_page: 5, period: 2 });
    expect(incidents).toHaveProperty('items');
    expect(await client.incidents.scanbackList(id, { items_per_page: 5 })).toHaveProperty('items');
    const open = await client.incidents.openIds(id);
    expect(Array.isArray(open.incident_ids)).toBe(true);
    expect(await client.incidents.remediationStatuses(id, win)).toBeTypeOf('object');
    const anyIncident = incidents.items[0]?.incidentID ?? open.incident_ids[0];
    if (anyIncident) {
      expect(await client.incidents.get(id, anyIncident)).toHaveProperty('incident_id', anyIncident);
      expect(await client.mitigation.mitigations(id, { incidents: [anyIncident] })).toHaveProperty('items');
    }
    expect(await client.mitigation.stats(id, 2)).toBeTypeOf('object');
    expect(await client.mitigation.statsV2(id, 2)).toBeTypeOf('object');
    expect(await client.mitigation.emailStats(id, win)).toBeTypeOf('object');
    expect(Array.isArray(await client.mitigation.mostTargetedDepartments(id, win))).toBe(true);
    expect(Array.isArray(await client.mitigation.mostTargetedEmployees(id, win))).toBe(true);
    expect(await client.mitigation.incidentDetails(id, { period: '0' })).toHaveProperty('items');
    expect(await client.mitigation.latestImpersonation(id, 0)).toHaveProperty('items');
    expect(await client.mitigation.impersonation(id, { period: '0' })).toHaveProperty('items');
    expect(await client.emails.list(id, { ...win, page_size: 5 })).toHaveProperty('items');
    const camps = await client.sat.campaigns(id, { page_size: 5 });
    expect(await client.sat.campaignLookup(id, { page_size: 5 })).toHaveProperty('items');
    if (camps.items[0]) {
      expect(await client.sat.campaign(id, camps.items[0].id)).toHaveProperty('id', camps.items[0].id);
      expect(await client.sat.campaignStats(id, camps.items[0].id)).toBeTypeOf('object');
      expect(await client.sat.campaignParticipants(id, camps.items[0].id)).toHaveProperty('items');
    }
    expect(await client.sat.campaignSummaries(id, { period: 2 })).toHaveProperty('items');
    expect(await client.sat.templates(id, { page_size: 5 })).toHaveProperty('items');
    expect(Array.isArray(await client.sat.templateCategories(id))).toBe(true);
    const providers = await client.sat.trainingProviders(id);
    expect(providers.length).toBeGreaterThan(0);
    const trainings = await client.sat.trainings(id, { vendor: providers[0].id, page_size: 5 });
    if (trainings.items[0]) expect(await client.sat.trainingPreview(id, trainings.items[0].id, 1)).toHaveProperty('content_url');
    expect(await client.sat.ctaPages(id, { page_size: 5 })).toHaveProperty('items');
    expect(await client.sat.landingPages(id, { page_size: 5 })).toHaveProperty('items');
    expect(await client.sat.participants(id)).toBeTypeOf('object');
    expect(Array.isArray(await client.sat.searchParticipants(id, 'admin'))).toBe(true);
    // Vendor Base is off for every company today: the read is accepted and answers 403 with a reason.
    await client.vendors.list(id, { limit: 5 }).then(
      (v) => expect(v).toBeTypeOf('object'),
      (e) => expect(e).toBeInstanceOf(IronscalesApiError),
    );
  }, 180_000);
});
