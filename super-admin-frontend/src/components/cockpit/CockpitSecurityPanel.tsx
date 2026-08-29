import { ShieldCheck } from "lucide-react";
import { useLanguage } from "@alphatrade/shared";
import type { CockpitSummary } from "@/api/superAdmin";

export default function CockpitSecurityPanel({
  summary,
  onNavigate,
}: {
  summary: CockpitSummary;
  onNavigate: (section: string) => void;
}) {
  const { t, formatDate } = useLanguage();
  const security = summary.security;
  const securityActivity = summary.recentActivity
    .filter((event) => event.source === "auth")
    .slice(0, 5);
  return (
    <section
      className="rounded-xl border border-border bg-white p-5 shadow-sm"
      aria-labelledby="cockpit-security-title"
    >
      <div className="mb-4 flex items-center gap-2">
        <ShieldCheck size={18} aria-hidden="true" className="text-brand-dark" />
        <h2 id="cockpit-security-title" className="m-0 font-display text-lg font-extrabold">
          {t("cockpitSecurityTitle")}
        </h2>
      </div>
      <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
        <div>
          <span className="block text-xs text-ink-muted">{t("cockpitFailedLogins")}</span>
          <strong>{security.failedLogins}</strong>
        </div>
        <div>
          <span className="block text-xs text-ink-muted">{t("cockpitOtpFailures")}</span>
          <strong>{security.otpFailures}</strong>
        </div>
        <div>
          <span className="block text-xs text-ink-muted">{t("cockpitActiveSessions")}</span>
          <strong>{security.activeSessions}</strong>
        </div>
        <div>
          <span className="block text-xs text-ink-muted">{t("cockpitPrivilegedActions")}</span>
          <strong>{security.privilegedActions}</strong>
        </div>
      </div>
      {securityActivity.length > 0 && (
        <div className="mt-4 border-t border-border pt-4">
          <p className="m-0 mb-2 text-xs font-extrabold text-ink-muted">
            {t("cockpitRecentSecurityActivity")}
          </p>
          <ul className="m-0 list-none space-y-2 p-0">
            {securityActivity.map((event, index) => (
              <li
                key={`${event.createdAt}-${index}`}
                className="flex items-center justify-between gap-2 text-[11px]"
              >
                <span className="truncate text-ink">
                  {event.outcome === "failure"
                    ? t("failedBadge")
                    : event.outcome === "success"
                      ? t("cockpitSuccessful")
                      : t("cockpitRecordedEvent")}
                </span>
                <time className="shrink-0 text-ink-subtle">{formatDate(event.createdAt)}</time>
              </li>
            ))}
          </ul>
        </div>
      )}
      <button
        type="button"
        onClick={() => onNavigate("audit")}
        className="mt-4 min-h-11 rounded-lg border border-border px-3 text-xs font-extrabold hover:border-brand cursor-pointer"
      >
        {t("cockpitViewAudit")}
      </button>
    </section>
  );
}
