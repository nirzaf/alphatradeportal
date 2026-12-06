import { useEffect, useRef } from "react";
import { CircleAlert, Info, X } from "lucide-react";
import type { CockpitSummary, QueueSummary } from "@/api/superAdmin";
import {
  CockpitLink,
  cockpitDestination,
  type CockpitDestination,
  type CockpitQueueKey,
} from "./navigation";

type Props = {
  summary: CockpitSummary;
  onNavigate: (destination: CockpitDestination, href: string) => void;
};

type QueueMetrics = QueueSummary & {
  workerHeartbeatAgeSeconds?: number | null;
};

const queueLabels: Record<CockpitQueueKey, string> = {
  email: "Email",
  sms: "SMS",
  imageEnhancement: "Image enhancement",
  mediaProcessing: "Media processing",
  productUpload: "Product upload",
};

const statusStyle: Record<string, string> = {
  healthy: "border-success-soft bg-success-soft text-success-text",
  degraded: "border-warning-soft bg-warning-soft text-warning-text",
  critical: "border-error-soft bg-error-soft text-error-text",
  unknown: "border-border bg-surface-muted text-ink-muted",
};

function statusLabel(status: string | null | undefined) {
  if (!status) return "unknown";
  return status.replaceAll("_", " ");
}

function ageLabel(seconds: number) {
  if (seconds < 60) return `${Math.round(seconds)} sec`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  return `${Math.floor(seconds / 3600)} hr ${Math.floor((seconds % 3600) / 60)} min`;
}

function formatUtc(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  }).format(date);
}

function queueSignal(item: QueueMetrics) {
  if (item.failed > 0) return `${item.failed} failed job records/attempts`;
  if (item.expiredClaims > 0) return `${item.expiredClaims} expired claims`;
  if (item.claimLost > 0) return `${item.claimLost} claim-loss records`;
  const pendingAge = item.oldestPendingAgeSeconds;
  const providerAge = item.oldestProviderPendingAgeSeconds;
  if (pendingAge != null || providerAge != null) {
    if (providerAge != null && (pendingAge == null || providerAge > pendingAge))
      return `Oldest provider-pending work: ${ageLabel(providerAge)}`;
    return `Oldest pending work: ${ageLabel(pendingAge!)}`;
  }
  const pending = item.pending ?? 0;
  if (pending > 0) return `${pending} reported pending`;
  if (!item.workerHeartbeatAt) return "Heartbeat not reported";
  if (item.status === "unknown") return "Queue telemetry unknown; counts are reported";
  return `${pending} reported pending`;
}

function queueData(summary: CockpitSummary): Array<[CockpitQueueKey, QueueMetrics]> {
  return [
    ["email", summary.operations.communications.email],
    ["sms", summary.operations.communications.sms],
    ["imageEnhancement", summary.operations.imageEnhancement],
    ["mediaProcessing", summary.operations.mediaProcessing],
    ["productUpload", summary.operations.productUpload],
  ];
}

export default function CockpitOperationsPanel({ summary, onNavigate }: Props) {
  return (
    <section
      className="min-w-0 rounded-xl border border-border bg-white shadow-sm"
      aria-labelledby="cockpit-operations-title"
    >
      <header className="border-b border-border px-4 py-3">
        <h2 id="cockpit-operations-title" className="m-0 font-display text-lg font-extrabold">
          Services &amp; queues
        </h2>
        <p className="m-0 mt-1 text-xs leading-5 text-ink-muted">
          Five current queue snapshots. Counts may be reported even when worker telemetry is
          unavailable.
        </p>
      </header>
      <ul className="m-0 divide-y divide-border p-0">
        {queueData(summary).map(([key, item]) => (
          <li key={key}>
            <CockpitLink
              id={`cockpit-queue-${key}`}
              destination={cockpitDestination.queue(key)}
              onNavigate={onNavigate}
              ariaLabel={`${queueLabels[key]} ${statusLabel(item.status)} ${queueSignal(item)}`}
              className="grid min-h-[60px] w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-2 text-left no-underline transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand sm:grid-cols-[minmax(0,1fr)_auto_auto]"
            >
              <span className="min-w-0 text-sm font-bold text-ink">{queueLabels[key]}</span>
              <span
                className={`rounded-full border px-2.5 py-1 text-[11px] font-extrabold capitalize ${statusStyle[item.status ?? "unknown"] ?? statusStyle.unknown}`}
              >
                {statusLabel(item.status)}
              </span>
              <span className="col-span-2 text-xs leading-5 text-ink-muted sm:col-span-1 sm:text-right">
                {queueSignal(item)}
              </span>
            </CockpitLink>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function CockpitQueueDetail({
  summary,
  queue,
  focus,
  onFocusComplete,
  onClose,
}: {
  summary: CockpitSummary;
  queue: CockpitQueueKey;
  focus: boolean;
  onFocusComplete: () => void;
  onClose: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const item = queueData(summary).find(([key]) => key === queue)?.[1];
  useEffect(() => {
    if (!focus) return;
    headingRef.current?.focus();
    onFocusComplete();
  }, [focus, onFocusComplete]);
  if (!item) return null;

  const completedScope =
    queue === "imageEnhancement" || queue === "mediaProcessing"
      ? "selected-period aggregate"
      : "retained queue records across time";
  const metrics: Array<[string, string | number]> = [
    ["Pending records reported", item.pending ?? "Unavailable"],
    ["Processing records reported", item.processing ?? "Unavailable"],
    ["Provider-pending records", item.providerPending ?? "Unavailable"],
    ["Retrying records", item.retrying ?? "Unavailable"],
    ["Failed job records/attempts", item.failed ?? "Unavailable"],
    ["Terminal failure records", item.terminalFailed ?? "Unavailable"],
    ["Expired claims", item.expiredClaims ?? "Unavailable"],
    ["Claim-loss records", item.claimLost ?? "Unavailable"],
    ["Cleanup backlog", item.cleanupBacklog ?? "Unavailable"],
    ["Completed records", `${item.completed ?? "Unavailable"} · ${completedScope}`],
    [
      "Oldest pending age",
      item.oldestPendingAgeSeconds == null ? "Unavailable" : ageLabel(item.oldestPendingAgeSeconds),
    ],
    [
      "Oldest provider-pending age",
      item.oldestProviderPendingAgeSeconds == null
        ? "Unavailable"
        : ageLabel(item.oldestProviderPendingAgeSeconds),
    ],
    [
      "Oldest cleanup age",
      item.oldestCleanupAgeSeconds == null ? "Unavailable" : ageLabel(item.oldestCleanupAgeSeconds),
    ],
    [
      "Completion latency",
      item.completionLatencyMs == null
        ? "Unavailable"
        : `${Math.round(item.completionLatencyMs)} ms`,
    ],
    [
      "Provider latency",
      item.providerLatencyMs == null ? "Unavailable" : `${Math.round(item.providerLatencyMs)} ms`,
    ],
    ["Worker heartbeat", formatUtc(item.workerHeartbeatAt) ?? "Not reported"],
    [
      "Heartbeat age",
      item.workerHeartbeatAgeSeconds == null
        ? "Unavailable"
        : ageLabel(item.workerHeartbeatAgeSeconds),
    ],
  ];
  const claimsReported = item.expiredClaims > 0 || item.claimLost > 0;

  return (
    <section
      className="rounded-xl border border-border bg-white p-4 shadow-sm"
      aria-labelledby="cockpit-queue-detail-title"
      aria-live="polite"
    >
      <header className="mb-3 flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2">
          {item.status === "critical" ? (
            <CircleAlert size={18} aria-hidden="true" className="mt-0.5 text-error-text" />
          ) : (
            <Info size={18} aria-hidden="true" className="mt-0.5 text-ink-muted" />
          )}
          <div>
            <h3
              id="cockpit-queue-detail-title"
              ref={headingRef}
              tabIndex={-1}
              className="m-0 font-display text-base font-extrabold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              {queueLabels[queue]} diagnostics
            </h3>
            <p className="m-0 mt-1 text-xs text-ink-muted">
              Read-only summary; unavailable values are not inferred as zero.
            </p>
          </div>
        </div>
        <button
          type="button"
          aria-label="Close queue diagnostics"
          className="grid size-11 shrink-0 place-items-center rounded-lg border border-border text-ink-muted hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          onClick={onClose}
        >
          <X size={17} aria-hidden="true" />
        </button>
      </header>
      {item.status === "unknown" && (
        <p className="mb-3 rounded-lg bg-surface-subtle p-3 text-xs leading-5 text-ink-muted">
          Worker heartbeat is not reported. Numeric queue values below are reported counts; they do
          not prove that all work was observed.
        </p>
      )}
      <dl className="m-0 grid grid-cols-1 gap-x-5 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
        {metrics.map(([label, value]) => (
          <div
            key={label}
            className="flex min-h-10 items-center justify-between gap-3 border-b border-border-subtle py-2"
          >
            <dt className="text-xs text-ink-muted">{label}</dt>
            <dd className="m-0 text-right text-xs font-bold tabular-nums text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      {claimsReported && (
        <p className="m-0 mt-3 text-xs text-ink-muted">
          Expired claims and claim-loss records are separate claim signals.
        </p>
      )}
      <p className="m-0 mt-3 text-[12px] text-ink-muted">
        Queue details are read-only; no retry or reprocess action is available here.
      </p>
    </section>
  );
}
