import {
  useLanguage,
  sellingUnitLabel,
  type PriceUnit,
  type TranslationKey,
} from "@alphatrade/shared";
import { RequestError, resolveErrorPresentation } from "@alphatrade/shared/api";
import type { InventoryBalanceRow } from "@/api/inventory";

export const control =
  "min-h-11 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-ink focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-60";
export const button =
  "min-h-11 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-ink focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-50";
export const denied = (error: unknown) =>
  error instanceof RequestError && [401, 403].includes(error.status);
export const reasonKeys = {
  audit_correction: "inventoryCorrectionAudit",
  damage: "inventoryCorrectionDamage",
  restock: "inventoryCorrectionRestock",
  write_off: "inventoryCorrectionWriteOff",
  other: "inventoryCorrectionOther",
} as const;
export const kinds = {
  opening: "inventoryKindOpening",
  receipt: "inventoryReceipt",
  transfer: "inventoryTransfer",
  reserve: "inventoryKindReserve",
  release: "inventoryKindRelease",
  pick: "inventoryKindPick",
  unpick: "inventoryKindUnpick",
  relocate: "inventoryKindRelocate",
  dispatch: "inventoryKindDispatch",
  adjustment: "inventoryKindAdjustment",
  count_reconcile: "inventoryKindCount",
  return_receive: "inventoryKindReturn",
  return_restock: "inventoryKindRestock",
  return_write_off: "inventoryKindWriteOff",
  adjustment_decision: "inventoryKindAdjustmentDecision",
  count_decision: "inventoryKindCountDecision",
} as const satisfies Record<string, TranslationKey>;
export function canRetainInventoryRead(error: unknown) {
  return (
    !(error instanceof RequestError) ||
    error.status < 400 ||
    error.status >= 500 ||
    error.status === 408 ||
    error.status === 429
  );
}

export function InventoryError({
  error,
  stale = false,
  fallback = "inventoryUnavailable",
}: {
  error: unknown;
  stale?: boolean;
  fallback?: TranslationKey;
}) {
  const { language, t } = useLanguage();
  if (!error) return null;
  const presentation = resolveErrorPresentation(error, {
    language,
    operation: "read",
    fallback:
      error instanceof RequestError && error.status === 404 ? "inventoryReadNotFound" : fallback,
    validationFallback: "inventoryReadInvalid",
  });
  const retained = stale && canRetainInventoryRead(error);
  return (
    <p
      role={retained ? "status" : "alert"}
      className={`break-words rounded-xl border p-3 text-sm ${
        retained
          ? "border-amber-300 bg-amber-50 text-amber-950"
          : "border-red-200 bg-red-50 text-red-900"
      }`}
    >
      {retained ? t("inventoryStale") : denied(error) ? t("accessForbidden") : presentation.message}
      {presentation.requestId && (
        <> {t("readFailureReference", { requestId: presentation.requestId })}</>
      )}
    </p>
  );
}
export function UnitBasis({
  row,
}: {
  row: Pick<
    InventoryBalanceRow,
    "price_unit" | "pieces_per_unit" | "custom_unit_label" | "inventory_unit_version"
  >;
}) {
  const { t, formatNumber } = useLanguage();
  return (
    <p className="text-sm text-slate-600">
      {t("inventoryUnitBasis", {
        unit:
          sellingUnitLabel(
            row.price_unit as PriceUnit,
            row.pieces_per_unit,
            row.custom_unit_label,
            t,
            formatNumber,
          ) ?? row.price_unit,
        count: formatNumber(row.pieces_per_unit),
        version: row.inventory_unit_version,
      })}
    </p>
  );
}
