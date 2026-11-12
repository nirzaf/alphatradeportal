import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import { useLanguage, type TranslationKey } from "@alphatrade/shared";
import type { InventoryCount } from "@/api/inventory";
import { control, UnitBasis } from "./inventoryUi";

export type CountValues = Record<string, [string, string]>;
type ObservationIssue = { column: 0 | 1; message: TranslationKey };
export type CountRowIssue = ObservationIssue & { productId: string; requestId?: string | null };
const maxQuantity = 2_147_483_647;

export function countNumber(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number <= maxQuantity ? number : null;
}

export function countObservationIssue(
  line: InventoryCount["lines"][number],
  pair: CountValues[string],
): ObservationIssue | undefined {
  if (pair[0] === "" && pair[1] === "" && line.counted_sellable === null) return;
  for (const column of [0, 1] as const) {
    if (pair[column] === "") return { column, message: "inventoryCountObservationRequired" };
    if (countNumber(pair[column]) === null)
      return { column, message: "inventoryCountQuantityInvalid" };
  }
  const sellable = Number(pair[0]);
  if (sellable < line.baseline_reserved)
    return { column: 0, message: "inventoryCountReservedViolation" };
  if (sellable + Number(pair[1]) > maxQuantity)
    return { column: 1, message: "inventoryCountTotalInvalid" };
}

export default function CountReview({
  record,
  values,
  onChange,
  disabled = false,
  issue,
}: {
  record: InventoryCount;
  values?: CountValues;
  onChange?: (product: string, column: 0 | 1, value: string) => void;
  disabled?: boolean;
  issue?: CountRowIssue;
}) {
  const { t, formatNumber } = useLanguage();
  const fieldId = useId();
  const inputs = useRef<(HTMLInputElement | null)[]>([]);
  useEffect(() => {
    if (!issue || disabled) return;
    const row = record.lines.findIndex((line) => line.product_id === issue.productId);
    if (row >= 0) inputs.current[row * 2 + issue.column]?.focus();
  }, [issue, disabled, record.lines]);
  function move(event: KeyboardEvent<HTMLInputElement>, index: number) {
    if (!["Enter", "ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const target =
      index + (event.key === "ArrowUp" || (event.key === "Enter" && event.shiftKey) ? -2 : 2);
    inputs.current[target]?.focus();
  }
  const known = record.lines.filter((line) => {
    const pair = values?.[line.product_id];
    return pair
      ? pair.every((value) => value !== "") &&
          issue?.productId !== line.product_id &&
          !countObservationIssue(line, pair)
      : line.counted_sellable !== null && line.counted_non_sellable !== null;
  }).length;
  return (
    <div className="min-w-0 space-y-3">
      <p role="status" className="text-sm">
        {t("inventoryCountCompleteness", { known, total: record.lines.length })}
      </p>
      <p className="text-sm text-slate-700">{t("inventoryCountQuantityHelp")}</p>
      {record.lines.map((line, index) => {
        const pair = values?.[line.product_id];
        const sellable = pair ? countNumber(pair[0]) : line.counted_sellable;
        const nonSellable = pair ? countNumber(pair[1]) : line.counted_non_sellable;
        const total = sellable !== null && nonSellable !== null ? sellable + nonSellable : null;
        const observations: CountValues[string] | undefined =
          pair ??
          (sellable !== null && nonSellable !== null
            ? [String(sellable), String(nonSellable)]
            : undefined);
        const rowIssue =
          issue?.productId === line.product_id
            ? issue
            : observations?.every((value) => value !== "")
              ? countObservationIssue(line, observations)
              : undefined;
        const errorId = `${fieldId}-${index}`;
        return (
          <fieldset
            key={line.product_id}
            className="min-w-0 space-y-2 rounded-xl border border-slate-200 p-3"
          >
            <legend className="max-w-full break-words text-sm font-semibold">
              {line.sku ?? `#${line.product_id}`} · {line.product_name ?? t("inventoryProductId")}
            </legend>
            <p className="text-sm text-slate-600">{t("inventoryCountCurrentLabels")}</p>
            <UnitBasis row={line} />
            <p className="text-sm">
              {t("inventoryBalanceVersion")}: {line.baseline_version} · {t("inventoryReserved")}:{" "}
              {formatNumber(line.baseline_reserved)} · {t("inventoryPicked")}:{" "}
              {formatNumber(line.baseline_picked)}
            </p>
            <p className="text-sm">
              {t("inventoryCountBaseline", {
                hand: formatNumber(line.baseline_on_hand),
                ns: formatNumber(line.baseline_non_sellable),
              })}
            </p>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              {([0, 1] as const).map((column) => {
                const label = column === 0 ? "inventoryCountSellable" : "inventoryCountNonSellable";
                const invalid = rowIssue?.column === column;
                return (
                  <label className="min-w-0 text-sm font-semibold" key={label}>
                    {t(label)}
                    {onChange && pair ? (
                      <input
                        className={control}
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={10}
                        disabled={disabled}
                        value={pair[column]}
                        aria-invalid={invalid || undefined}
                        aria-describedby={invalid ? errorId : undefined}
                        ref={(node) => {
                          inputs.current[index * 2 + column] = node;
                        }}
                        onKeyDown={(event) => move(event, index * 2 + column)}
                        onChange={(event) => onChange(line.product_id, column, event.target.value)}
                      />
                    ) : (
                      <span className="block py-2 font-normal">
                        {(column === 0 ? sellable : nonSellable) === null
                          ? t("inventoryCountUnknown")
                          : formatNumber((column === 0 ? sellable : nonSellable)!)}
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
            <p className="text-sm">
              {t("inventoryCountVariance", {
                hand:
                  total === null
                    ? t("inventoryCountUnknown")
                    : formatNumber(total - line.baseline_on_hand),
                ns:
                  nonSellable === null
                    ? t("inventoryCountUnknown")
                    : formatNumber(nonSellable - line.baseline_non_sellable),
              })}
            </p>
            {rowIssue && (
              <p id={errorId} role="alert" className="text-sm text-red-900">
                {t(rowIssue.message)}
                {issue?.productId === line.product_id && issue.requestId && (
                  <> {t("readFailureReference", { requestId: issue.requestId })}</>
                )}
              </p>
            )}
          </fieldset>
        );
      })}
    </div>
  );
}
