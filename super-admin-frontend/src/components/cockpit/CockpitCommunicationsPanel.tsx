import { Mail, MessagesSquare, ArrowRight } from "lucide-react";
import { useLanguage } from "@alphatrade/shared";
import type { ReactNode } from "react";
import type { CockpitSummary } from "@/api/superAdmin";

export default function CockpitCommunicationsPanel({
  summary,
  onNavigate,
}: {
  summary: CockpitSummary;
  onNavigate: (section: string) => void;
}) {
  const { t, formatDate } = useLanguage();
  const communications = summary.operations.communications;
  return (
    <section
      className="rounded-xl border border-border bg-white p-5 shadow-sm"
      aria-labelledby="cockpit-communications-title"
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Mail size={18} aria-hidden="true" className="text-brand-dark" />
          <h2 id="cockpit-communications-title" className="m-0 font-display text-lg font-extrabold">
            {t("cockpitCommunicationsTitle")}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => onNavigate("communications")}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-xs font-extrabold hover:border-brand cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          {t("cockpitViewCommunications")}
          <ArrowRight size={14} aria-hidden="true" />
        </button>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Metric
          icon={<Mail size={15} aria-hidden="true" />}
          label={t("cockpitEmailSent")}
          value={communications.emailSent}
        />
        <Metric
          icon={<MessagesSquare size={15} aria-hidden="true" />}
          label={t("cockpitSmsSent")}
          value={communications.smsSent}
        />
        <Metric label={t("cockpitTotalSent")} value={communications.totalSent} />
      </div>
      <div className="mt-4 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
        <Queue label={t("cockpitEmailQueue")} queue={communications.email} />
        <Queue label={t("cockpitSmsQueue")} queue={communications.sms} />
      </div>
      {communications.dataAvailableFrom && (
        <p className="m-0 mt-4 text-[11px] text-ink-muted">
          {t("cockpitCommunicationDataFrom")}: {formatDate(communications.dataAvailableFrom)}
        </p>
      )}
    </section>
  );
}
function Metric({ icon, label, value }: { icon?: ReactNode; label: string; value: number }) {
  return (
    <div className="rounded-lg border border-border bg-surface-subtle p-3">
      <span className="flex items-center gap-1.5 text-[11px] font-bold text-ink-muted">
        {icon}
        {label}
      </span>
      <strong className="mt-2 block font-display text-xl font-extrabold tabular-nums">
        {value}
      </strong>
    </div>
  );
}
function Queue({
  label,
  queue,
}: {
  label: string;
  queue: { pending: number; processing: number; failed: number };
}) {
  const { t } = useLanguage();
  return (
    <div className="rounded-lg border border-border p-3">
      <span className="text-xs font-extrabold">{label}</span>
      <div className="mt-2 grid grid-cols-3 gap-2 text-[11px] text-ink-muted">
        <span>
          {t("pending")} <strong className="text-ink">{queue.pending}</strong>
        </span>
        <span>
          {t("processingBadge")} <strong className="text-ink">{queue.processing}</strong>
        </span>
        <span>
          {t("failedBadge")} <strong className="text-ink">{queue.failed}</strong>
        </span>
      </div>
    </div>
  );
}
