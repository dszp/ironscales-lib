/**
 * Loose wire types for what v1 reads. Each types the fields the library relies on and keeps the
 * rest (`[key: string]: unknown`), because the published Swagger is not a reliable description
 * of what the API returns (it is wrong about scopes, and companies return different flag sets).
 */

export interface Company {
  id: number;
  name: string;
  domain?: string;
  partner_id?: number;
  [key: string]: unknown;
}

export interface CompanyStats {
  protected_mailboxes?: number;
  active_mailboxes?: number;
  license?: { planType?: string; mailboxLimit?: number; [key: string]: unknown };
  [key: string]: unknown;
}

/** Feature flags. Which flags appear varies by company, so every one is optional. */
export interface CompanyFeatures {
  silentMode?: boolean;
  silentModeMsg?: boolean;
  ato?: boolean;
  serviceManagement?: boolean;
  api?: boolean;
  themisCoPilot?: boolean;
  attachmentsScan?: boolean;
  linksScan?: boolean;
  SATBundlePlus?: boolean;
  HRM?: boolean;
  autopilotEnabled?: boolean;
  phishingSimulationAllowed?: boolean;
  adaptiveSpamAllowed?: boolean;
  [key: string]: unknown;
}

export interface AccountTakeover {
  sensitivity: number;
  [key: string]: unknown;
}

export interface AllowListEntry {
  id: number;
  value: string;
  /** Entry kind as the API numbers it (sender, domain, IP, link domain...). */
  type: number;
  scope?: number;
  [key: string]: unknown;
}

/** The allow list with every page merged into `entries`. */
export interface AllowList {
  internal_active?: boolean;
  external_active?: boolean;
  entries: AllowListEntry[];
}

/** Incident and challenged-email alert recipients: a list of email addresses. */
export interface Recipients {
  recipients: string[];
  [key: string]: unknown;
}

export interface SatLanguage {
  id: number;
  short_name: string;
  enabled: boolean;
  default?: boolean;
  [key: string]: unknown;
}

export interface SatSetup {
  languages?: SatLanguage[];
  timezone?: string;
  workdays?: number;
  allowed_senders_for_training_campaigns?: string[];
  manager_notification_state?: number;
  [key: string]: unknown;
}

export interface SatIgnoreIp {
  id: number;
  name?: string | null;
  /** Comma-separated IPs, CIDR blocks or ranges. */
  raw_values?: string | null;
  [key: string]: unknown;
}

export interface ReportRecipient {
  id: number;
  email: string;
  type?: 'user' | 'profile' | string;
  [key: string]: unknown;
}

export interface Email911 {
  email: string | null;
  is_enabled: boolean;
  [key: string]: unknown;
}

export interface AutoSyncStatus {
  in_progress?: boolean;
  last_synced_at?: string;
  [key: string]: unknown;
}

// ---- Section reads (licensing, mailboxes, incidents, mitigation, emails, SAT content, vendors) ----
// Field lists come from live responses (2026-12-09 probe). Every type keeps unknown fields.

type Loose = { [key: string]: unknown };

export interface Plan extends Loose {
  id: number; planType?: string; planExpiration?: string; mailboxLimit?: number;
  trialExpiration?: string | null; trialPlanType?: string | null; premiumContentType?: string | null;
  is_partner?: boolean; testMode?: boolean;
}
export interface LicensedDomains extends Loose { company_id: number; licensed_domains: string[] }
export interface DomainStat extends Loose { domain: string; active_mailboxes: number; total_mailboxes: number }

export interface AutoSyncGroup extends Loose { id: string; display_name: string }
export interface SyncedMailbox extends Loose { email: string; first_name?: string; last_name?: string; change_date?: string }

export interface Mailbox extends Loose {
  id: number; email: string; firstName?: string; lastName?: string; title?: string | null; department?: string | null;
  tags?: unknown[]; language?: string; enabled?: boolean; protected?: boolean; unprotectedReason?: string | null;
  riskLevel?: string; awarenessLevel?: string;
}
export interface ComplianceRow extends Loose {
  id: number; email: string; firstName?: string; lastName?: string; department?: string; title?: string;
  simulationCampaignsCompletionsCount?: number; lastSimulationCampaignDate?: string | null;
  trainingCampaignsCompletionsCount?: number; lastTrainingCampaignDate?: string | null;
  riskLevel?: string; awarenessLevel?: string;
}
export type MailboxPerformance = Loose;

export interface Incident extends Loose {
  incidentID: number; emailSubject?: string; classification?: string; created?: string; incidentType?: string;
  senderEmail?: string; senderName?: string; recipientEmail?: string; recipientName?: string;
  affectedMailboxesCount?: number; reportedBy?: string; resolvedBy?: string | null; assignee?: unknown;
}
export interface IncidentDetails extends Loose {
  incident_id: number; company_id?: number; classification?: string; first_reported_by?: string;
  first_reported_date?: string; affected_mailbox_count?: number; sender_email?: string; reports?: unknown[];
}
export interface OpenIncidentIds extends Loose { incident_ids: number[] }
export interface CountPair { incidents_count: number; emails_count: number }
export interface RemediationStatuses extends Loose { phishing?: CountPair; spam?: CountPair; safe?: CountPair; unclassified?: CountPair }
export interface AccountTakeoverDetails extends Loose { incident_details?: Loose }

export interface MitigationStats extends Loose {
  openIncidentCount?: number; resolvedIncidentCount?: number; phishingCount?: number; remediationCount?: number;
  maliciousAttachmentsCount?: number; maliciousLinksCount?: number; impersonationCount?: number; reportedByEmployeesCount?: number;
}
export type MitigationStatsV2 = Loose;
export interface EmailStats extends Loose {
  inspected_count?: number; phishing_count?: number; spam_count?: number; impersonations_count?: number;
  phishing_threat_types?: { name: string; emails_count: number }[];
}
/** Department (`name`) or employee (`mailbox`) with how many emails targeted it. */
export interface TargetCount extends Loose { emails_count: number; name?: string; mailbox?: Loose }
export interface MitigationIncident extends Loose {
  incidentID: number; incidentState?: number; remediatedTime?: string; mailboxId?: number; mailboxEmail?: string;
  senderEmail?: string; subject?: string; threatType?: string; detectionType?: string; reportedBy?: string;
}
export interface ImpersonationIncident extends Loose {
  incidentID: number; mailboxId?: number; mailboxEmail?: string; senderEmail?: string; subject?: string;
  incidentType?: string; resolution?: string; remediations?: number; remediatedTime?: string;
}
export interface MitigationRecord extends Loose {
  incidentID: number; mitigationID: number; incidentState?: string; mailboxId?: number; mailboxEmail?: string;
  subject?: string; senderEmail?: string; senderIP?: string; reportedBy?: string; resolution?: string;
}

export interface EscalatedEmail extends Loose {
  arrival_date?: string; incident_id?: number | null; subject?: string; sender_email?: string; sender_ip?: string;
  recipient_email?: string; recipient_name?: string; classification?: string | null; is_scanback?: boolean;
  reported_by?: string; mailbox_id?: number;
}

export interface SatCampaignRef extends Loose { id: number; name: string }
export interface SatCampaign extends SatCampaignRef {
  flow_type?: number; status?: number; schedule_time?: string; end_time?: string; close_time?: string;
  default_locale_id?: number; timezone?: string; participants_count?: number; statistic?: Loose;
}
export interface SatCampaignDetail extends SatCampaign { company_id?: number }
export interface SatCampaignStats extends Loose { emails?: Loose; participants?: Loose; time_to_first_report_seconds?: number }
export interface CampaignSummary extends Loose {
  campaignID: number; campaignName?: string; campaignStatus?: string; flowType?: string; launchDate?: string;
  endDate?: string; emailsSent?: number; participants?: number;
}
export interface CampaignParticipant extends Loose { name?: string; displayName?: string; department?: string; reported?: string; clicked?: string }
export interface SatTemplate extends Loose { id: number; name: string; type?: number; level?: number; category?: number; is_system?: boolean; last_updated?: string }
export interface TemplateCategory extends Loose { id: number; name: string }
export interface SatTraining extends Loose { id: number; name: string; vendor?: number; type?: string; is_free?: boolean }
export interface TrainingProvider extends Loose { id: number; name: string; total_count?: number; available_count?: number }
export interface TrainingPreview extends Loose { content_url: string; content_type?: string; subtitles?: { locale: string; locale_id: number; url: string }[] }
export interface CtaPage extends Loose { id: number; name: string; page_title?: string; is_system?: boolean; last_updated?: string }
export interface LandingPage extends Loose { id: number; name: string; is_system?: boolean; training_type?: number; last_updated?: string }
/** Candidate participants grouped by category: names, departments, companies, tags, ... */
export interface Participants extends Loose { all_company?: number }
export interface ParticipantMatch extends Loose { name?: string; mail?: string; tag?: string }
export type VendorsPage = Loose;
