import { API_BASE_URL, request, requestFile } from "@alphatrade/shared/api";
import { getAccessToken } from "@alphatrade/shared/auth";
import type { components } from "@alphatrade/shared";

export type ManagedUser = {
  id: number | null;
  auth_user_id: string;
  email: string | null;
  name: string | null;
  business_name: string | null;
  role: string | null;
  status: string | null;
  status_reason?: string | null;
  status_changed_at?: string | null;
  email_verified: boolean;
  mfa_enabled: boolean;
  session_count: number;
  last_active_at?: string | null;
};
export type Audit = {
  source: string;
  event_type: string;
  outcome?: string | null;
  actor_id?: number | null;
  target_id?: string | null;
  reason?: string | null;
  created_at?: string | null;
};
export type OrderStatus =
  "submitted" | "approved" | "rejected" | "processing" | "dispatched" | "delivered" | "cancelled";
export type OrderImpact = {
  next_status: string;
  inventory: string;
  buyer_notification: boolean;
  email_outbox: boolean;
  sms_outbox: boolean;
  invoice: "revoke" | "issue_new_version";
};
export type SuperAdminOrder = {
  id: number;
  order_number: string;
  business: string | null;
  contact: string | null;
  status: OrderStatus;
  total: string;
  currency: string;
  item_count: number;
  created_at: string;
  impact: OrderImpact | null;
};
/** @deprecated Use SuperAdminOrder. Kept as a compatibility alias for consumers of the API module. */
export type EligibleOrder = SuperAdminOrder;
export type ImageEnhancementSummary = {
  queued: number;
  processing: number;
  failed: number;
  lastError: string | null;
};
export type ImageEnhancementUsageDay = {
  date: string;
  requested: number;
  providerAttempts: number;
  completed: number;
  failed: number;
};
export type ImageEnhancementUsage = {
  dateFrom: string;
  dateTo: string;
  requested: number;
  providerAttempts: number;
  completed: number;
  failed: number;
  queued: number;
  processing: number;
  statusBreakdown: Record<string, number>;
  daily: ImageEnhancementUsageDay[];
};
export type ImageEnhancementVerificationStatus = "pending" | "verified" | "unverified" | "mismatch";
export type ImageEnhancementAuditItem = {
  sourceType: "product" | "media";
  imageId: number;
  jobId: number | null;
  label: string;
  originalUrl: string;
  outputUrl: string | null;
  candidateUrl: string | null;
  approvedUrl: string | null;
  requestedModel: string | null;
  executedModel: string | null;
  providerModel: string | null;
  provider: string | null;
  modelVerificationStatus: ImageEnhancementVerificationStatus;
  modelVerificationMethods: string[];
  status: string;
  attempts: number;
  lastError: string | null;
  createdAt: string | null;
  processedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: number | null;
};
export type ImageEnhancementAuditPage = {
  items: ImageEnhancementAuditItem[];
  page: number;
  limit: number;
  totalCount: number;
  nextPage: number | null;
};
export type ImageEnhancementAuditFilters = {
  page?: number;
  limit?: number;
  search?: string;
  model?: string;
  status?: string;
  source?: "product" | "media";
  image_id?: number;
};
export type CommunicationUsage = {
  dateFrom: string;
  dateTo: string;
  emailSent: number;
  smsSent: number;
  totalSent: number;
};
export type MailTransaction = {
  id: number;
  providerEmailId: string;
  eventType: string;
  status: string;
  sender: string | null;
  recipient: string | null;
  recipientCount: number;
  subject: string | null;
  template: string | null;
  deliveryKey: string | null;
  correlationId: string | null;
  details: Record<string, string> | null;
  occurredAt: string;
  attempt: number;
};
export type MailTransactionPage = {
  items: MailTransaction[];
  page: number;
  limit: number;
  totalCount: number;
  nextPage: number | null;
  eventCounts: Record<string, number>;
};
export type CockpitSummary = components["schemas"]["CockpitSummary"];
export type QueueSummary = components["schemas"]["DeliveryQueue"];
export type PageMeta = { page: number; limit: number; totalCount: number; nextPage: number | null };
export type Confirmation = { reason: string; confirmation: string };
export type UserFilters = { page?: number; search?: string; role?: string; status?: string };
export type AuditFilters = {
  page?: number;
  source?: string;
  event_type?: string;
  actor?: string;
  target?: string;
  date_from?: string;
  date_to?: string;
};
export type DatabaseEntity = {
  key: string;
  fields: string[];
  searchFields: string[];
  filterFields: string[];
  sortFields: string[];
  defaultSort: string;
  actions: string[];
};
export type DatabaseRecord = {
  id: string;
  values: Record<string, unknown>;
  redactedFields: string[];
  truncatedFields: string[];
};
export type DatabaseRecordPage = {
  entity: string;
  items: DatabaseRecord[];
  page: number;
  limit: number;
  totalCount: number;
  nextPage: number | null;
};
export type LogEntry = {
  ts: string;
  service?: string | null;
  level?: string | null;
  message: string;
  labels: Record<string, string>;
};
export type LogFilters = {
  service?: string;
  level?: string;
  q?: string;
  from?: string;
  to?: string;
  cursor?: string;
  limit?: number;
};
export type LogQuery = {
  service: string;
  level?: string | null;
  from?: string | null;
  to?: string | null;
  query?: string | null;
  limit: number;
  results: LogEntry[];
  cursor?: string | null;
};
export type LogTrace = {
  correlation_id: string;
  count: number;
  from?: string | null;
  to?: string | null;
  duration_ms: number;
  events: Array<{ ts: string; service?: string | null; level?: string | null; message: unknown }>;
};
export type RecoveryCheck = {
  name: string;
  status: "healthy" | "degraded" | "critical" | "unknown";
  completedAt: string | null;
  ageSeconds: number | null;
  warningAfterSeconds: number;
  criticalAfterSeconds: number;
};
export type RecoverySummary = {
  status: "healthy" | "degraded" | "critical" | "unknown";
  checkedAt: string;
  recoveryQuarantine: boolean;
  checks: RecoveryCheck[];
  rpo: Record<string, number>;
  rto: Record<string, string>;
};
export type RecoveryPoint = {
  schemaVersion: number;
  recoveryPointId: string;
  status: "verified" | "incomplete";
  createdAt: string;
  database: Record<string, unknown>;
  media: Record<string, unknown>;
  verification: Record<string, unknown>;
  applicationReleaseSha: string;
  checksums: Record<string, string>;
};
export type RecoveryJob = {
  jobId: string;
  operation?: string;
  state: string;
  recoveryPointId?: string | null;
  requestedAt?: string | null;
  startedAt?: string | null;
  updatedAt?: string | null;
  finishedAt?: string | null;
  metadataOnly?: boolean;
  message?: string | null;
  failure?: string | null;
  productionModified?: boolean | null;
};
export type RecoveryOperation =
  | "sync_media"
  | "reconcile_media"
  | "verify_backups"
  | "archive_postgres"
  | "sync_postgres_warm_copy"
  | "restore_drill";
export type FeedbackStatus = components["schemas"]["FeedbackDetail"]["status"];
export type FeedbackSource = components["schemas"]["FeedbackDetail"]["sourcePortal"];
export type FeedbackCategory = components["schemas"]["FeedbackDetail"]["category"];
export type FeedbackListItem = components["schemas"]["FeedbackListItem"];
export type FeedbackPage = { items: FeedbackListItem[] } & PageMeta;
export type FeedbackAttachment = {
  id: number;
  kind: "screenshot" | "diagnostics";
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  width?: number | null;
  height?: number | null;
  createdAt: string;
};
type GeneratedFeedbackDetail = components["schemas"]["FeedbackDetail"];
export type FeedbackDetail = Omit<
  GeneratedFeedbackDetail,
  "artifactStatus" | "diagnosticEventCount" | "diagnosticErrorCount" | "attachments"
> & {
  artifactStatus?: "complete" | "diagnostics_only" | "legacy_missing" | "expired";
  diagnosticEventCount?: number;
  diagnosticErrorCount?: number;
  attachments?: FeedbackAttachment[];
};
export type FeedbackFilters = {
  page?: number;
  status?: FeedbackStatus;
  source_portal?: FeedbackSource;
  category?: FeedbackCategory;
  search?: string;
  date_from?: string;
  date_to?: string;
};

function queryString(values: Record<string, string | number | undefined>) {
  const params = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => {
    if (value !== undefined && value !== "") params.set(key, String(value));
  });
  return params.toString();
}

export const users = (filters: UserFilters = {}, options?: RequestInit) =>
  request<components["schemas"]["SuperAdminUserList"]>(
    `/super-admin/users?${queryString({ ...filters, page: filters.page ?? 1, limit: 10 })}`,
    options,
  ).then((response) => ({
    ...response,
    items: (response.items ?? []).map((user): ManagedUser => ({
      id: user.id ?? null,
      auth_user_id: user.auth_user_id,
      email: user.email ?? null,
      name: user.name ?? null,
      business_name: user.business_name ?? null,
      role: user.role ?? null,
      status: user.status ?? null,
      status_reason: user.status_reason ?? null,
      status_changed_at: user.status_changed_at ?? null,
      email_verified: user.email_verified,
      mfa_enabled: user.mfa_enabled,
      session_count: user.session_count,
      last_active_at: user.last_active_at ?? null,
    })),
  }));
export const audit = (filters: AuditFilters = {}, options?: RequestInit) =>
  request<{ items: Audit[] } & PageMeta>(
    `/super-admin/audit-logs?${queryString({ ...filters, page: filters.page ?? 1, limit: 10 })}`,
    options,
  );
export const orders = (
  filters: { page?: number; search?: string; decision?: string } = {},
  options?: RequestInit,
) =>
  request<{ items: SuperAdminOrder[] } & PageMeta>(
    `/super-admin/orders?${queryString({ ...filters, page: filters.page ?? 1, limit: 10 })}`,
    options,
  );
export const health = (options?: RequestInit) =>
  request<{
    status: string;
    checks: Record<string, string>;
    outboxPending: number;
    settings: Record<string, unknown>;
    imageEnhancement: ImageEnhancementSummary;
  }>("/super-admin/system/health", options);
export const imageEnhancementUsage = (
  filters: { date_from?: string; date_to?: string } = {},
  options?: RequestInit,
) =>
  request<components["schemas"]["ImageEnhancementUsageOut"]>(
    `/super-admin/image-enhancements/usage?${queryString(filters)}`,
    options,
  );
export const imageEnhancementAudit = (
  filters: ImageEnhancementAuditFilters = {},
  options?: RequestInit,
) =>
  request<ImageEnhancementAuditPage>(
    `/super-admin/image-enhancements/audit?${queryString({ ...filters, page: filters.page ?? 1, limit: filters.limit ?? 25 })}`,
    options,
  );
export const communicationUsage = (
  filters: { date_from?: string; date_to?: string; month?: string } = {},
  options?: RequestInit,
) =>
  request<components["schemas"]["CommunicationUsageOut"]>(
    `/super-admin/communications/usage?${queryString(filters)}`,
    options,
  );
export const mailTransactions = (
  filters: {
    page?: number;
    limit?: number;
    event_type?: string;
    search?: string;
    date_from?: string;
    date_to?: string;
  } = {},
  options?: RequestInit,
) =>
  request<MailTransactionPage>(
    `/super-admin/communications/transactions?${queryString({ ...filters, page: filters.page ?? 1, limit: filters.limit ?? 25 })}`,
    options,
  );
export const cockpitSummary = (
  filters: { date_from?: string; date_to?: string; month?: string } = {},
  options?: RequestInit,
) => request<CockpitSummary>(`/super-admin/cockpit/summary?${queryString(filters)}`, options);
export const settings = (options?: RequestInit) =>
  request<{ values: Record<string, unknown> }>("/super-admin/settings", options);
export const databaseEntities = (options?: RequestInit) =>
  request<{ entities: DatabaseEntity[] }>("/super-admin/database/entities", options);
export const databaseRecords = (
  entity: string,
  filters: {
    page?: number;
    search?: string;
    filter_field?: string;
    filter_value?: string;
    sort?: string;
    direction?: string;
  } = {},
  options?: RequestInit,
) =>
  request<DatabaseRecordPage>(
    `/super-admin/database/entities/${encodeURIComponent(entity)}/records?${queryString({ ...filters, page: filters.page ?? 1, limit: 25 })}`,
    options,
  );
export const logSources = (options?: RequestInit) =>
  request<{ sources: string[] }>("/super-admin/logs/sources", options);
export const logs = (filters: LogFilters = {}, options?: RequestInit) =>
  request<LogQuery>(
    `/super-admin/logs?${queryString({ ...filters, limit: filters.limit ?? 200 })}`,
    options,
  );
export const logTrace = (correlationId: string, options?: RequestInit) =>
  request<LogTrace>(`/system/logs/${encodeURIComponent(correlationId)}`, options);
export const recoverySummary = (options?: RequestInit) =>
  request<RecoverySummary>("/super-admin/backups/summary", options);
export const recoveryPoints = (options?: RequestInit) =>
  request<{ items: RecoveryPoint[]; totalCount: number }>("/super-admin/recovery-points", options);
export const recoveryJobs = (options?: RequestInit) =>
  request<{ items: RecoveryJob[]; totalCount: number }>("/super-admin/backups/jobs", options);
export const recoveryJob = (jobId: string, options?: RequestInit) =>
  request<RecoveryJob>(`/super-admin/backups/jobs/${encodeURIComponent(jobId)}`, options);

const confirmedBody = (confirmation: Confirmation, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ ...extra, ...confirmation });
export const statusChange = (id: number, status: string, confirmation: Confirmation) =>
  request(`/super-admin/users/${id}/status`, {
    method: "PATCH",
    body: confirmedBody(confirmation, { status }),
  });
export const roleChange = (id: number, role: string, confirmation: Confirmation) =>
  request(`/super-admin/users/${id}/role`, {
    method: "PATCH",
    body: confirmedBody(confirmation, { role }),
  });
export const bulkStatusChange = (userIds: number[], status: string, confirmation: Confirmation) =>
  request("/super-admin/users/bulk-status", {
    method: "POST",
    body: confirmedBody(confirmation, { user_ids: userIds, status }),
  });
export const mfaReset = (id: number, confirmation: Confirmation) =>
  request(`/super-admin/users/${id}/mfa-reset`, {
    method: "POST",
    body: confirmedBody(confirmation),
  });
export const passwordReset = (id: number, confirmation: Confirmation) =>
  request(`/super-admin/users/${id}/password-reset`, {
    method: "POST",
    body: confirmedBody(confirmation),
  });
export const sessionsRevoke = (id: number, confirmation: Confirmation) =>
  request(`/super-admin/users/${id}/sessions/revoke`, {
    method: "POST",
    body: confirmedBody(confirmation),
  });
export const overrideOrder = (id: number, decision: string, confirmation: Confirmation) =>
  request(`/super-admin/orders/${id}/override-decision`, {
    method: "POST",
    body: confirmedBody(confirmation, { decision }),
  });
export const saveSettings = (values: Record<string, unknown>, confirmation: Confirmation) =>
  request("/super-admin/settings", {
    method: "PATCH",
    body: confirmedBody(confirmation, { values }),
  });
export const outboxRetry = (confirmation: Confirmation) =>
  request("/super-admin/maintenance/outbox/retry", {
    method: "POST",
    body: confirmedBody(confirmation),
  });
export const reprocessImageEnhancements = (
  productIds: number[],
  confirmation: Confirmation,
  force = true,
) =>
  request<{ ok: boolean; queued: number; products: number }>(
    "/super-admin/image-enhancements/reprocess",
    { method: "POST", body: confirmedBody(confirmation, { product_ids: productIds, force }) },
  );
export const startRecoveryOperation = (operation: RecoveryOperation, confirmation: Confirmation) =>
  request<RecoveryJob>(`/super-admin/backups/operations/${operation}`, {
    method: "POST",
    body: confirmedBody(confirmation),
  });
export const stageRecoveryPoint = (recoveryPointId: string, confirmation: Confirmation) =>
  request<RecoveryJob>(`/super-admin/restores/${encodeURIComponent(recoveryPointId)}/stage`, {
    method: "POST",
    body: confirmedBody(confirmation),
  });
export const validateRecoveryJob = (jobId: string, confirmation: Confirmation) =>
  request<RecoveryJob>(`/super-admin/restores/${encodeURIComponent(jobId)}/validate`, {
    method: "POST",
    body: confirmedBody(confirmation),
  });
export const feedback = (filters: FeedbackFilters = {}, options?: RequestInit) =>
  request<{ items: FeedbackListItem[] } & PageMeta>(
    `/super-admin/feedback?${queryString({ ...filters, page: filters.page ?? 1, limit: 25 })}`,
    options,
  );
export const feedbackDetail = (id: number, options?: RequestInit) =>
  request<FeedbackDetail>(`/super-admin/feedback/${id}`, options);
export const updateFeedback = (
  id: number,
  body: { status?: FeedbackStatus; internalNotes?: string | null },
) =>
  request<FeedbackDetail>(`/super-admin/feedback/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
export const feedbackAttachment = (
  feedbackId: number,
  attachmentId: number,
  options?: RequestInit,
) => requestFile(`/super-admin/feedback/${feedbackId}/attachments/${attachmentId}`, options);

export async function exportAudit(
  filters: Omit<AuditFilters, "page">,
  format: "csv" | "json" = "csv",
): Promise<void> {
  const token = await getAccessToken();
  const response = await fetch(
    `${API_BASE_URL}/super-admin/audit-logs/export?${queryString({ ...filters, format })}`,
    { headers: token ? { Authorization: `Bearer ${token}` } : {}, credentials: "include" },
  );
  if (!response.ok) throw new Error("AUDIT_EXPORT_FAILED");
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `super-admin-audit.${format}`;
  anchor.click();
  URL.revokeObjectURL(url);
}

export async function exportLogs(filters: LogFilters, format: "csv" | "json"): Promise<void> {
  const token = await getAccessToken();
  const { cursor: _cursor, limit: _limit, ...exportFilters } = filters;
  const response = await fetch(
    `${API_BASE_URL}/super-admin/logs/export?${queryString({ ...exportFilters, format })}`,
    { headers: token ? { Authorization: `Bearer ${token}` } : {}, credentials: "include" },
  );
  if (!response.ok) throw new Error("LOG_EXPORT_FAILED");
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `super-admin-logs.${format}`;
  anchor.click();
  URL.revokeObjectURL(url);
}
