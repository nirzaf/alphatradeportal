import { History } from "lucide-react";
import { useLanguage } from "@alphatrade/shared";
import type { CockpitSummary } from "@/api/superAdmin";

export default function CockpitRecentActivity({ summary }: { summary: CockpitSummary }) {
  const { t, formatDate } = useLanguage();
  const eventLabels: Record<string, string> = {
    buyer_registered: t("cockpitBuyerRegistered"),
    buyer_approved: t("cockpitBuyerApproved"),
    buyer_suspended: t("cockpitBuyerSuspended"),
    order_submitted: t("cockpitOrderSubmitted"),
    order_approved: t("cockpitOrderApproved"),
    order_rejected: t("cockpitOrderRejected"),
    order_dispatched: t("cockpitOrderDispatched"),
    order_delivered: t("cockpitOrderDelivered"),
    super_admin_cockpit_viewed: t("cockpitViewed"),
    communication_delivery_failed: t("cockpitCommunicationFailed"),
  };
  return (
    <section
      className="rounded-xl border border-border bg-white p-5 shadow-sm"
      aria-labelledby="cockpit-activity-title"
    >
      <div className="mb-4 flex items-center gap-2">
        <History size={18} aria-hidden="true" className="text-brand-dark" />
        <h2 id="cockpit-activity-title" className="m-0 font-display text-lg font-extrabold">
          {t("cockpitRecentActivity")}
        </h2>
      </div>
      {summary.recentActivity.length === 0 ? (
        <p className="m-0 text-sm text-ink-muted">{t("cockpitNoActivity")}</p>
      ) : (
        <ol className="m-0 list-none space-y-3 p-0">
          {summary.recentActivity.map((event, index) => (
            <li
              key={`${event.createdAt}-${index}`}
              className="flex items-start justify-between gap-3 border-b border-border pb-3 last:border-0 last:pb-0"
            >
              <span className="min-w-0 text-xs font-bold text-ink">
                {eventLabels[event.eventType] ?? t("cockpitRecordedEvent")}
              </span>
              <time className="shrink-0 text-[11px] text-ink-muted">
                {formatDate(event.createdAt)}
              </time>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
