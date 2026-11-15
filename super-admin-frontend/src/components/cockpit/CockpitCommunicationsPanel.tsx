import { ArrowRight, Mail, MessagesSquare } from "lucide-react";
import type { ReactNode } from "react";
import type { CockpitSummary } from "@/api/superAdmin";
import { CockpitLink, cockpitDestination, type CockpitDestination } from "./navigation";

export default function CockpitCommunicationsPanel({
  summary,
  onNavigate,
}: {
  summary: CockpitSummary;
  onNavigate: (destination: CockpitDestination, href: string) => void;
}) {
  const communications = summary.operations.communications;
  return (
    <section aria-labelledby="cockpit-communications-title" className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3
            id="cockpit-communications-title"
            className="m-0 font-display text-base font-extrabold"
          >
            Communications accepted by providers
          </h3>
          <p className="m-0 mt-1 text-xs text-ink-muted">
            Selected period: {summary.period.dateFrom} – {summary.period.dateTo} UTC
          </p>
        </div>
        <CockpitLink
          destination={cockpitDestination.communications(
            summary.period.dateFrom,
            summary.period.dateTo,
          )}
          onNavigate={onNavigate}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-xs font-extrabold text-ink no-underline hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          View this period <ArrowRight size={14} aria-hidden="true" />
        </CockpitLink>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Metric
          icon={<Mail size={15} aria-hidden="true" />}
          label="Email provider accepted"
          value={communications.emailSent}
        />
        <Metric
          icon={<MessagesSquare size={15} aria-hidden="true" />}
          label="SMS provider accepted"
          value={communications.smsSent}
        />
        <Metric label="Total provider accepted" value={communications.totalSent} />
      </div>
      <p className="m-0 text-xs leading-5 text-ink-muted">
        Accepted by the sending provider; acceptance does not confirm delivery to the recipient. The
        ledger may not cover events before its recorded availability date.
        {communications.dataAvailableFrom && (
          <>
            {" "}
            Ledger data available from{" "}
            <time dateTime={communications.dataAvailableFrom} className="font-bold text-ink">
              {communications.dataAvailableFrom} UTC.
            </time>
          </>
        )}
      </p>
    </section>
  );
}

function Metric({ icon, label, value }: { icon?: ReactNode; label: string; value: number }) {
  return (
    <div className="rounded-lg border border-border bg-white p-3">
      <span className="flex items-center gap-1.5 text-xs font-bold text-ink-muted">
        {icon}
        {label}
      </span>
      <strong className="mt-2 block font-display text-xl font-extrabold tabular-nums">
        {value.toLocaleString("en-LK")}
      </strong>
    </div>
  );
}
