// The barrel. Explicit named exports only. The transport (IronscalesHttp) is deliberately absent:
// exporting it would let any holder mint a token with arbitrary scopes.
export { IronscalesReadClient, READ_SCOPES } from './readClient.js';
export type { IronscalesReadConfig, ReadScope } from './readClient.js';
export { collectPages } from './paging.js';
export type { CollectOptions, Page } from './paging.js';
export type {
  CampaignQuery, CompanyReads, EmailQuery, EmailReads, IncidentQuery, IncidentReads, LicensingReads, MailboxQuery,
  MailboxReads, MitigationReads, PageQuery, Period, ReportPeriod, ReportQuery, SatReads, SizedPageQuery, TimeWindow,
  VendorReads,
} from './sections.js';
export { IronscalesApiError } from './errors.js';
export type {
  AccountTakeover, AllowList, AllowListEntry, AutoSyncStatus, Company, CompanyFeatures, CompanyStats,
  Email911, Recipients, ReportRecipient, SatIgnoreIp, SatLanguage, SatSetup,
  AccountTakeoverDetails, AutoSyncGroup, CampaignParticipant, CampaignSummary, ComplianceRow, CountPair, CtaPage,
  DomainStat, EmailStats, EscalatedEmail, ImpersonationIncident, Incident, IncidentDetails, LandingPage,
  LicensedDomains, Mailbox, MailboxPerformance, MitigationIncident, MitigationRecord, MitigationStats,
  MitigationStatsV2, OpenIncidentIds, ParticipantMatch, Participants, Plan, RemediationStatuses, SatCampaign,
  SatCampaignDetail, SatCampaignRef, SatCampaignStats, SatTemplate, SatTraining, SyncedMailbox, TargetCount,
  TemplateCategory, TrainingPreview, TrainingProvider, VendorsPage,
} from './model.js';
export { AREAS, gatherSnapshot } from './snapshot.js';
export type { AreaName, CompanySnapshot, GatherOptions, Snapshot, SnapshotFailure, SnapshotReader } from './snapshot.js';
export { diffSnapshots, drift } from './compare.js';
export type { DriftOptions, Finding, FindingKind } from './compare.js';
