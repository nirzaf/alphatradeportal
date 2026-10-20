import { ArrowRight, Boxes } from "lucide-react";
import type { CockpitSummary } from "@/api/superAdmin";
import { CockpitLink, cockpitDestination, type CockpitDestination } from "./navigation";

export default function CockpitInventoryPanel({
  summary,
  onNavigate,
}: {
  summary: CockpitSummary;
  onNavigate: (destination: CockpitDestination, href: string) => void;
}) {
  const catalog = summary.catalog;
  const productCounts = [
    ["Active products", catalog.activeProducts],
    ["Inactive products", catalog.inactiveProducts],
  ] as const;
  const stockCounts = [
    ["In stock", catalog.inStock],
    ["Out of stock", catalog.outOfStock],
    ["Low stock", catalog.lowStock],
  ] as const;
  return (
    <section aria-labelledby="cockpit-inventory-title" className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Boxes size={18} aria-hidden="true" className="text-brand-dark" />
          <div>
            <h3 id="cockpit-inventory-title" className="m-0 font-display text-base font-extrabold">
              Inventory
            </h3>
            <p className="m-0 mt-1 text-xs text-ink-muted">Current product and stock snapshot.</p>
          </div>
        </div>
        <CockpitLink
          destination={cockpitDestination.products()}
          onNavigate={onNavigate}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-xs font-extrabold text-ink no-underline hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          View products <ArrowRight size={14} aria-hidden="true" />
        </CockpitLink>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {productCounts.map(([label, value]) => (
          <Metric key={label} label={label} value={value} />
        ))}
      </div>
      {catalog.inventoryEnabled ? (
        <div className="grid gap-3 sm:grid-cols-3">
          {stockCounts.map(([label, value]) => (
            <Metric key={label} label={label} value={value} />
          ))}
        </div>
      ) : (
        <p className="m-0 rounded-lg bg-surface-subtle p-3 text-sm text-ink-muted">
          Inventory tracking is disabled. Stock counts are not available.
        </p>
      )}
    </section>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-border bg-white p-3">
      <span className="block text-xs font-bold text-ink-muted">{label}</span>
      <strong className="mt-2 block font-display text-xl font-extrabold tabular-nums">
        {value.toLocaleString("en-LK")}
      </strong>
    </div>
  );
}
