import { ArrowRight, ShoppingCart } from "lucide-react";
import { useLanguage } from "@alphatrade/shared";
import type { CockpitSummary } from "@/api/superAdmin";

type Props = { summary: CockpitSummary; onNavigate: (section: string) => void };
const statusKeys: Record<string, string> = {
  submitted: "cockpitStatusSubmitted",
  approved: "cockpitStatusApproved",
  rejected: "cockpitStatusRejected",
  processing: "cockpitStatusProcessing",
  dispatched: "cockpitStatusDispatched",
  delivered: "cockpitStatusDelivered",
  cancelled: "cockpitStatusCancelled",
};
const amountFormatter = new Intl.NumberFormat("en-LK", { maximumFractionDigits: 2 });
const amount = (value: string | number) => amountFormatter.format(Number(value || 0));

export default function CockpitOrdersPanel({ summary, onNavigate }: Props) {
  const { t, formatDate } = useLanguage();
  return (
    <section
      className="rounded-xl border border-border bg-white p-5 shadow-sm"
      aria-labelledby="cockpit-orders-title"
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ShoppingCart size={18} aria-hidden="true" className="text-brand-dark" />
          <h2 id="cockpit-orders-title" className="m-0 font-display text-lg font-extrabold">
            {t("cockpitOrdersTitle")}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => onNavigate("orders")}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-xs font-extrabold hover:border-brand"
        >
          {t("cockpitViewOrders")}
          <ArrowRight size={14} aria-hidden="true" />
        </button>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Metric label={t("cockpitTotalOrders")} value={summary.orders.total} />
        <Metric label={t("cockpitOrdersPeriod")} value={summary.orders.duringPeriod} />
        <Metric label={t("cockpitOrdersToday")} value={summary.orders.createdToday} />
        <Metric
          label={t("cockpitOrdersRequiringActionShort")}
          value={summary.orders.requiringAction}
        />
      </div>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Metric
          label={t("cockpitGrossOrderValue")}
          value={amount(summary.orders.grossOrderValue)}
        />
        <Metric
          label={t("cockpitPeriodGross")}
          value={amount(summary.orders.periodGrossOrderValue)}
        />
        <Metric label={t("cockpitAverageOrder")} value={amount(summary.orders.averageOrderValue)} />
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {Object.entries(summary.orders.statusBreakdown).map(([status, count]) => (
          <span
            key={status}
            className="rounded-full bg-surface-subtle px-3 py-1.5 text-xs font-bold text-ink-muted"
          >
            {statusKeys[status] ? t(statusKeys[status] as never) : status}:{" "}
            <strong className="text-ink">{count}</strong>
          </span>
        ))}
      </div>
      {summary.orders.recent.length > 0 && (
        <ul className="mt-4 space-y-2 border-t border-border pt-4">
          {summary.orders.recent.slice(0, 10).map((order) => (
            <li
              key={order.orderNumber}
              className="flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <span className="font-extrabold text-ink">{order.orderNumber}</span>
              <span className="text-ink-muted">{order.business || t("unknownBuyer")}</span>
              <span className="text-ink-muted">
                {statusKeys[order.status] ? t(statusKeys[order.status] as never) : order.status}
              </span>
              <strong className="tabular-nums">{amount(order.total)}</strong>
              <time className="text-ink-subtle">{formatDate(order.createdAt)}</time>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border border-border bg-surface-subtle p-3">
      <span className="block text-[11px] font-bold text-ink-muted">{label}</span>
      <strong className="mt-2 block font-display text-xl font-extrabold tabular-nums">
        {value}
      </strong>
    </div>
  );
}
