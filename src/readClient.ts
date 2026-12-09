/**
 * Read-only client. Holding one is proof the holder cannot change anything: the transport is a
 * `#private` field whose scopes can only be view scopes (READ_SCOPES or a subset), there is no
 * generic request method, the only POSTs are three allow-listed reads that take a JSON body,
 * and IRONSCALES itself refuses edits under a view-scoped token.
 *
 * The flat methods are the settings audit surface (what snapshot/drift compare). The section
 * properties (`licensing`, `incidents`, `sat`, ...) cover the rest of the readable API.
 */
import { IronscalesHttp } from './http.js';
import { IronscalesApiError } from './errors.js';
import type {
  AccountTakeover, AllowList, AllowListEntry, AutoSyncStatus, Company, CompanyFeatures, CompanyStats,
  Email911, Recipients, ReportRecipient, SatIgnoreIp, SatSetup,
} from './model.js';

import {
  CompanyReads, EmailReads, IncidentReads, LicensingReads, MailboxReads, MitigationReads, SatReads, VendorReads,
} from './sections.js';

/**
 * Every view scope the read client can use. `partner.license.view` opens licensing plans and
 * `partner.mitigation.view` opens the incident lists; the rest need only the first two.
 */
export const READ_SCOPES = Object.freeze(['partner.company.view', 'company.view', 'partner.license.view', 'partner.mitigation.view'] as const);
export type ReadScope = (typeof READ_SCOPES)[number];

/** Hard stop for any paged read, whatever the API claims about its page count. */
const MAX_PAGES = 100;

export interface IronscalesReadConfig {
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Per-request timeout in ms. Default 30 s. */
  timeoutMs?: number;
  /**
   * Which view scopes to request. Default: all of READ_SCOPES. Narrow it when a key is not
   * permitted the license or mitigation scope (IRONSCALES refuses to mint a token for a scope the
   * company lacks); the reads that need a dropped scope then answer 403.
   */
  scopes?: readonly ReadScope[];
}

interface AllowListPage {
  allow_list?: AllowListEntry[];
  internal_active?: boolean;
  external_active?: boolean;
  pages_count?: number;
}

interface DataPage<T> {
  data?: T[];
  total_pages?: number;
}

export class IronscalesReadClient {
  readonly #http: IronscalesHttp;
  readonly companies: CompanyReads;
  readonly licensing: LicensingReads;
  readonly mailboxes: MailboxReads;
  readonly incidents: IncidentReads;
  readonly mitigation: MitigationReads;
  readonly emails: EmailReads;
  readonly sat: SatReads;
  readonly vendors: VendorReads;

  constructor(cfg: IronscalesReadConfig) {
    const scopes = cfg.scopes ?? READ_SCOPES;
    for (const s of scopes) {
      if (!(READ_SCOPES as readonly string[]).includes(s)) throw new Error(`not a read scope: ${String(s)}`);
    }
    this.#http = new IronscalesHttp({ ...cfg, scopes });
    this.companies = new CompanyReads(this.#http);
    this.licensing = new LicensingReads(this.#http);
    this.mailboxes = new MailboxReads(this.#http);
    this.incidents = new IncidentReads(this.#http);
    this.mitigation = new MitigationReads(this.#http);
    this.emails = new EmailReads(this.#http);
    this.sat = new SatReads(this.#http);
    this.vendors = new VendorReads(this.#http);
  }

  async listCompanies(): Promise<Company[]> {
    const body = await this.#http.get<{ companies?: Company[] }>('/company/list/');
    return body?.companies ?? [];
  }

  getCompany(id: number): Promise<Company> {
    return this.#http.get(`/company/${id}`);
  }

  getStats(id: number): Promise<CompanyStats> {
    return this.#http.get(`/company/${id}/stats/`);
  }

  getFeatures(id: number): Promise<CompanyFeatures> {
    return this.#http.get(`/company/${id}/features/`);
  }

  getAccountTakeover(id: number): Promise<AccountTakeover> {
    return this.#http.get(`/settings/${id}/account-takeover/`);
  }

  /** Every page merged. The API answers 400 to a page past the end, so it is never asked for one. */
  async getAllowList(id: number): Promise<AllowList> {
    const out: AllowList = { entries: [] };
    await this.#pages<AllowListPage, AllowListEntry>(`/settings/${id}/allow-list/`, (p) => {
      out.internal_active ??= p.internal_active;
      out.external_active ??= p.external_active;
      return { items: p.allow_list ?? [], totalPages: p.pages_count };
    }, out.entries);
    return out;
  }

  getIncidentAlerts(id: number): Promise<Recipients> {
    return this.#http.get(`/settings/${id}/incident-alerts/`);
  }

  getChallengedAlerts(id: number): Promise<Recipients> {
    return this.#http.get(`/settings/${id}/challenged-alerts/`);
  }

  getSatSetup(id: number): Promise<SatSetup> {
    return this.#http.get(`/sat/${id}/setup/`);
  }

  async getSatIgnoreIps(id: number): Promise<SatIgnoreIp[]> {
    const out: SatIgnoreIp[] = [];
    await this.#pages<DataPage<SatIgnoreIp>, SatIgnoreIp>(`/sat/${id}/ignore-ips/`, dataPage, out);
    return out;
  }

  async getCampaignReportRecipients(id: number): Promise<ReportRecipient[]> {
    const out: ReportRecipient[] = [];
    await this.#pages<DataPage<ReportRecipient>, ReportRecipient>(`/sat/${id}/campaign-report-recipients/`, dataPage, out);
    return out;
  }

  get911Email(id: number): Promise<Email911> {
    return this.#http.get(`/company/${id}/911-email/`);
  }

  getAutoSync(id: number): Promise<AutoSyncStatus> {
    return this.#http.get(`/company/${id}/auto-sync/`);
  }

  /**
   * Reads page 1, 2, ... into `into`. Stops after the last page the API reports, when it reports
   * no page count, or on an empty page. Throws rather than return a truncated list when the API
   * reports more than MAX_PAGES pages.
   */
  async #pages<P, T>(path: string, pick: (page: P) => { items: T[]; totalPages?: number }, into: T[]): Promise<void> {
    for (let page = 1; page <= MAX_PAGES; page++) {
      const { items, totalPages } = pick(await this.#http.get<P>(path, { page }));
      into.push(...items);
      if (!items.length || !totalPages || page >= totalPages) return;
    }
    throw new IronscalesApiError(0, path, `paging exceeded ${MAX_PAGES} pages`);
  }
}

function dataPage<T>(p: DataPage<T>): { items: T[]; totalPages?: number } {
  return { items: p.data ?? [], totalPages: p.total_pages };
}
