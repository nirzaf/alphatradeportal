import { useLanguage } from "@alphatrade/shared";
import { getPromotionAggregate } from "@/api/promotions";
import { useSalesQuery } from "@/hooks/useSalesData";

/** Aggregate-only reporting, scoped to the current principal and revision. */
export default function PromotionOutcomesPanel({ revisionId }: { revisionId: string }) {
  const { t } = useLanguage();
  const outcomes = useSalesQuery("promotion-outcomes", revisionId, (signal) =>
    getPromotionAggregate(revisionId, signal),
  );

  if (!outcomes.allowed || outcomes.denied) return null;

  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
      <h3 className="font-bold text-ink">{t("promotionMetricsTitle")}</h3>
      <p className="text-sm text-slate-600">{t("promotionMetricsHint")}</p>
      {outcomes.isPending && <p role="status">{t("loadingPortal")}</p>}
      {outcomes.isError && (
        <div role="alert" className="space-y-2 text-sm text-rose-800">
          <p>{t("promotionMetricsUnavailable")}</p>
          <button
            type="button"
            onClick={() => void outcomes.refetch()}
            className="min-h-11 rounded-lg border border-slate-300 px-3 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            {t("promotionMetricsRetry")}
          </button>
        </div>
      )}
      {!outcomes.isError && outcomes.data && (
        <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-slate-600">{t("promotionMetricsVisitors")}</dt>
            <dd className="text-lg font-bold text-ink">{outcomes.data.observations}</dd>
          </div>
          <div>
            <dt className="text-slate-600">{t("promotionMetricsRegistrations")}</dt>
            <dd className="text-lg font-bold text-ink">{outcomes.data.registrations}</dd>
          </div>
          <div>
            <dt className="text-slate-600">{t("promotionMetricsOrders")}</dt>
            <dd className="text-lg font-bold text-ink">{outcomes.data.orders}</dd>
          </div>
        </dl>
      )}
    </section>
  );
}
