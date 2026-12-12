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
  access_version?: number | null;
  active_session_count?: number | null;
  verification_method?: "email_otp" | "buyer_login" | null;
  sessions_as_of?: string | null;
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
export type ImageEnhancementUsageDay = components["schemas"]["ImageEnhancementUsageDay"];
export type ImageEnhancementUsage = components["schemas"]["ImageEnhancementUsageOut"];
type ImageEnhancementAuditItemWire = components["schemas"]["ImageEnhancementAuditItemOut"];
type ImageEnhancementAuditPageWire = components["schemas"]["ImageEnhancementAuditListOut"];
type ImageEnhancementAuditNullableKey =
  | "jobId"
  | "outputUrl"
  | "candidateUrl"
  | "approvedUrl"
  | "requestedModel"
  | "executedModel"
  | "providerModel"
  | "provider"
  | "lastError"
  | "attemptDiagnostics"
  | "createdAt"
  | "processedAt"
  | "reviewedAt"
  | "reviewedBy";
export type ImageEnhancementVerificationStatus =
  ImageEnhancementAuditItemWire["modelVerificationStatus"];
export type ImageEnhancementAuditItem = Omit<
  ImageEnhancementAuditItemWire,
  ImageEnhancementAuditNullableKey | "modelVerificationMethods"
> & {
  jobId: number | null;
  outputUrl: string | null;
  candidateUrl: string | null;
  approvedUrl: string | null;
  requestedModel: string | null;
  executedModel: string | null;
  providerModel: string | null;
  provider: string | null;
  modelVerificationMethods: string[];
  lastError: string | null;
  attemptDiagnostics: NonNullable<ImageEnhancementAuditItemWire["attemptDiagnostics"]>;
  createdAt: string | null;
  processedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: number | null;
};
export type ImageEnhancementAuditPage = Omit<
  ImageEnhancementAuditPageWire,
  "items" | "nextPage"
> & {
  items: ImageEnhancementAuditItem[];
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
export type CommunicationUsage = components["schemas"]["CommunicationUsageOut"];
type MailTransactionWire = components["schemas"]["MailTransactionEventOut"];
type MailTransactionPageWire = components["schemas"]["MailTransactionListOut"];
type MailTransactionNullableKey =
  "sender" | "recipient" | "subject" | "template" | "deliveryKey" | "correlationId" | "details";
export type MailTransaction = Omit<MailTransactionWire, MailTransactionNullableKey> & {
  sender: string | null;
  recipient: string | null;
  subject: string | null;
  template: string | null;
  deliveryKey: string | null;
  correlationId: string | null;
  details: Record<string, unknown> | null;
};
export type MailTransactionPage = Omit<MailTransactionPageWire, "items"> & {
  items: MailTransaction[];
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
export type DatabaseEntity = components["schemas"]["DatabaseEntityOut"];
type DatabaseRecordWire = components["schemas"]["DatabaseRecordOut"];
type DatabaseRecordPageWire = components["schemas"]["DatabaseRecordListOut"];
export type DatabaseRecord = Omit<DatabaseRecordWire, "redactedFields" | "truncatedFields"> & {
  redactedFields: string[];
  truncatedFields: string[];
};
export type DatabaseRecordPage = Omit<DatabaseRecordPageWire, "items"> & {
  items: DatabaseRecord[];
};
type LogEntryWire = components["schemas"]["LogEntryOut"];
type LogQueryWire = components["schemas"]["LogQueryOut"];
export type LogEntry = Omit<LogEntryWire, "labels"> & {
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
export type LogQuery = Omit<LogQueryWire, "results"> & {
  results: LogEntry[];
};
export type LogTrace = {
  correlation_id: string;
  count: number;
  from?: string | null;
  to?: string | null;
  duration_ms: number;
  events: Array<{ ts: string; service?: string | null; level?: string | null; message: unknown }>;
};
type RecoveryCheckWire = components["schemas"]["RecoveryCheckOut"];
type RecoverySummaryWire = components["schemas"]["RecoverySummaryOut"];
export type RecoveryCheck = Omit<RecoveryCheckWire, "completedAt" | "ageSeconds"> & {
  completedAt: string | null;
  ageSeconds: number | null;
};
export type RecoverySummary = Omit<RecoverySummaryWire, "checks"> & {
  checks: RecoveryCheck[];
};
export type RecoveryPoint = components["schemas"]["RecoveryPointOut"];
export type RecoveryJob = components["schemas"]["RecoveryJobOut"];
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
export type FeedbackPage = components["schemas"]["FeedbackListOut"];
export type FeedbackAttachment = components["schemas"]["FeedbackAttachmentOut"];
export type FeedbackDetail = components["schemas"]["FeedbackDetail"];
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

function mapImageEnhancementAudit(
  response: ImageEnhancementAuditPageWire,
): ImageEnhancementAuditPage {
  return {
    ...response,
    items: response.items.map((item) => ({
      ...item,
      jobId: item.jobId ?? null,
      outputUrl: item.outputUrl ?? null,
      candidateUrl: item.candidateUrl ?? null,
      approvedUrl: item.approvedUrl ?? null,
      requestedModel: item.requestedModel ?? null,
      executedModel: item.executedModel ?? null,
      providerModel: item.providerModel ?? null,
      provider: item.provider ?? null,
      modelVerificationMethods: item.modelVerificationMethods ?? [],
      lastError: item.lastError ?? null,
      attemptDiagnostics: item.attemptDiagnostics ?? [],
      createdAt: item.createdAt ?? null,
      processedAt: item.processedAt ?? null,
      reviewedAt: item.reviewedAt ?? null,
      reviewedBy: item.reviewedBy ?? null,
    })),
    nextPage: response.nextPage ?? null,
  };
}

function mapMailTransactions(response: MailTransactionPageWire): MailTransactionPage {
  return {
    ...response,
    items: response.items.map((item) => ({
      ...item,
      sender: item.sender ?? null,
      recipient: item.recipient ?? null,
      subject: item.subject ?? null,
      template: item.template ?? null,
      deliveryKey: item.deliveryKey ?? null,
      correlationId: item.correlationId ?? null,
      details: item.details ?? null,
    })),
  };
}

function mapDatabaseRecords(response: DatabaseRecordPageWire): DatabaseRecordPage {
  return {
    ...response,
    items: response.items.map((item) => ({
      ...item,
      redactedFields: item.redactedFields ?? [],
      truncatedFields: item.truncatedFields ?? [],
    })),
  };
}

function mapLogs(response: LogQueryWire): LogQuery {
  return {
    ...response,
    results: response.results.map((entry) => ({ ...entry, labels: entry.labels ?? {} })),
  };
}

function mapRecoverySummary(response: RecoverySummaryWire): RecoverySummary {
  return {
    ...response,
    checks: response.checks.map((check) => ({
      ...check,
      completedAt: check.completedAt ?? null,
      ageSeconds: check.ageSeconds ?? null,
    })),
  };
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
      access_version: user.access_version ?? null,
      active_session_count: user.active_session_count ?? null,
      verification_method: user.verification_method ?? null,
      sessions_as_of: user.sessions_as_of ?? null,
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
  request<ImageEnhancementAuditPageWire>(
    `/super-admin/image-enhancements/audit?${queryString({ ...filters, page: filters.page ?? 1, limit: filters.limit ?? 25 })}`,
    options,
  ).then(mapImageEnhancementAudit);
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
  request<MailTransactionPageWire>(
    `/super-admin/communications/transactions?${queryString({ ...filters, page: filters.page ?? 1, limit: filters.limit ?? 25 })}`,
    options,
  ).then(mapMailTransactions);
export const cockpitSummary = (
  filters: { date_from?: string; date_to?: string; month?: string } = {},
  options?: RequestInit,
) => request<CockpitSummary>(`/super-admin/cockpit/summary?${queryString(filters)}`, options);
export const settings = (options?: RequestInit) =>
  request<{ values: Record<string, unknown> }>("/super-admin/settings", options);
export const databaseEntities = (options?: RequestInit) =>
  request<components["schemas"]["DatabaseEntityListOut"]>(
    "/super-admin/database/entities",
    options,
  );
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
  request<DatabaseRecordPageWire>(
    `/super-admin/database/entities/${encodeURIComponent(entity)}/records?${queryString({ ...filters, page: filters.page ?? 1, limit: 25 })}`,
    options,
  ).then(mapDatabaseRecords);
export const logSources = (options?: RequestInit) =>
  request<components["schemas"]["LogSourceOut"]>("/super-admin/logs/sources", options);
export const logs = (filters: LogFilters = {}, options?: RequestInit) =>
  request<LogQueryWire>(
    `/super-admin/logs?${queryString({ ...filters, limit: filters.limit ?? 200 })}`,
    options,
  ).then(mapLogs);
export const logTrace = (correlationId: string, options?: RequestInit) =>
  request<LogTrace>(`/system/logs/${encodeURIComponent(correlationId)}`, options);
export const recoverySummary = (options?: RequestInit) =>
  request<RecoverySummaryWire>("/super-admin/backups/summary", options).then(mapRecoverySummary);
export const recoveryPoints = (options?: RequestInit) =>
  request<components["schemas"]["RecoveryPointListOut"]>("/super-admin/recovery-points", options);
export const recoveryJobs = (options?: RequestInit) =>
  request<components["schemas"]["RecoveryJobListOut"]>("/super-admin/backups/jobs", options);
export const recoveryJob = (jobId: string, options?: RequestInit) =>
  request<components["schemas"]["RecoveryJobOut"]>(
    `/super-admin/backups/jobs/${encodeURIComponent(jobId)}`,
    options,
  );

const confirmedBody = (confirmation: Confirmation, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ ...extra, ...confirmation });
export const statusChange = (
  id: number,
  status: string,
  confirmation: Confirmation,
  expectedVersion?: number,
) =>
  request(`/super-admin/users/${id}/status`, {
    method: "PATCH",
    body: confirmedBody(confirmation, {
      status,
      ...(expectedVersion === undefined ? {} : { expected_version: expectedVersion }),
    }),
  });
export const roleChange = (
  id: number,
  role: string,
  confirmation: Confirmation,
  expectedVersion?: number,
) =>
  request(`/super-admin/users/${id}/role`, {
    method: "PATCH",
    body: confirmedBody(confirmation, {
      role,
      ...(expectedVersion === undefined ? {} : { expected_version: expectedVersion }),
    }),
  });
export const bulkStatusChange = (
  userIds: number[],
  status: string,
  confirmation: Confirmation,
  expectedVersions?: Record<string, number>,
) =>
  request("/super-admin/users/bulk-status", {
    method: "POST",
    body: confirmedBody(confirmation, {
      user_ids: userIds,
      status,
      ...(expectedVersions === undefined ? {} : { expected_versions: expectedVersions }),
    }),
  });
export const mfaReset = (id: number, confirmation: Confirmation) =>
  request(`/super-admin/users/${id}/mfa-reset`, {
    method: "POST",
    noAutomaticRetry: true,
    body: confirmedBody(confirmation),
  });
export const passwordReset = (id: number, confirmation: Confirmation) =>
  request(`/super-admin/users/${id}/password-reset`, {
    method: "POST",
    noAutomaticRetry: true,
    body: confirmedBody(confirmation),
  });
export const sessionsRevoke = (id: number, confirmation: Confirmation & { operation_id: string }) =>
  request<{ ok: boolean } & import("@alphatrade/shared/api").SessionResult>(
    `/super-admin/users/${id}/sessions/revoke`,
    {
      method: "POST",
      noAutomaticRetry: true,
      body: confirmedBody(confirmation),
    },
  );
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
  request<components["schemas"]["FeedbackListOut"]>(
    `/super-admin/feedback?${queryString({ ...filters, page: filters.page ?? 1, limit: 25 })}`,
    options,
  );
export const feedbackDetail = (id: number, options?: RequestInit) =>
  request<components["schemas"]["FeedbackDetail"]>(`/super-admin/feedback/${id}`, options);
export const updateFeedback = (id: number, body: components["schemas"]["FeedbackUpdateIn"]) =>
  request<components["schemas"]["FeedbackDetail"]>(`/super-admin/feedback/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
export const deleteFeedback = (id: number) =>
  request<void>(`/super-admin/feedback/${id}`, {
    method: "DELETE",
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
  const blob = await response.blob();
  let url: string | undefined;
  try {
    const createdUrl = URL.createObjectURL(blob);
    url = createdUrl;
    const anchor = document.createElement("a");
    anchor.href = createdUrl;
    anchor.download = `super-admin-audit.${format}`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(createdUrl), 1000);
  } catch {
    if (url) URL.revokeObjectURL(url);
    throw new Error("AUDIT_EXPORT_START_FAILED");
  }
}

function readBlobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("LOG_EXPORT_INVALID_RESPONSE"));
    };
    reader.onerror = () => reject(reader.error ?? new Error("LOG_EXPORT_INVALID_RESPONSE"));
    reader.readAsText(blob);
  });
}

export async function exportLogs(filters: LogFilters): Promise<boolean> {
  const { cursor: _cursor, limit: _limit, level: _level, ...exportFilters } = filters;
  const { blob, filename } = await requestFile(
    `/super-admin/logs/export?${queryString(exportFilters)}`,
    undefined,
  );
  if (blob.size === 0) throw new Error("LOG_EXPORT_INVALID_RESPONSE");

  let payload: unknown;
  try {
    payload = JSON.parse(await readBlobText(blob));
  } catch {
    throw new Error("LOG_EXPORT_INVALID_RESPONSE");
  }
  if (
    !payload ||
    typeof payload !== "object" ||
    !Array.isArray((payload as { rows?: unknown }).rows)
  ) {
    throw new Error("LOG_EXPORT_INVALID_RESPONSE");
  }
  if ((payload as { rows: unknown[] }).rows.length === 0) return false;

  let url: string | undefined;
  try {
    const createdUrl = URL.createObjectURL(blob);
    url = createdUrl;
    const anchor = document.createElement("a");
    anchor.href = createdUrl;
    anchor.download = filename || "super-admin-logs.json";
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(createdUrl), 1000);
  } catch {
    if (url) URL.revokeObjectURL(url);
    throw new Error("LOG_EXPORT_START_FAILED");
  }
  return true;
}

export type WhatsAppSettings = components["schemas"]["WhatsAppSettingsStatus"];
export type WhatsAppChange = components["schemas"]["WhatsAppSettingsChange"];
const whatsappRoute = "/super-admin/whatsapp";
export const whatsappSettings = (signal: AbortSignal) =>
  request<WhatsAppSettings>(whatsappRoute, { signal, cache: "no-store" });
export const testWhatsAppConnection = (signal: AbortSignal) =>
  request<WhatsAppSettings>(whatsappRoute + "/check", {
    method: "POST",
    signal,
    noAutomaticRetry: true,
  });
export const changeWhatsAppSettings = (change: WhatsAppChange) =>
  request<WhatsAppSettings>(whatsappRoute, {
    method: "PATCH",
    body: JSON.stringify(change),
    noAutomaticRetry: true,
  });

export type PageMonitor = components["schemas"]["PageMonitorOut"];
export const facebookMonitors = (signal: AbortSignal) =>
  request<PageMonitor[]>("/super-admin/facebook/pages", { signal, cache: "no-store" });
export const verifyFacebookPage = (pageId: string, signal: AbortSignal) =>
  request<components["schemas"]["FacebookConnectionHealth"]>(
    `/admin/facebook/pages/${encodeURIComponent(pageId)}/check`,
    { method: "POST", signal, noAutomaticRetry: true, cache: "no-store" },
  );
