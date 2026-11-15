import { Activity, ArrowRight, CircleAlert } from "lucide-react";
import type { CockpitSummary } from "@/api/superAdmin";
import { CockpitLink, cockpitDestination, type CockpitDestination } from "./navigation";

const labels: Record<string, string> = {
  database: "Database",
  auth_service: "Authentication service",
  object_storage: "Object storage",
  logs: "Log service",
  gemini: "Image provider",
  email_provider: "Email provider",
  sms_provider: "SMS provider",
};
const requiredChecks = [
  "database",
  "auth_service",
  "object_storage",
  "logs",
  "email_provider",
  "sms_provider",
  "gemini",
];

export function cockpitHealthStatus(health: CockpitSummary["health"]) {
  if (health.status !== "healthy") return health.status;
  const checks = health.checks ?? {};
  if (requiredChecks.some((key) => checks[key] === undefined)) return "unknown";
  if (requiredChecks.some((key) => checks[key] === "unknown")) return "unknown";
  if (
    requiredChecks.some(
      (key) =>
        !["ok", "configured", "development", "delegated", "disabled", "not_configured"].includes(
          checks[key]!,
        ),
    )
  )
    return "degraded";
  return health.status;
}

function dependencyState(status: string) {
  if (status === "ok") return { label: "Checked · OK", tone: "text-success-text" };
  if (status === "configured") return { label: "Configured", tone: "text-ink" };
  if (status === "delegated") return { label: "Managed externally", tone: "text-ink" };
  if (status === "development") return { label: "Development mode", tone: "text-ink" };
  if (status === "disabled") return { label: "Disabled", tone: "text-ink" };
  if (status === "unavailable") return { label: "Unavailable", tone: "text-warning-text" };
  if (status === "unknown") return { label: "Unknown", tone: "text-warning-text" };
  if (status === "timeout") return { label: "Timed out", tone: "text-warning-text" };
  if (status === "not_configured") return { label: "Not configured", tone: "text-ink" };
  return { label: status.replaceAll("_", " "), tone: "text-warning-text" };
}

export default function CockpitHealthPanel({
  summary,
  onNavigate,
}: {
  summary: CockpitSummary;
  onNavigate: (destination: CockpitDestination, href: string) => void;
}) {
  const overall = cockpitHealthStatus(summary.health);
  const overallClass =
    overall === "critical"
      ? "border-error-soft bg-error-soft text-error-text"
      : overall === "degraded"
        ? "border-warning-soft bg-warning-soft text-warning-text"
        : overall === "healthy"
          ? "border-success-soft bg-success-soft text-success-text"
          : "border-border bg-surface-subtle text-ink-muted";
  const observability = summary.health.observability;
  const healthChecks = summary.health.checks ?? {};
  const missingChecks = requiredChecks.filter((key) => healthChecks[key] === undefined);
  return (
    <section aria-labelledby="cockpit-health-title" className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2">
          {overall === "critical" ? (
            <CircleAlert size={18} aria-hidden="true" className="mt-0.5 text-error-text" />
          ) : (
            <Activity size={18} aria-hidden="true" className="mt-0.5 text-brand-dark" />
          )}
          <div>
            <h3 id="cockpit-health-title" className="m-0 font-display text-base font-extrabold">
              Services &amp; queues status
            </h3>
            <p className="m-0 mt-1 text-xs leading-5 text-ink-muted">
              This status summarizes dependency checks and persisted queue signals; it is not a
              universal system-health verdict.
            </p>
          </div>
        </div>
        <span
          className={`rounded-full border px-3 py-1.5 text-xs font-extrabold capitalize ${overallClass}`}
        >
          {overall}
        </span>
      </div>
      <dl className="m-0 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {Object.entries(healthChecks).map(([key, status]) => {
          const state = dependencyState(status);
          return (
            <div key={key} className="rounded-lg border border-border bg-white p-3">
              <dt className="text-xs font-bold text-ink-muted">{labels[key] ?? key}</dt>
              <dd className={`m-0 mt-1 text-sm font-extrabold ${state.tone}`}>{state.label}</dd>
            </div>
          );
        })}
      </dl>
      {missingChecks.length > 0 && (
        <p role="status" className="m-0 text-xs text-warning-text">
          Dependency checks are incomplete. Not reported:{" "}
          {missingChecks.map((key) => labels[key] ?? key).join(", ")}.
        </p>
      )}
      {observability && (
        <div className="rounded-lg border border-border bg-surface-subtle p-3">
          <h4 className="m-0 text-sm font-bold text-ink">Recent log sample</h4>
          {observability.status === "ok" ? (
            <p className="m-0 mt-1 text-xs leading-5 text-ink-muted">
              Up to 100 entries from the last 24 hours: {observability.recentErrors} errors and{" "}
              {observability.recentWarnings} warnings in this sample.
            </p>
          ) : (
            <p className="m-0 mt-1 text-xs leading-5 text-warning-text">
              Log sample {observability.status === "timeout" ? "timed out" : "unavailable"}; no
              error or warning count is reported.
            </p>
          )}
          {observability.latestCriticalAt && (
            <p className="m-0 mt-1 text-xs text-ink-muted">
              Latest critical/fatal sample entry:{" "}
              {new Intl.DateTimeFormat("en-GB", {
                day: "2-digit",
                month: "short",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
                timeZone: "UTC",
                timeZoneName: "short",
              }).format(new Date(observability.latestCriticalAt))}
            </p>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <CockpitLink
          destination={cockpitDestination.section("health")}
          onNavigate={onNavigate}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-xs font-extrabold text-ink no-underline hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          View health details <ArrowRight size={14} aria-hidden="true" />
        </CockpitLink>
        <CockpitLink
          destination={cockpitDestination.section("logs")}
          onNavigate={onNavigate}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-xs font-extrabold text-ink no-underline hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          Open live logs <ArrowRight size={14} aria-hidden="true" />
        </CockpitLink>
      </div>
    </section>
  );
}
