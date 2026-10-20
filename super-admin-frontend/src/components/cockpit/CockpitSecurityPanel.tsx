import { ArrowRight, ShieldCheck } from "lucide-react";
import type { CockpitSummary } from "@/api/superAdmin";
import { CockpitLink, cockpitDestination, type CockpitDestination } from "./navigation";

export default function CockpitSecurityPanel({
  summary,
  onNavigate,
}: {
  summary: CockpitSummary;
  onNavigate: (destination: CockpitDestination, href: string) => void;
}) {
  const security = summary.security;
  const values = [
    ["Failed logins · selected period", security.failedLogins],
    ["Failed OTP attempts · selected period", security.otpFailures],
    ["Password reset activity · selected period", security.passwordResetActivity],
    ["Active sessions · current", security.activeSessions],
    ["Super Admin audit events · selected period", security.privilegedActions],
  ] as const;
  return (
    <section aria-labelledby="cockpit-security-title" className="grid gap-4">
      <div className="flex items-center gap-2">
        <ShieldCheck size={18} aria-hidden="true" className="text-brand-dark" />
        <div>
          <h3 id="cockpit-security-title" className="m-0 font-display text-base font-extrabold">
            Security
          </h3>
          <p className="m-0 mt-1 text-xs text-ink-muted">
            Period counts use {summary.period.dateFrom} – {summary.period.dateTo} UTC where marked.
          </p>
        </div>
      </div>
      <dl className="m-0 grid gap-x-5 gap-y-3 sm:grid-cols-2">
        {values.map(([label, value]) => (
          <div key={label} className="border-b border-border-subtle pb-2">
            <dt className="text-xs text-ink-muted">{label}</dt>
            <dd className="m-0 mt-1 text-lg font-extrabold tabular-nums text-ink">
              {value.toLocaleString("en-LK")}
            </dd>
          </div>
        ))}
      </dl>
      <p className="m-0 text-xs leading-5 text-ink-muted">
        Super Admin audit events include read events and should not be interpreted as privileged
        writes.
      </p>
      <CockpitLink
        destination={cockpitDestination.allAudit()}
        onNavigate={onNavigate}
        className="inline-flex min-h-11 w-fit items-center gap-2 rounded-lg border border-border px-3 text-xs font-extrabold text-ink no-underline hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        View all audit events <ArrowRight size={14} aria-hidden="true" />
      </CockpitLink>
    </section>
  );
}
