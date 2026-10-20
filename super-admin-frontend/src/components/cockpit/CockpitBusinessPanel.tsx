import { ArrowRight, ChartNoAxesCombined } from "lucide-react";
import type { CockpitSummary } from "@/api/superAdmin";
import { CockpitLink, cockpitDestination, type CockpitDestination } from "./navigation";

const lkr = new Intl.NumberFormat("en-LK", {
  style: "currency",
  currency: "LKR",
  currencyDisplay: "code",
  maximumFractionDigits: 2,
});

export default function CockpitBusinessPanel({
  summary,
  onNavigate,
}: {
  summary: CockpitSummary;
  onNavigate: (destination: CockpitDestination, href: string) => void;
}) {
  const cards = [
    {
      label: "Orders placed",
      value: summary.orders.duringPeriod.toLocaleString("en-LK"),
      note: "All order statuses created in the selected period.",
    },
    {
      label: "Order value",
      value: lkr.format(Number(summary.orders.periodGrossOrderValue || 0)),
      note: "Includes submitted, approved, processing, dispatched and delivered; excludes cancelled and rejected. Not realized revenue.",
    },
    {
      label: "New buyer registrations",
      value: summary.buyers.newDuringPeriod.toLocaleString("en-LK"),
      note: "Registrations created in the selected period; not an approval count.",
    },
    {
      label: "Communications accepted",
      value: summary.operations.communications.totalSent.toLocaleString("en-LK"),
      note: "Accepted for sending by the delivery ledger; not provider-confirmed delivery.",
    },
  ];

  return (
    <section aria-labelledby="cockpit-business-title" className="min-w-0">
      <div className="mb-3 flex items-center gap-2">
        <ChartNoAxesCombined size={18} aria-hidden="true" className="text-brand-dark" />
        <div>
          <h2 id="cockpit-business-title" className="m-0 font-display text-lg font-extrabold">
            Business summary
          </h2>
          <p className="m-0 mt-1 text-xs text-ink-muted">
            Selected period: {summary.period.dateFrom} – {summary.period.dateTo} UTC
          </p>
        </div>
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((card) => (
          <article
            key={card.label}
            className="min-w-0 rounded-xl border border-border bg-white p-4 shadow-sm"
          >
            <h3 className="m-0 text-sm font-bold text-ink-muted">{card.label}</h3>
            <p className="m-0 mt-3 break-words font-display text-[clamp(1.35rem,2.4vw,1.9rem)] font-extrabold leading-tight tabular-nums text-ink">
              {card.value}
            </p>
            <p className="m-0 mt-2 text-xs leading-5 text-ink-muted">{card.note}</p>
          </article>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <CockpitLink
          destination={cockpitDestination.orders()}
          onNavigate={onNavigate}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-white px-3 text-xs font-extrabold text-ink no-underline hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          View all orders <ArrowRight size={14} aria-hidden="true" />
        </CockpitLink>
        <CockpitLink
          destination={cockpitDestination.buyers()}
          onNavigate={onNavigate}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-white px-3 text-xs font-extrabold text-ink no-underline hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          View buyer accounts <ArrowRight size={14} aria-hidden="true" />
        </CockpitLink>
        <CockpitLink
          destination={cockpitDestination.communications(
            summary.period.dateFrom,
            summary.period.dateTo,
          )}
          onNavigate={onNavigate}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-white px-3 text-xs font-extrabold text-ink no-underline hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          View accepted communications for this period <ArrowRight size={14} aria-hidden="true" />
        </CockpitLink>
      </div>
    </section>
  );
}

export function CockpitBuyerDetailPanel({
  summary,
  onNavigate,
}: {
  summary: CockpitSummary;
  onNavigate: (destination: CockpitDestination, href: string) => void;
}) {
  const recentBuyers = summary.buyers.recent ?? [];
  const statusLabels: Record<string, string> = {
    active: "Active",
    pending: "Pending",
    pending_approval: "Pending approval",
    email_unverified: "Email unverified",
    suspended: "Suspended",
    disabled: "Disabled",
  };
  const currentStatusLinks: Array<[string, number, "active" | "suspended" | "disabled"]> = [
    ["Active", summary.buyers.active, "active"],
    ["Suspended", summary.buyers.suspended, "suspended"],
    ["Disabled", summary.buyers.disabled, "disabled"],
  ];
  return (
    <div className="grid gap-4">
      <p className="m-0 text-xs leading-5 text-ink-muted">Current buyer account totals.</p>
      <div className="grid gap-2 sm:grid-cols-3">
        {currentStatusLinks.map(([label, count, status]) => (
          <CockpitLink
            key={status}
            destination={cockpitDestination.buyers(status)}
            onNavigate={onNavigate}
            className="flex min-h-14 items-center justify-between gap-3 rounded-lg border border-border px-3 text-sm font-bold text-ink no-underline hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            {label}
            <strong className="tabular-nums">{count}</strong>
          </CockpitLink>
        ))}
      </div>
      <p className="m-0 text-sm text-ink">
        Pending accounts: <strong>{summary.buyers.pending}</strong> across pending, pending
        approval, and email unverified.
      </p>
      <p className="m-0 text-sm text-ink">
        Buyers with an order in the selected period (any buyer status and order status):{" "}
        <strong>{summary.buyers.withOrdersDuringPeriod}</strong>
      </p>
      <p className="m-0 text-sm text-ink">
        Active buyers with no order in the selected period:{" "}
        <strong>{summary.buyers.withoutRecentOrder}</strong>
      </p>
      <CockpitLink
        destination={cockpitDestination.buyers()}
        onNavigate={onNavigate}
        className="inline-flex min-h-11 w-fit items-center gap-2 rounded-lg border border-border px-3 text-xs font-extrabold text-ink no-underline hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        View all buyers <ArrowRight size={14} aria-hidden="true" />
      </CockpitLink>
      {recentBuyers.length > 0 && (
        <div className="border-t border-border pt-3">
          <h4 className="m-0 mb-2 text-sm font-bold text-ink">
            Latest buyer registrations · all time
          </h4>
          <ul className="m-0 list-none space-y-2 p-0">
            {recentBuyers.map((buyer, index) => (
              <li
                key={`${buyer.createdAt}-${index}`}
                className="flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <span className="font-bold text-ink">{buyer.business || "Unknown buyer"}</span>
                <span className="text-ink-muted">{statusLabels[buyer.status] ?? buyer.status}</span>
                <time className="text-ink-muted" dateTime={buyer.createdAt}>
                  {new Intl.DateTimeFormat("en-GB", {
                    dateStyle: "medium",
                    timeZone: "UTC",
                  }).format(new Date(buyer.createdAt))}{" "}
                  UTC
                </time>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
