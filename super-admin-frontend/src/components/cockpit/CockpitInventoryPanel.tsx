import { Boxes, ArrowRight } from "lucide-react";
import { useLanguage } from "@alphatrade/shared";
import type { CockpitSummary } from "@/api/superAdmin";

export default function CockpitInventoryPanel({
  summary,
  onNavigate,
}: {
  summary: CockpitSummary;
  onNavigate: (section: string) => void;
}) {
  const { t } = useLanguage();
  const catalog = summary.catalog;
  const cards = [
    [t("cockpitActiveProducts"), catalog.activeProducts],
    [t("cockpitInactiveProducts"), catalog.inactiveProducts],
    [t("cockpitInStock"), catalog.inventoryEnabled ? catalog.inStock : t("notAvailable")],
    [t("cockpitOutOfStock"), catalog.inventoryEnabled ? catalog.outOfStock : t("notAvailable")],
    [t("cockpitLowStock"), catalog.inventoryEnabled ? catalog.lowStock : t("notAvailable")],
  ] as const;
  return (
    <section
      className="rounded-xl border border-border bg-white p-5 shadow-sm"
      aria-labelledby="cockpit-inventory-title"
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Boxes size={18} aria-hidden="true" className="text-brand-dark" />
          <h2 id="cockpit-inventory-title" className="m-0 font-display text-lg font-extrabold">
            {t("cockpitInventoryTitle")}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => onNavigate("database")}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-xs font-extrabold hover:border-brand"
        >
          {t("cockpitViewCatalog")}
          <ArrowRight size={14} aria-hidden="true" />
        </button>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map(([label, value]) => (
          <div key={label} className="rounded-lg border border-border bg-surface-subtle p-3">
            <span className="block text-[11px] font-bold text-ink-muted">{label}</span>
            <strong className="mt-2 block font-display text-xl font-extrabold tabular-nums">
              {value}
            </strong>
          </div>
        ))}
      </div>
      {!catalog.inventoryEnabled && (
        <p className="m-0 mt-4 text-xs text-ink-muted">{t("cockpitInventoryDisabled")}</p>
      )}
    </section>
  );
}
