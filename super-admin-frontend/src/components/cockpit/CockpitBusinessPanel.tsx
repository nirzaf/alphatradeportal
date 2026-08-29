import { Users } from "lucide-react";
import { useLanguage } from "@alphatrade/shared";
import type { CockpitSummary } from "@/api/superAdmin";

type Props = { summary: CockpitSummary; onNavigate: (section: string) => void };

export default function CockpitBusinessPanel({ summary, onNavigate }: Props) {
  const { t, formatDate } = useLanguage();
  const recentBuyers = summary.buyers.recent ?? [];
  const statusLabels: Record<string, string> = {
    active: t("active"),
    pending: t("pending"),
    pending_approval: t("pending"),
    email_unverified: t("pending"),
    suspended: t("suspended"),
    disabled: t("disabled"),
  };
  const cards = [
    [t("cockpitTotalBuyers"), summary.buyers.total],
    [t("cockpitActiveBuyers"), summary.buyers.active],
    [t("cockpitPendingBuyers"), summary.buyers.pending],
    [t("cockpitSuspendedBuyers"), summary.buyers.suspended],
    [t("cockpitDisabledBuyers"), summary.buyers.disabled],
    [t("cockpitNewBuyers"), summary.buyers.newDuringPeriod],
  ] as const;
  return (
    <section
      className="rounded-xl border border-border bg-white p-5 shadow-sm"
      aria-labelledby="cockpit-business-title"
    >
      <div className="mb-4 flex items-center gap-2">
        <Users size={18} aria-hidden="true" className="text-brand-dark" />
        <h2 id="cockpit-business-title" className="m-0 font-display text-lg font-extrabold">
          {t("cockpitBusinessTitle")}
        </h2>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map(([label, amount]) => (
          <button
            key={label}
            type="button"
            onClick={() => onNavigate("users")}
            className="min-h-[92px] rounded-lg border border-border bg-surface-subtle p-3 text-left hover:border-brand cursor-pointer"
          >
            <span className="block text-[11px] font-bold text-ink-muted">{label}</span>
            <strong className="mt-2 block font-display text-2xl font-extrabold tabular-nums">
              {amount}
            </strong>
          </button>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-ink-muted">
        <span>
          {t("cockpitWithOrders")}:{" "}
          <strong className="text-ink">{summary.buyers.withOrdersDuringPeriod}</strong>
        </span>
        <span>
          {t("cockpitWithoutRecentOrder")}:{" "}
          <strong className="text-ink">{summary.buyers.withoutRecentOrder}</strong>
        </span>
      </div>
      {recentBuyers.length > 0 && (
        <div className="mt-4 border-t border-border pt-4">
          <p className="m-0 mb-2 text-xs font-extrabold text-ink-muted">
            {t("cockpitRecentRegistrations")}
          </p>
          <ul className="m-0 list-none space-y-2 p-0">
            {recentBuyers.map((buyer, index) => (
              <li
                key={`${buyer.createdAt}-${index}`}
                className="flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <span className="font-bold text-ink">{buyer.business || t("unknownBuyer")}</span>
                <span className="text-ink-muted">{statusLabels[buyer.status] ?? t("pending")}</span>
                <time className="text-ink-subtle">{formatDate(buyer.createdAt)}</time>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
