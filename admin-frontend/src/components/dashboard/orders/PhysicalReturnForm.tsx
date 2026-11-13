import { useEffect, useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Pagination,
  sellingUnitLabel,
  useLanguage,
  type PriceUnit,
  type TranslationKey,
} from "@alphatrade/shared";
import {
  getReturnOptions,
  type PhysicalReturn,
  type ReceivedLine,
  type ReturnCommand,
  type ReturnOption,
} from "@/api/physicalReturns";
import { getBalances, type InventoryLocation } from "@/api/inventory";
import LocationPicker from "../inventory/LocationPicker";
import {
  button,
  canRetainInventoryRead,
  control,
  denied,
  InventoryError,
  UnitBasis,
} from "../inventory/inventoryUi";

export type ReturnFormScope =
  | { action: "authorize" }
  | { action: "receive" | "close" | "cancel"; record: PhysicalReturn }
  | { action: "inspect"; record: PhysicalReturn; receipt: ReceivedLine };
const positive = (value: string) =>
  /^\d+$/.test(value) &&
  Number.isSafeInteger(Number(value)) &&
  Number(value) > 0 &&
  Number(value) <= 2147483647;
const nonnegative = (value: string) => value === "0" || positive(value);
type FormIssue = { message: TranslationKey; field?: string };
export function returnBlocked(code: string | null) {
  return code === "FULFILLMENT_UNKNOWN"
    ? "physicalReturnUnknown"
    : code === "RETURN_UNIT_BASIS_MISMATCH"
      ? "physicalReturnBasisChanged"
      : "physicalReturnNotEligible";
}
export default function PhysicalReturnForm({
  scope,
  orderId,
  context,
  onPrepare,
  onDirtyChange,
  onForbidden,
  productNames = {},
}: {
  productNames?: Record<string, string | null>;
  scope: ReturnFormScope;
  orderId: number;
  context: string;
  onPrepare: (command: ReturnCommand) => void;
  onDirtyChange: (dirty: boolean) => void;
  onForbidden: () => void;
}) {
  const { t, formatNumber } = useLanguage();
  const errorId = useId();
  const [reviewAttempted, setReviewAttempted] = useState(false);
  const focusFrame = useRef<number | undefined>(undefined);
  const form = useRef<HTMLDivElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [quantity, setQuantity] = useState("");
  const [restock, setRestock] = useState("");
  const [writeoff, setWriteoff] = useState("");
  const [waive, setWaive] = useState(false);
  const [location, setLocation] = useState<InventoryLocation | null>(null);
  const [lineId, setLineId] = useState(
    scope.action === "receive"
      ? (scope.record.lines.find((line) => line.received_quantity < line.authorized_quantity)?.id ??
          "")
      : "",
  );
  const [selected, setSelected] = useState<Record<string, { row: ReturnOption; quantity: string }>>(
    {},
  );
  const [page, setPage] = useState(1);
  const heading = useRef<HTMLHeadingElement>(null);
  const options = useQuery({
    queryKey: ["admin", "physicalReturns", context, orderId, "options", page],
    queryFn: ({ signal }) => getReturnOptions(orderId, page, signal),
    enabled: scope.action === "authorize",
    retry: false,
    gcTime: 0,
  });
  const line =
    scope.action === "receive" ? scope.record.lines.find((row) => row.id === lineId) : null;
  const productId = scope.action === "inspect" ? scope.receipt.product_id : line?.product_id;
  const locationId = scope.action === "inspect" ? scope.receipt.location_id : location?.id;
  const stock = useQuery({
    queryKey: [
      "admin",
      "physicalReturns",
      context,
      orderId,
      "stock-preview",
      productId,
      locationId,
    ],
    queryFn: async ({ signal }) => {
      const [product, bin] = await Promise.all([
        getBalances({ product_id: productId, limit: 1 }, signal),
        getBalances({ product_id: productId, location_id: locationId, limit: 1 }, signal),
      ]);
      return { product: product.rows[0], bin: bin.rows[0] };
    },
    enabled: Boolean(productId && locationId),
    retry: false,
    gcTime: 0,
  });
  useEffect(() => {
    heading.current?.focus();
    return () => {
      if (focusFrame.current !== undefined) cancelAnimationFrame(focusFrame.current);
    };
  }, []);
  const accessError = [options.error, stock.error].find(denied);
  useEffect(() => {
    if (accessError) onForbidden();
  }, [accessError, onForbidden]);
  const dirty = Boolean(
    reason ||
    reference ||
    quantity ||
    restock ||
    writeoff ||
    waive ||
    location ||
    Object.keys(selected).length,
  );
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);
  const chosen = Object.values(selected);
  const selectedClaim = chosen[0]?.row.claim_id;
  const totalUnreceived =
    "record" in scope
      ? scope.record.lines.reduce(
          (sum, row) => sum + row.authorized_quantity - row.received_quantity,
          0,
        )
      : 0;
  const basis = scope.action === "inspect" ? scope.receipt : line;
  const sameBasis =
    stock.data?.product?.inventory_initialized &&
    basis &&
    stock.data.product.price_unit === basis.price_unit &&
    stock.data.product.pieces_per_unit === basis.pieces_per_unit &&
    stock.data.product.custom_unit_label === basis.custom_unit_label &&
    stock.data.product.inventory_unit_version === basis.inventory_unit_version;
  function validationIssue(): FormIssue | undefined {
    if (scope.action === "authorize") {
      if (!chosen.length || chosen.length > 100) return { message: "physicalReturnSelectClaims" };
      for (const { row, quantity } of chosen) {
        if (!positive(quantity) || Number(quantity) > row.maximum_quantity) {
          return {
            field: `claim-${row.claim_item_id}`,
            message: "physicalReturnQuantityInvalid",
          };
        }
      }
    }
    if (scope.action === "receive") {
      if (!line) return { field: "return-line", message: "physicalReturnSelectLine" };
      if (!location) return { field: "return-bin", message: "physicalReturnChooseBin" };
      if (
        !positive(quantity) ||
        Number(quantity) > line.authorized_quantity - line.received_quantity
      )
        return { field: "quantity", message: "physicalReturnQuantityInvalid" };
      if (reference.includes("\0"))
        return { field: "reference", message: "inventoryReceiptInvalidCharacters" };
      const length = [...reference.trim()].length;
      if (length < 1 || length > 120)
        return { field: "reference", message: "inventoryReceiptReferenceInvalid" };
    }
    if (scope.action === "inspect") {
      if (!nonnegative(restock))
        return { field: "restock", message: "inventoryCountQuantityInvalid" };
      if (!nonnegative(writeoff))
        return { field: "writeoff", message: "inventoryCountQuantityInvalid" };
      const total = Number(restock) + Number(writeoff);
      if (total === 0 || total > scope.receipt.quantity - scope.receipt.disposed_quantity)
        return { field: "restock", message: "physicalReturnDispositionLimit" };
      if (stock.isSuccess && (stock.data.bin?.non_sellable ?? 0) < total)
        return { message: "physicalReturnQuarantineLimit" };
    }
    if (scope.action === "receive" || scope.action === "inspect") {
      if (!stock.isSuccess || stock.isFetching) return { message: "physicalReturnBalanceRequired" };
      if (!sameBasis) return { message: "physicalReturnBasisChanged" };
    }
    if (scope.action === "close") {
      if (scope.record.lines.some((row) => row.disposed_quantity !== row.received_quantity))
        return { message: "physicalReturnNotInspected" };
      if (totalUnreceived > 0 && !waive)
        return { field: "waiver", message: "physicalReturnWaiverRequired" };
    }
    if (scope.action === "cancel" && scope.record.lines.some((row) => row.received_quantity > 0))
      return { message: "physicalReturnCancelBlocked" };
    if (reason.includes("\0"))
      return { field: "reason", message: "inventoryReceiptInvalidCharacters" };
    const reasonLength = [...reason.trim()].length;
    if (reasonLength < 10 || reasonLength > 500)
      return { field: "reason", message: "inventoryReceiptReasonInvalid" };
  }
  const issue = validationIssue();
  const visibleIssue = reviewAttempted ? issue : undefined;
  function fieldFeedback(field: string) {
    return visibleIssue?.field === field
      ? { "aria-invalid": true, "aria-describedby": errorId }
      : {};
  }
  function prepare() {
    if (issue) {
      setReviewAttempted(true);
      if (focusFrame.current !== undefined) cancelAnimationFrame(focusFrame.current);
      focusFrame.current = requestAnimationFrame(() => {
        const field = issue.field;
        const target =
          field === "return-bin"
            ? form.current?.querySelector<HTMLElement>(
                "[data-return-bin] select:not(:disabled), [data-return-bin] button:not(:disabled)",
              )
            : field
              ? Array.from(form.current?.querySelectorAll<HTMLElement>("[name]") ?? []).find(
                  (element) => element.getAttribute("name") === field,
                )
              : undefined;
        (target ?? feedback.current)?.focus();
      });
      return;
    }
    const base = { operation_id: crypto.randomUUID(), reason: reason.trim() };
    if (scope.action === "authorize")
      onPrepare({
        action: "authorize",
        target: orderId,
        body: {
          ...base,
          claim_id: selectedClaim!,
          lines: chosen.map((item) => ({
            claim_item_id: item.row.claim_item_id,
            quantity: Number(item.quantity),
          })),
        },
      });
    else if (scope.action === "receive" && line && location)
      onPrepare({
        action: "receive",
        target: scope.record.id,
        body: {
          ...base,
          expected_version: scope.record.version,
          reference: reference.trim(),
          lines: [
            {
              return_line_id: line.id,
              location_id: location.id,
              quantity: Number(quantity),
              expected_balance_version: stock.data?.bin?.balance_version ?? 0,
            },
          ],
        },
      });
    else if (scope.action === "inspect")
      onPrepare({
        action: "inspect",
        target: scope.record.id,
        body: {
          ...base,
          expected_version: scope.record.version,
          receipt_line_id: scope.receipt.id,
          restock_quantity: Number(restock),
          write_off_quantity: Number(writeoff),
          expected_balance_version: stock.data?.bin?.balance_version ?? 0,
        },
      });
    else if (scope.action === "close")
      onPrepare({
        action: "close",
        target: scope.record.id,
        body: { ...base, expected_version: scope.record.version, waive_unreceived: waive },
      });
    else if (scope.action === "cancel")
      onPrepare({
        action: "cancel",
        target: scope.record.id,
        body: { ...base, expected_version: scope.record.version },
      });
  }
  if (accessError) return <InventoryError error={accessError} />;
  const optionsData = canRetainInventoryRead(options.error) ? options.data : undefined;
  const stockData = canRetainInventoryRead(stock.error) ? stock.data : undefined;
  return (
    <div ref={form} className="min-w-0 space-y-3 rounded-xl border border-slate-300 p-3">
      <h4 ref={heading} tabIndex={-1} className="font-semibold">
        {t(actionLabel[scope.action])}
      </h4>
      {"record" in scope && (
        <p>{t("physicalReturnVersion", { id: scope.record.id, version: scope.record.version })}</p>
      )}
      {scope.action === "authorize" && (
        <>
          <p className="text-sm">{t("physicalReturnClaimHelp")}</p>
          <InventoryError error={options.error} stale={Boolean(optionsData)} />
          {options.isError && (
            <button
              className={button}
              type="button"
              disabled={options.isFetching}
              onClick={() => void options.refetch()}
            >
              {t("retry")}
            </button>
          )}
          {options.isPending && <p role="status">{t("loading")}</p>}
          {optionsData?.rows.map((row) => (
            <div
              className="space-y-2 rounded-xl border border-slate-200 p-3"
              key={row.claim_item_id}
            >
              <label className="flex min-h-11 items-start gap-3 text-sm">
                <input
                  className="mt-1 size-5"
                  type="checkbox"
                  checked={Boolean(selected[row.claim_item_id])}
                  disabled={Boolean(
                    row.blocked_code || (selectedClaim && selectedClaim !== row.claim_id),
                  )}
                  onChange={(event) =>
                    setSelected((current) => {
                      const next = { ...current };
                      if (event.target.checked) next[row.claim_item_id] = { row, quantity: "" };
                      else delete next[row.claim_item_id];
                      return next;
                    })
                  }
                />
                <span className="min-w-0 break-words">
                  {t("physicalReturnClaim", { id: row.claim_id })} ·{" "}
                  {row.product_name ?? `#${row.product_id}`} ·{" "}
                  {t("physicalReturnMaximum", { count: formatNumber(row.maximum_quantity) })}
                </span>
              </label>
              {row.price_unit && row.pieces_per_unit && (
                <p className="text-sm">
                  {sellingUnitLabel(
                    row.price_unit as PriceUnit,
                    row.pieces_per_unit,
                    row.custom_unit_label,
                    t,
                    formatNumber,
                  )}
                </p>
              )}
              {row.blocked_code && <p className="text-sm">{t(returnBlocked(row.blocked_code))}</p>}
              {selected[row.claim_item_id] && (
                <label className="block text-sm">
                  {t("physicalReturnAuthorizeQuantity")}
                  <input
                    className={control}
                    name={`claim-${row.claim_item_id}`}
                    inputMode="numeric"
                    maxLength={10}
                    value={selected[row.claim_item_id].quantity}
                    {...fieldFeedback(`claim-${row.claim_item_id}`)}
                    onChange={(event) =>
                      setSelected((current) => ({
                        ...current,
                        [row.claim_item_id]: { row, quantity: event.target.value },
                      }))
                    }
                  />
                </label>
              )}
            </div>
          ))}
          {!options.isError && optionsData?.rows.length === 0 && (
            <p>{t("physicalReturnNoClaims")}</p>
          )}
          {optionsData && (
            <Pagination
              page={page}
              pageSize={optionsData.limit}
              totalCount={optionsData.total_count}
              disabled={options.isFetching}
              onPageChange={setPage}
            />
          )}
          {chosen.length > 0 && (
            <p role="status">
              {t("physicalReturnSelected", { count: chosen.length, id: selectedClaim ?? "" })}
            </p>
          )}
        </>
      )}
      {scope.action === "receive" && (
        <>
          <label className="block text-sm">
            {t("physicalReturnLine")}
            <select
              className={control}
              name="return-line"
              value={lineId}
              {...fieldFeedback("return-line")}
              onChange={(event) => {
                setLineId(event.target.value);
                setQuantity("");
              }}
            >
              {scope.record.lines
                .filter((row) => row.received_quantity < row.authorized_quantity)
                .map((row) => (
                  <option key={row.id} value={row.id}>
                    {productNames[row.product_id] ?? `#${row.product_id}`} ·{" "}
                    {row.authorized_quantity - row.received_quantity}
                  </option>
                ))}
            </select>
          </label>
          {line && <UnitBasis row={line} />}
          <div data-return-bin>
            <LocationPicker
              context={context}
              disabled={false}
              onSelect={setLocation}
              onForbidden={onForbidden}
              error={visibleIssue?.field === "return-bin" ? t(visibleIssue.message) : undefined}
            />
          </div>
          <label className="block text-sm">
            {t("physicalReturnReceiveQuantity")}
            <input
              className={control}
              name="quantity"
              inputMode="numeric"
              maxLength={10}
              value={quantity}
              {...fieldFeedback("quantity")}
              onChange={(event) => setQuantity(event.target.value)}
            />
          </label>
          <label className="block text-sm">
            {t("physicalReturnReference")}
            <input
              className={control}
              name="reference"
              maxLength={120}
              value={reference}
              {...fieldFeedback("reference")}
              onChange={(event) => setReference(event.target.value)}
            />
          </label>
          <p className="text-sm">{t("physicalReturnQuarantine")}</p>
        </>
      )}
      {scope.action === "inspect" && (
        <>
          <UnitBasis row={scope.receipt} />
          <p>
            {t("physicalReturnReceiptRemaining", {
              id: scope.receipt.receipt_id,
              count: scope.receipt.quantity - scope.receipt.disposed_quantity,
            })}
          </p>
          <p className="text-sm">{t("physicalReturnIndependent")}</p>
          <label className="block text-sm">
            {t("physicalReturnRestockQuantity")}
            <input
              className={control}
              name="restock"
              inputMode="numeric"
              maxLength={10}
              value={restock}
              {...fieldFeedback("restock")}
              onChange={(event) => setRestock(event.target.value)}
            />
          </label>
          <label className="block text-sm">
            {t("physicalReturnWriteOffQuantity")}
            <input
              className={control}
              name="writeoff"
              inputMode="numeric"
              maxLength={10}
              value={writeoff}
              {...fieldFeedback("writeoff")}
              onChange={(event) => setWriteoff(event.target.value)}
            />
          </label>
        </>
      )}
      {(scope.action === "receive" || scope.action === "inspect") && (
        <>
          <InventoryError error={stock.error} stale={Boolean(stockData)} />
          {stock.isFetching && <p role="status">{t("loading")}</p>}
          {stock.isSuccess && !sameBasis && <p role="alert">{t("physicalReturnBasisChanged")}</p>}
          {stockData && (
            <p className="text-sm">
              {t("inventoryBalanceVersion")}: {stockData.bin?.balance_version ?? 0} ·{" "}
              {t("inventoryNonSellable")}: {stockData.bin?.non_sellable ?? 0}
            </p>
          )}
          {stock.isError && (
            <button className={button} type="button" onClick={() => void stock.refetch()}>
              {t("retry")}
            </button>
          )}
        </>
      )}
      {scope.action === "close" && totalUnreceived > 0 && (
        <label className="flex min-h-11 items-start gap-3 text-sm">
          <input
            className="mt-1 size-5"
            type="checkbox"
            name="waiver"
            checked={waive}
            {...fieldFeedback("waiver")}
            onChange={(event) => setWaive(event.target.checked)}
          />
          <span>{t("physicalReturnWaive", { count: totalUnreceived })}</span>
        </label>
      )}
      <label className="block text-sm">
        {t("physicalReturnReason")}
        <textarea
          className={control}
          name="reason"
          rows={3}
          maxLength={500}
          value={reason}
          {...fieldFeedback("reason")}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
      {visibleIssue && (
        <p
          id={errorId}
          ref={feedback}
          tabIndex={-1}
          role="alert"
          className={visibleIssue.field === "return-bin" ? "sr-only" : "text-sm text-red-900"}
        >
          {t(visibleIssue.message)}
        </p>
      )}
      <button
        className={button}
        type="button"
        disabled={Boolean(locationId && stock.isFetching)}
        onClick={prepare}
      >
        {t("physicalReturnReview")}
      </button>
    </div>
  );
}
export const actionLabel = {
  authorize: "physicalReturnAuthorize",
  receive: "physicalReturnReceive",
  inspect: "physicalReturnInspect",
  close: "physicalReturnClose",
  cancel: "physicalReturnCancel",
} as const;
