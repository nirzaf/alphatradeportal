import { ArrowRight, ShoppingCart } from "lucide-react";
import type { CockpitSummary } from "@/api/superAdmin";
import { CockpitLink, cockpitDestination, type CockpitDestination } from "./navigation";

const lkr = new Intl.NumberFormat("en-LK", {
  style: "currency",
  currency: "LKR",
  currencyDisplay: "code",
  maximumFractionDigits: 2,
});
const statusLabels: Record<string, string> = {
  submitted: "Submitted",
  approved: "Approved",
  rejected: "Rejected",
  processing: "Processing",
  dispatched: "Dispatched",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

export default function CockpitOrdersPanel({
  summary,
  onNavigate,
}: {
  summary: CockpitSummary;
  onNavigate: (destination: CockpitDestination, href: string) => void;
}) {
  return (
    <section aria-labelledby="cockpit-orders-title" className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ShoppingCart size={18} aria-hidden="true" className="text-brand-dark" />
          <div>
            <h3 id="cockpit-orders-title" className="m-0 font-display text-base font-extrabold">
              Order details
            </h3>
            <p className="m-0 mt-1 text-xs text-ink-muted">
              Totals and status breakdown are retained all time.
            </p>
          </div>
        </div>
        <CockpitLink
          destination={cockpitDestination.orders()}
          onNavigate={onNavigate}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-xs font-extrabold text-ink no-underline hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          View all orders <ArrowRight size={14} aria-hidden="true" />
        </CockpitLink>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Metric label="All-time orders" value={summary.orders.total} />
        <Metric label="Orders created today · UTC" value={summary.orders.createdToday} />
        <Metric
          label={`Average order value · ${summary.period.dateFrom}–${summary.period.dateTo} UTC`}
          value={lkr.format(Number(summary.orders.averageOrderValue || 0))}
        />
      </div>
      <div>
        <h4 className="m-0 mb-2 text-sm font-bold text-ink">All-time status counts</h4>
        <div className="flex flex-wrap gap-2">
          {Object.entries(summary.orders.statusBreakdown).map(([status, count]) => (
            <span
              key={status}
              className="rounded-full bg-surface-subtle px-3 py-1.5 text-xs font-medium text-ink"
            >
              {statusLabels[status] ?? status}: <strong>{count}</strong>
            </span>
          ))}
        </div>
      </div>
      {summary.orders.recent.length > 0 && (
        <div className="border-t border-border pt-3">
          <h4 className="m-0 mb-2 text-sm font-bold text-ink">Latest orders · all time</h4>
          <ul className="m-0 list-none divide-y divide-border p-0">
            {summary.orders.recent.slice(0, 5).map((order) => (
              <li key={order.orderNumber}>
                <CockpitLink
                  destination={cockpitDestination.orderSearch(order.orderNumber)}
                  onNavigate={onNavigate}
                  className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-xs text-ink no-underline hover:text-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  ariaLabel={`Search orders for ${order.orderNumber}; this search may return related records.`}
                >
                  <strong>{order.orderNumber}</strong>
                  <span>{order.business || "Unknown buyer"}</span>
                  <span>{statusLabels[order.status] ?? order.status}</span>
                  <span className="font-bold tabular-nums">
                    {lkr.format(Number(order.total || 0))}
                  </span>
                  <time dateTime={order.createdAt} className="text-ink-muted">
                    {new Intl.DateTimeFormat("en-GB", {
                      dateStyle: "medium",
                      timeZone: "UTC",
                    }).format(new Date(order.createdAt))}{" "}
                    UTC
                  </time>
                </CockpitLink>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border border-border bg-surface-subtle p-3">
      <span className="block text-xs font-bold text-ink-muted">{label}</span>
      <strong className="mt-2 block break-words font-display text-xl font-extrabold tabular-nums">
        {typeof value === "number" ? value.toLocaleString("en-LK") : value}
      </strong>
    </div>
  );
}
