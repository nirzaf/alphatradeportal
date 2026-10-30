import { useLanguage } from "@alphatrade/shared";
import type { Adjustment } from "@/api/inventory";
import { UnitBasis } from "./inventoryUi";

export default function AdjustmentReview({ lines }: { lines: Adjustment["lines"] }) {
  const { t, formatNumber } = useLanguage();
  return (
    <ul className="space-y-3">
      {lines.map((line) => (
        <li
          key={`${line.product_id}:${line.location_id}`}
          className="min-w-0 rounded-xl border border-slate-200 p-3"
        >
          <p className="break-words text-sm font-semibold">
            {t("inventoryProductId")}: {line.product_id} · {t("inventoryLocationId")}:{" "}
            {line.location_id}
          </p>
          <UnitBasis row={{ ...line, inventory_unit_version: line.expected_unit_version }} />
          <p className="text-sm">
            {t("inventoryBalanceVersion")}: {line.expected_balance_version}
          </p>
          <dl className="mt-2 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
            {(
              [
                [
                  "inventoryOnHand",
                  line.baseline_on_hand,
                  line.delta_on_hand,
                  line.preview_on_hand,
                ],
                [
                  "inventoryNonSellable",
                  line.baseline_non_sellable,
                  line.delta_non_sellable,
                  line.preview_non_sellable,
                ],
              ] as const
            ).map(([label, before, delta, after]) => (
              <div key={label}>
                <dt className="font-semibold">{t(label)}</dt>
                <dd className="break-words tabular-nums">
                  {t("inventoryCorrectionAmounts", {
                    before: formatNumber(before),
                    delta: `${delta > 0 ? "+" : ""}${formatNumber(delta)}`,
                    after: formatNumber(after),
                  })}
                </dd>
              </div>
            ))}
            <div>
              <dt>{t("inventoryReserved")}</dt>
              <dd>{formatNumber(line.baseline_reserved)}</dd>
            </div>
            <div>
              <dt>{t("inventoryPicked")}</dt>
              <dd>{formatNumber(line.baseline_picked)}</dd>
            </div>
            <div>
              <dt>{t("inventoryAvailable")}</dt>
              <dd>{formatNumber(line.preview_available)}</dd>
            </div>
          </dl>
        </li>
      ))}
    </ul>
  );
}
