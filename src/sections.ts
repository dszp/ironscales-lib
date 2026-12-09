/**
 * Read sections beyond the settings audit: companies (paged list, auto-sync detail), licensing,
 * mailboxes, incidents, mitigation, escalated emails, SAT content and campaigns, vendors.
 *
 * Every method is a documented AppAPI read, called with the read client's view-scoped token.
 * Three reads take their filters as a JSON body; those go through `postRead`, which refuses any
 * path not on its allow-list. Option names are the API's own query parameter names, so the
 * Swagger's descriptions apply to them unchanged.
 *
 * Paged endpoints return ONE page as a `Page<T>`; pass the result-producing call to
 * `collectPages` to read them all.
 *
 * Not covered, because no read scope opens them: integration status (needs
 * `partner.company.edit`), deepfake events (needs `partner.all` or `company.all`), and the
 * participant calculation POST (needs `company.edit`).
 */
import type { IronscalesHttp, Query } from './http.js';
import { collectPages, toPage, type Page } from './paging.js';
import type {
  AccountTakeoverDetails, AutoSyncGroup, CampaignParticipant, CampaignSummary, Company, ComplianceRow,
  CtaPage, DomainStat, EmailStats, EscalatedEmail, ImpersonationIncident, Incident, IncidentDetails,
  LandingPage, LicensedDomains, Mailbox, MailboxPerformance, MitigationIncident, MitigationRecord,
  MitigationStats, MitigationStatsV2, OpenIncidentIds, ParticipantMatch, Participants, Plan,
  RemediationStatuses, SatCampaign, SatCampaignDetail, SatCampaignRef, SatCampaignStats, SatTemplate,
  SatTraining, SyncedMailbox, TargetCount, TemplateCategory, TrainingPreview, TrainingProvider,
  VendorsPage,
} from './model.js';

type Http = Pick<IronscalesHttp, 'get' | 'postRead'>;

/** Mitigation and SAT period codes: 0 last 24 h, 1 last 7 days, 2 last 90 days, 3 last 180 days, 4 last 360 days, 5 year to date, 6 all time. */
export type Period = 0 | 1 | 2 | 3 | 4 | 5 | 6;
/** Mailbox report periods. 5 is a custom range and needs customPeriodFrom/To as MM-DD-YYYY. */
export type ReportPeriod = 1 | 2 | 3 | 4 | 5;

export interface PageQuery { page?: number }
export interface SizedPageQuery extends PageQuery { page_size?: number }
export interface TimeWindow { start_time: string; end_time: string; include_scanback?: boolean }

const q = (o?: object): Query | undefined => o as Query | undefined;

export class CompanyReads {
  readonly #http: Http;
  constructor(http: Http) { this.#http = http; }

  /** One page of /company/list/v2/: like listCompanies, plus plan expiration dates. */
  async listPage(opts: PageQuery & { name?: string; domain?: string } = {}): Promise<Page<Company>> {
    return toPage(await this.#http.get('/company/list/v2/', q(opts)), 'data');
  }

  /** Every page of /company/list/v2/. */
  listDetailed(opts: { name?: string; domain?: string } = {}): Promise<Company[]> {
    return collectPages((page) => this.listPage({ ...opts, page }));
  }

  async autoSyncGroups(id: number, opts: PageQuery & { query?: string; gd_admin_email?: string } = {}): Promise<Page<AutoSyncGroup>> {
    return toPage(await this.#http.get(`/company/${id}/auto-sync/groups/`, q(opts)), 'groups');
  }

  async syncedMailboxes(id: number, opts: PageQuery = {}): Promise<Page<SyncedMailbox>> {
    return toPage(await this.#http.get(`/company/${id}/auto-sync/mailboxes/`, q(opts)), 'emails');
  }
}

/** Needs `partner.license.view` for plan and planDetails; the domain reads need only view scopes. */
export class LicensingReads {
  readonly #http: Http;
  constructor(http: Http) { this.#http = http; }

  plan(id: number): Promise<Plan> { return this.#http.get(`/plans/${id}`); }
  planDetails(id: number): Promise<Plan> { return this.#http.get(`/plans-details/${id}`); }
  domains(id: number): Promise<LicensedDomains> { return this.#http.get(`/plans/domains/${id}/`); }
  domainsDetails(id: number): Promise<LicensedDomains> { return this.#http.get(`/plans-details/domains/${id}/`); }
  domainStats(id: number): Promise<DomainStat[]> { return this.#http.get(`/plans/domains-stats/${id}/`); }
}

export interface MailboxQuery extends PageQuery {
  items_per_page?: number;
  ids?: number[]; exclude_ids?: number[]; search?: string; is_enabled?: boolean; tags?: string[];
  first_name?: string; last_name?: string; department?: string; email?: string; title?: string;
  is_protected?: boolean; language?: string; awareness?: string[];
  sort?: 'id' | 'title' | 'department' | 'first_name' | 'last_name' | 'email' | 'awareness' | 'is_enabled' | 'language' | 'is_protected';
  order?: 'asc' | 'desc';
}
export interface ReportQuery extends PageQuery { period?: ReportPeriod; customPeriodFrom?: string; customPeriodTo?: string }

export class MailboxReads {
  readonly #http: Http;
  constructor(http: Http) { this.#http = http; }

  async list(id: number, opts: MailboxQuery = {}): Promise<Page<Mailbox>> {
    return toPage(await this.#http.get(`/mailboxes/${id}/list/`, q(opts)), 'mailboxes');
  }

  async complianceReport(id: number, opts: ReportQuery = {}): Promise<Page<ComplianceRow>> {
    return toPage(await this.#http.get(`/mailboxes/${id}/compliance-report/`, q(opts)), 'data');
  }

  /** User campaign performance. Period 5 (custom) needs customPeriodFrom/To as MM-DD-YYYY. */
  async campaignPerformance(id: number, opts: ReportQuery & { country?: string; department?: string; campaignType?: string[] } = {}): Promise<Page<MailboxPerformance>> {
    return toPage(await this.#http.get(`/mailboxes/${id}/user-campaigns-performance/`, q(opts)), 'data');
  }
}

export interface IncidentQuery extends PageQuery {
  items_per_page?: number;
  sort?: string; order?: 'asc' | 'desc';
  created_start_time?: string; created_end_time?: string; incidentID?: number;
  search_email_subject?: string; search_sender_name?: string; search_sender_email?: string;
  search_recipient_name?: string; search_recipient_email?: string;
  classification?: string[]; challenged_type?: 'release_request' | 'end_user_report';
  challenged_start_date?: string; challenged_end_date?: string; state?: string[];
}

export class IncidentReads {
  readonly #http: Http;
  constructor(http: Http) { this.#http = http; }

  /** Needs `partner.mitigation.view`. */
  async list(id: number, opts: IncidentQuery & {
    reportType?: 'all' | 'email' | 'ato' | 'teams' | 'msft_quarantine'; period?: Period;
    last_update_start_time?: string; last_update_end_time?: string;
  } = {}): Promise<Page<Incident>> {
    return toPage(await this.#http.get(`/incident/${id}/list/`, q(opts)), 'incidents');
  }

  /** Needs `partner.mitigation.view` in practice, though the Swagger lists view scopes. */
  async scanbackList(id: number, opts: IncidentQuery = {}): Promise<Page<Incident>> {
    return toPage(await this.#http.get(`/incident/${id}/scanback-list/`, q(opts)), 'incidents');
  }

  /** IDs of open incidents (the only status the API accepts). */
  openIds(id: number): Promise<OpenIncidentIds> { return this.#http.get(`/incident/${id}/open/`); }

  get(id: number, incidentId: number): Promise<IncidentDetails> {
    return this.#http.get(`/incident/${id}/details/${incidentId}`);
  }

  remediationStatuses(id: number, window: TimeWindow): Promise<RemediationStatuses> {
    return this.#http.get(`/incident/${id}/stats/remediation-statuses/`, q(window));
  }

  /** Not exercised live: no company had an account-takeover incident when this was written. */
  accountTakeoverDetails(id: number, incidentId: number, opts: PageQuery & { items_per_page?: number; title?: string[]; location?: string[]; ip?: string[] } = {}): Promise<AccountTakeoverDetails> {
    return this.#http.get(`/incident/${id}/account-takeover/${incidentId}/details/`, q(opts));
  }
}

export class MitigationReads {
  readonly #http: Http;
  constructor(http: Http) { this.#http = http; }

  stats(id: number, period: Period): Promise<MitigationStats> { return this.#http.get(`/mitigation/${id}/stats/`, { period }); }
  statsV2(id: number, period: Period): Promise<MitigationStatsV2> { return this.#http.get(`/mitigation/${id}/stats/v2/`, { period }); }
  emailStats(id: number, window: TimeWindow): Promise<EmailStats> { return this.#http.get(`/mitigation/${id}/stats/emails/`, q(window)); }

  async mostTargetedDepartments(id: number, window: TimeWindow): Promise<TargetCount[]> {
    return ((await this.#http.get<{ items?: TargetCount[] }>(`/mitigation/${id}/stats/most-targeted-departments/`, q(window)))?.items) ?? [];
  }

  async mostTargetedEmployees(id: number, window: TimeWindow): Promise<TargetCount[]> {
    return ((await this.#http.get<{ items?: TargetCount[] }>(`/mitigation/${id}/stats/most-targeted-employees/`, q(window)))?.items) ?? [];
  }

  /** Remediated incidents, 1000 per page. `period` is a Period code as a string. */
  async incidentDetails(id: number, opts: PageQuery & { period?: string } = {}): Promise<Page<MitigationIncident>> {
    return toPage(await this.#http.get(`/mitigation/${id}/incidents/details/`, q(opts)), 'incidents');
  }

  /** Latest impersonation attempts, unpaged (the API caps it). IDs are attempts, not incidents. */
  async latestImpersonation(id: number, period: Period): Promise<Page<ImpersonationIncident>> {
    return toPage(await this.#http.get(`/mitigation/${id}/impersonation/details/`, { period }), 'incidents');
  }

  /** Impersonation attempts, 50 per page, through the read POST. */
  async impersonation(id: number, opts: { page?: number; period?: string } = {}): Promise<Page<ImpersonationIncident>> {
    return toPage(await this.#http.postRead(`/mitigation/${id}/impersonation/details/`, opts), 'incidents');
  }

  /** Per-mailbox mitigations for the given incidents, through the read POST. */
  async mitigations(id: number, opts: { incidents: number[]; page?: number; period?: string }): Promise<Page<MitigationRecord>> {
    return toPage(await this.#http.postRead(`/mitigation/${id}/details/`, opts), 'mitigations');
  }
}

export interface EmailQuery extends SizedPageQuery {
  start_time?: string; end_time?: string; recipient?: string; threat_type?: string[]; classification?: string[];
  is_scanback_report?: boolean; incident_id?: number; challenged_type?: 'release_request' | 'end_user_report';
}

export class EmailReads {
  readonly #http: Http;
  constructor(http: Http) { this.#http = http; }

  /** Escalated emails. Large: thousands of pages a month for a busy company, so window and page it. */
  async list(id: number, opts: EmailQuery = {}): Promise<Page<EscalatedEmail>> {
    return toPage(await this.#http.get(`/emails/${id}/`, q(opts)), 'emails');
  }
}

export interface CampaignQuery extends SizedPageQuery {
  search?: string; flow_types?: number[]; locale_ids?: number[]; statuses?: number[];
  scheduled_date_from?: string; scheduled_date_to?: string; scheduled_time_from?: string; scheduled_time_to?: string;
}

export class SatReads {
  readonly #http: Http;
  constructor(http: Http) { this.#http = http; }

  async campaigns(id: number, opts: CampaignQuery = {}): Promise<Page<SatCampaign>> {
    return toPage(await this.#http.get(`/sat/${id}/campaigns/`, q(opts)), 'data');
  }
  async campaignLookup(id: number, opts: CampaignQuery = {}): Promise<Page<SatCampaignRef>> {
    return toPage(await this.#http.get(`/sat/${id}/campaigns/lookup/`, q(opts)), 'data');
  }
  campaign(id: number, campaignId: number): Promise<SatCampaignDetail> { return this.#http.get(`/sat/${id}/campaigns/${campaignId}/`); }
  campaignStats(id: number, campaignId: number): Promise<SatCampaignStats> { return this.#http.get(`/sat/${id}/campaigns/${campaignId}/stats/`); }

  /** Campaign summaries from /campaigns/{id}/details (the older reporting endpoint). */
  async campaignSummaries(id: number, opts: PageQuery & { period: Period; status?: string[]; name?: string }): Promise<Page<CampaignSummary>> {
    return toPage(await this.#http.get(`/campaigns/${id}/details`, q(opts)), 'campaigns');
  }
  /** Per-participant results for one campaign, 100 per page. */
  async campaignParticipants(id: number, campaignId: number, opts: PageQuery = {}): Promise<Page<CampaignParticipant>> {
    return toPage(await this.#http.get(`/campaigns/${id}/participants-details`, { campaign_id: campaignId, ...q(opts) }), 'participants');
  }

  async templates(id: number, opts: SizedPageQuery & {
    created_by?: string[]; locale_ids?: number[]; type?: number[]; search?: string; category_ids?: number[]; level?: number[];
    sort?: 'last_updated' | 'name' | 'avg_click_rate' | 'avg_reported_rate'; order?: 'asc' | 'desc';
  } = {}): Promise<Page<SatTemplate>> {
    return toPage(await this.#http.get(`/sat/${id}/templates/`, q(opts)), 'data');
  }
  async templateCategories(id: number): Promise<TemplateCategory[]> {
    return ((await this.#http.get<{ data?: TemplateCategory[] }>(`/sat/${id}/templates/categories/`))?.data) ?? [];
  }

  /** Trainings from one provider; `vendor` is a provider id from trainingProviders. */
  async trainings(id: number, opts: SizedPageQuery & { vendor: number; locale_ids?: number[] }): Promise<Page<SatTraining>> {
    return toPage(await this.#http.get(`/sat/${id}/trainings/`, q(opts)), 'data');
  }
  async trainingProviders(id: number): Promise<TrainingProvider[]> {
    return ((await this.#http.get<{ data?: TrainingProvider[] }>(`/sat/${id}/trainings/providers/`))?.data) ?? [];
  }
  trainingPreview(id: number, trainingId: number, localeId: number): Promise<TrainingPreview> {
    return this.#http.get(`/sat/${id}/trainings/${trainingId}/preview/`, { locale_id: localeId });
  }

  async ctaPages(id: number, opts: SizedPageQuery & { search?: string } = {}): Promise<Page<CtaPage>> {
    return toPage(await this.#http.get(`/sat/${id}/cta/`, q(opts)), 'data');
  }
  async landingPages(id: number, opts: SizedPageQuery & { locale_ids?: number[]; search?: string; created_by?: string[] } = {}): Promise<Page<LandingPage>> {
    return toPage(await this.#http.get(`/sat/${id}/landing-pages/`, q(opts)), 'data');
  }

  /** Participant candidates grouped by category (names, departments, tags, ...). */
  participants(id: number): Promise<Participants> { return this.#http.get(`/sat/${id}/participants/`); }

  /** Name/email/tag search over participants. The API needs at least 3 characters. */
  async searchParticipants(id: number, search: string): Promise<ParticipantMatch[]> {
    if (search.trim().length < 3) throw new Error('search must be at least 3 characters');
    return ((await this.#http.postRead<{ items?: ParticipantMatch[] }>(`/sat/${id}/participants/search/`, { search }))?.items) ?? [];
  }
}

export class VendorReads {
  readonly #http: Http;
  constructor(http: Http) { this.#http = http; }

  /** Vendor Base. Answers 403 "Vendor Base is not enabled" for companies without it; not exercised live. */
  list(id: number, opts: { limit?: number; offset?: number; search?: string; window?: '1d' | '7d' | '30d' | '90d' | '1y' } = {}): Promise<VendorsPage> {
    return this.#http.get(`/vendors/${id}/`, q(opts));
  }
}
