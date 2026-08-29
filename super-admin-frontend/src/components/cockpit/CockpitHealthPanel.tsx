import { Activity, ArrowRight } from "lucide-react";
import { useLanguage } from "@alphatrade/shared";
import type { CockpitSummary } from "@/api/superAdmin";

export default function CockpitHealthPanel({
  summary,
  onNavigate,
}: {
  summary: CockpitSummary;
  onNavigate: (section: string) => void;
}) {
  const { t } = useLanguage();
  const labels: Record<string, string> = {
    database: t("healthDatabase"),
    auth_service: t("healthAuthService"),
    object_storage: t("healthObjectStorage"),
    logs: t("healthLogs"),
    gemini: t("healthGemini"),
    email_provider: t("healthEmailProvider"),
    sms_provider: t("healthSmsProvider"),
  };
  const values: Record<string, string> = {
    ok: t("healthy"),
    configured: t("configured"),
    disabled: t("disabled"),
    development: t("configured"),
    delegated: t("configured"),
    unavailable: t("unavailable"),
    timeout: t("timedOut"),
    not_configured: t("notConfigured"),
  };
  const overall =
    summary.health.status === "healthy"
      ? t("healthy")
      : summary.health.status === "critical"
        ? t("critical")
        : t("degraded");
  return (
    <section
      className="rounded-xl border border-border bg-white p-5 shadow-sm"
      aria-labelledby="cockpit-health-title"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Activity size={18} aria-hidden="true" className="text-brand-dark" />
          <div>
            <h2 id="cockpit-health-title" className="m-0 font-display text-lg font-extrabold">
              {t("cockpitHealthTitle")}
            </h2>
            <p className="m-0 mt-1 text-xs text-ink-muted">
              {t("cockpitOverallStatus")}:{" "}
              <strong
                className={
                  summary.health.status === "healthy" ? "text-success-text" : "text-warning-text"
                }
              >
                {overall}
              </strong>
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onNavigate("logs")}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-xs font-extrabold hover:border-brand cursor-pointer"
          >
            {t("cockpitViewLogs")}
          </button>
          <button
            type="button"
            onClick={() => onNavigate("health")}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-xs font-extrabold hover:border-brand cursor-pointer"
          >
            {t("cockpitViewHealth")}
            <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {Object.entries(summary.health.checks).map(([key, status]) => (
          <div key={key} className="rounded-lg border border-border p-3">
            <span className="block text-[11px] font-bold text-ink-muted">{labels[key] ?? key}</span>
            <strong
              className={`mt-1 block text-xs ${status === "ok" || status === "configured" || status === "disabled" || status === "development" || status === "delegated" ? "text-success-text" : "text-warning-text"}`}
            >
              {values[status] ?? (status.startsWith("http_") ? t("degraded") : status)}
            </strong>
          </div>
        ))}
      </div>
      {summary.health.observability && (
        <p className="m-0 mt-4 text-xs text-ink-muted">
          {t("cockpitRecentErrors")}:{" "}
          <strong className="text-ink">{summary.health.observability.recentErrors}</strong> ·{" "}
          {t("cockpitRecentWarnings")}:{" "}
          <strong className="text-ink">{summary.health.observability.recentWarnings}</strong>
        </p>
      )}
    </section>
  );
}
