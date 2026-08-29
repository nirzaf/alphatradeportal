import { Mail, MessagesSquare, ServerCog } from "lucide-react";
import { useLanguage } from "@alphatrade/shared";
import type { CockpitSummary, QueueSummary } from "@/api/superAdmin";

type Props = { summary: CockpitSummary; onNavigate: (section: string) => void };
type QueueMetrics = QueueSummary & {
  status?: string;
  providerPending?: number;
  retrying?: number;
  expiredClaims?: number;
  claimLost?: number;
  cleanupBacklog?: number;
  workerHeartbeatAt?: string | null;
  completionLatencyMs?: number | null;
  providerLatencyMs?: number | null;
  workerHeartbeatAgeSeconds?: number | null;
};

const statusKeys = {
  healthy: "queueStatusHealthy",
  degraded: "queueStatusDegraded",
  critical: "queueStatusCritical",
  unknown: "queueStatusUnknown",
} as const;

const statusClasses = {
  healthy: "border-success-soft bg-success-soft text-success-text",
  degraded: "border-warning-soft bg-warning-soft text-warning-text",
  critical: "border-error-soft bg-error-soft text-error-text",
  unknown: "border-border bg-surface-muted text-ink-muted",
} as const;

function formatDateTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString();
}

function Queue({ label, item }: { label: string; item: QueueMetrics }) {
  const { t } = useLanguage();
  const status =
    item.status && item.status in statusKeys ? (item.status as keyof typeof statusKeys) : "unknown";
  const heartbeat = formatDateTime(item.workerHeartbeatAt);
  const heartbeatAge =
    item.workerHeartbeatAgeSeconds != null
      ? `${Math.round(item.workerHeartbeatAgeSeconds)}s`
      : null;
  const statusLabel = t(statusKeys[status]);

  return (
    <div className="rounded-lg border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-extrabold">{label}</span>
        <span
          className={`rounded-full border px-2 py-1 text-[10px] font-extrabold uppercase tracking-wide ${statusClasses[status]}`}
        >
          {statusLabel}
        </span>
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-2 text-xs text-ink-muted">
        <div>
          <dt>{t("pending")}</dt>
          <dd className="m-0 font-extrabold text-ink">{item.pending}</dd>
        </div>
        <div>
          <dt>{t("processingBadge")}</dt>
          <dd className="m-0 font-extrabold text-ink">{item.processing}</dd>
        </div>
        <div>
          <dt>{t("completedBadge")}</dt>
          <dd className="m-0 font-extrabold text-ink">{item.completed}</dd>
        </div>
      </dl>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-ink-muted">
        <span>
          {t("failedBadge")}: <strong className="text-ink">{item.failed}</strong>
        </span>
        {(item.providerPending ?? 0) > 0 && (
          <span>
            {t("queueProviderPending")}:{" "}
            <strong className="text-ink">{item.providerPending}</strong>
          </span>
        )}
        {(item.retrying ?? 0) > 0 && (
          <span>
            {t("queueRetrying")}: <strong className="text-ink">{item.retrying}</strong>
          </span>
        )}
        {(item.expiredClaims ?? 0) > 0 && (
          <span>
            {t("queueExpiredClaims")}: <strong className="text-ink">{item.expiredClaims}</strong>
          </span>
        )}
        {(item.claimLost ?? 0) > 0 && (
          <span>
            {t("queueClaimLost")}: <strong className="text-ink">{item.claimLost}</strong>
          </span>
        )}
        {(item.cleanupBacklog ?? 0) > 0 && (
          <span>
            {t("queueCleanupBacklog")}: <strong className="text-ink">{item.cleanupBacklog}</strong>
          </span>
        )}
      </div>
      {(heartbeat ||
        heartbeatAge ||
        item.completionLatencyMs != null ||
        item.providerLatencyMs != null) && (
        <div className="mt-2 space-y-1 text-[10px] text-ink-muted">
          {heartbeat && (
            <p className="m-0">
              {t("queueWorkerHeartbeat")}: {heartbeat}
              {heartbeatAge ? ` (${heartbeatAge} ${t("queueWorkerHeartbeatAge")})` : ""}
            </p>
          )}
          {item.completionLatencyMs != null && (
            <p className="m-0">
              {t("queueCompletionLatency")}: {Math.round(item.completionLatencyMs)} ms
            </p>
          )}
          {item.providerLatencyMs != null && (
            <p className="m-0">
              {t("queueProviderLatency")}: {Math.round(item.providerLatencyMs)} ms
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export default function CockpitOperationsPanel({ summary, onNavigate }: Props) {
  const { t } = useLanguage();
  const communications = summary.operations.communications;
  const queueHealth = summary.operations.queueHealth;
  const overallStatus =
    queueHealth in statusKeys ? (queueHealth as keyof typeof statusKeys) : "unknown";
  const healthLabel =
    queueHealth === "configured"
      ? t("configured")
      : queueHealth === "disabled"
        ? t("disabled")
        : t(statusKeys[overallStatus]);

  return (
    <section
      className="rounded-xl border border-border bg-white p-5 shadow-sm"
      aria-labelledby="cockpit-operations-title"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ServerCog size={18} aria-hidden="true" className="text-brand-dark" />
          <h2 id="cockpit-operations-title" className="m-0 font-display text-lg font-extrabold">
            {t("cockpitOperationsTitle")}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => onNavigate("enhancement")}
          className="min-h-11 rounded-lg border border-border px-3 text-xs font-extrabold hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          {t("cockpitViewEnhancement")}
        </button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Queue label={t("emailQueue")} item={communications.email} />
        <Queue label={t("smsQueue")} item={communications.sms} />
        <Queue label={t("imageEnhancementQueue")} item={summary.operations.imageEnhancement} />
        <Queue label={t("mediaQueue")} item={summary.operations.mediaProcessing} />
        <Queue label={t("productUploadQueue")} item={summary.operations.productUpload} />
      </div>
      <p className="m-0 mt-4 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
        <Mail size={14} aria-hidden="true" />
        {t("cockpitEmailSent")}: <strong className="text-ink">{communications.emailSent}</strong>
        <MessagesSquare size={14} aria-hidden="true" className="ml-2" />
        {t("cockpitSmsSent")}: <strong className="text-ink">{communications.smsSent}</strong>
        <span className="ml-2">
          {t("cockpitQueueHealth")}:{" "}
          <strong
            className={
              overallStatus === "critical"
                ? "text-error-text"
                : overallStatus === "degraded"
                  ? "text-warning-text"
                  : "text-ink"
            }
          >
            {healthLabel}
          </strong>
        </span>
      </p>
    </section>
  );
}
