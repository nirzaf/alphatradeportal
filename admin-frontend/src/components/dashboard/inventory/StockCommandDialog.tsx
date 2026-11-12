import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Dialog, useLanguage, type TranslationKey } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import {
  getBalances,
  getLocations,
  receiveStock,
  transferStock,
  type InventoryBalanceRow,
  type InventoryLocation,
  type ReceiptCreate,
  type TransferCreate,
} from "@/api/inventory";
import LocationPicker from "./LocationPicker";
import { button, control, denied, UnitBasis } from "./inventoryUi";

const receiptFieldMessages = {
  location_id: "inventoryReceiptInvalidBin",
  quantity: "inventoryReceiptQuantityInvalid",
  reference: "inventoryReceiptReferenceInvalid",
  reason: "inventoryReceiptReasonInvalid",
} satisfies Record<string, TranslationKey>;
type ReceiptField = keyof typeof receiptFieldMessages;
type ReceiptErrors = Partial<Record<ReceiptField, TranslationKey>>;
const receiptFields = Object.keys(receiptFieldMessages) as ReceiptField[];

type Preview = {
  product: InventoryBalanceRow;
  source?: InventoryBalanceRow;
  destination?: InventoryBalanceRow;
  node: InventoryLocation;
};
export type Intent =
  { mode: "receipt"; body: ReceiptCreate } | { mode: "transfer"; body: TransferCreate };
export type PendingInventoryCommand = {
  intent: Intent;
  row: InventoryBalanceRow;
  preview: Preview;
};
export default function StockCommandDialog({
  context,
  row,
  mode,
  saved,
  onDirtyChange,
  onForbidden,
  onClose,
  onSuccess,
}: {
  context: string;
  row: InventoryBalanceRow;
  mode: "receipt" | "transfer";
  saved?: PendingInventoryCommand;
  onDirtyChange?: (dirty: boolean) => void;
  onForbidden: () => void;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { t, formatNumber } = useLanguage();
  const isReceipt = mode === "receipt";
  const fieldId = useId();
  const client = useQueryClient();
  const draftKey = ["admin", "inventory", context, "pending-command"] as const;
  const [destination, setDestination] = useState<InventoryLocation | null>(
    saved?.preview.node ?? null,
  );
  const [quantity, setQuantity] = useState(saved ? String(saved.intent.body.quantity) : "");
  const [reason, setReason] = useState(saved?.intent.body.reason ?? "");
  const [reference, setReference] = useState(saved?.intent.body.reference ?? "");
  const [nonSellable, setNonSellable] = useState(
    saved
      ? saved.intent.mode === "receipt"
        ? saved.intent.body.non_sellable
        : saved.intent.body.stock_state === "non_sellable"
      : false,
  );
  const [preview, setPreview] = useState<Preview | null>(saved?.preview ?? null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [fieldErrors, setFieldErrors] = useState<ReceiptErrors>({});
  const [uncertain, setUncertain] = useState(Boolean(saved));
  const [discard, setDiscard] = useState(false);
  const sealed = useRef<Intent | null>(saved?.intent ?? null);
  const busy = useRef(false);
  const mounted = useRef(true);
  const controller = useRef<AbortController | null>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const focusTarget = useRef<"preview" | "invalid" | null>(saved ? "preview" : null);
  const dirty = Boolean(
    quantity || reason || reference || destination || pending || sealed.current,
  );
  useEffect(() => {
    onDirtyChange?.(dirty);
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    if (dirty) window.addEventListener("beforeunload", warn);
    return () => {
      onDirtyChange?.(false);
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
    };
  }, []);
  useLayoutEffect(() => {
    if (pending || !focusTarget.current) return;
    const target =
      focusTarget.current === "invalid"
        ? form.current?.querySelector<HTMLElement>('[aria-invalid="true"]:not(:disabled)')
        : previewHeading.current;
    focusTarget.current = null;
    target?.focus();
  }, [fieldErrors, pending, preview]);
  function showFieldErrors(errors: ReceiptErrors) {
    focusTarget.current = "invalid";
    setFieldErrors(errors);
  }
  function change(action: () => void, field?: ReceiptField) {
    if (busy.current || sealed.current) return;
    action();
    setPreview(null);
    setError(null);
    if (field) setFieldErrors((previous) => ({ ...previous, [field]: undefined }));
  }
  async function refreshPreview() {
    if (busy.current || sealed.current) return;
    if (!destination) {
      if (isReceipt) {
        showFieldErrors({ ...fieldErrors, location_id: "inventoryReceiptChooseBin" });
      }
      return;
    }
    if (!isReceipt && destination.id === row.location_id) {
      setError("inventoryTransferSameBin");
      return;
    }
    busy.current = true;
    setPending(true);
    setPreview(null);
    setError(null);
    const abort = new AbortController();
    controller.current = abort;
    try {
      const [productPage, targetPage, sourcePage, locationPage] = await Promise.all([
        getBalances({ product_id: row.product_id, limit: 1 }, abort.signal),
        getBalances(
          { product_id: row.product_id, location_id: destination.id, limit: 1 },
          abort.signal,
        ),
        mode === "transfer" && row.location_id
          ? getBalances(
              { product_id: row.product_id, location_id: row.location_id, limit: 1 },
              abort.signal,
            )
          : Promise.resolve(null),
        getLocations({ parent: destination.id, search: "", page: 1 }, abort.signal).catch(
          (cause: unknown) => {
            if (cause instanceof RequestError && cause.status === 404) return null;
            throw cause;
          },
        ),
      ]);
      if (!mounted.current || abort.signal.aborted) return;
      const product = productPage.rows[0];
      const node = locationPage?.parent;
      const invalidBin =
        !node ||
        node.id !== destination.id ||
        !node.active ||
        node.kind !== "bin" ||
        node.is_system_unallocated;
      if (invalidBin) {
        if (isReceipt) {
          showFieldErrors({ ...fieldErrors, location_id: receiptFieldMessages.location_id });
        } else setError("inventoryTransferInvalidDestination");
        return;
      }
      if (!product) {
        setError("inventoryUnavailable");
        return;
      }
      if (!product.inventory_initialized) {
        setError(
          isReceipt ? "inventoryReceiptInitializeProduct" : "inventoryTransferInitializeProduct",
        );
        return;
      }
      const source = sourcePage?.rows[0];
      if (
        !isReceipt &&
        (!source || source.location_id !== row.location_id || source.balance_version === null)
      ) {
        setError("inventoryTransferMissingSource");
        return;
      }
      setFieldErrors((previous) => ({ ...previous, location_id: undefined }));
      focusTarget.current = "preview";
      setPreview({ product, node, source, destination: targetPage.rows[0] });
    } catch (cause) {
      if (mounted.current && !abort.signal.aborted) {
        if (denied(cause)) onForbidden();
        else setError("inventoryUnavailable");
      }
    } finally {
      busy.current = false;
      if (mounted.current) setPending(false);
    }
  }
  async function submit() {
    if (busy.current) return;
    if (!sealed.current) {
      const count = Number(quantity);
      const invalidQuantity = !Number.isInteger(count) || count <= 0 || count > 2147483647;
      if (isReceipt) {
        const errors: ReceiptErrors = {};
        if (invalidQuantity) errors.quantity = receiptFieldMessages.quantity;
        for (const [field, value, min, max] of [
          ["reference", reference, 1, 120],
          ["reason", reason, 10, 500],
        ] as const) {
          const length = [...value.trim()].length;
          if (value.includes("\0")) errors[field] = "inventoryReceiptInvalidCharacters";
          else if (length < min || length > max) errors[field] = receiptFieldMessages[field];
        }
        if (Object.keys(errors).length) {
          showFieldErrors(errors);
          return;
        }
      }
      if (
        !preview ||
        (!isReceipt &&
          (invalidQuantity ||
            reason.trim().length < 10 ||
            reason.trim().length > 500 ||
            !reference.trim() ||
            reference.trim().length > 120 ||
            [reason, reference].some((value) => value.includes("\0"))))
      ) {
        setError(
          !preview
            ? isReceipt
              ? "inventoryReceiptReviewRequired"
              : "inventoryTransferReviewRequired"
            : "inventoryInvalid",
        );
        return;
      }
      if (mode === "transfer") {
        if (!preview.source) {
          setError("inventoryTransferMissingSource");
          return;
        }
        if (count > (nonSellable ? preview.source.non_sellable : preview.source.available)) {
          setError(
            nonSellable
              ? "inventoryTransferInsufficientNonSellable"
              : "inventoryTransferInsufficientSellable",
          );
          return;
        }
      }
      const base = {
        operation_id: crypto.randomUUID(),
        product_id: row.product_id,
        quantity: count,
        reason: reason.trim(),
        reference: reference.trim(),
        expected_unit_version: preview.product.inventory_unit_version,
      };
      sealed.current =
        mode === "receipt"
          ? {
              mode,
              body: {
                ...base,
                location_id: preview.node.id,
                non_sellable: nonSellable,
                expected_balance_version: preview.destination?.balance_version ?? 0,
              },
            }
          : {
              mode,
              body: {
                ...base,
                from_location_id: row.location_id!,
                to_location_id: preview.node.id,
                stock_state: nonSellable ? "non_sellable" : "sellable",
                expected_from_balance_version: preview.source!.balance_version!,
                expected_to_balance_version: preview.destination?.balance_version ?? 0,
              },
            };
    }
    client.setQueryData<PendingInventoryCommand>(draftKey, {
      intent: sealed.current,
      row,
      preview: preview!,
    });
    busy.current = true;
    setPending(true);
    setError(null);
    setFieldErrors({});
    const abort = new AbortController();
    controller.current = abort;
    const intent = sealed.current;
    try {
      if (intent.mode === "receipt") await receiveStock(intent.body, abort.signal);
      else await transferStock(intent.body, abort.signal);
      if (!mounted.current || abort.signal.aborted) return;
      await Promise.allSettled(
        [["admin", "inventory"], ["admin", "catalog"], ["admin", "product"], ["portal-data"]].map(
          (queryKey) => client.invalidateQueries({ queryKey }),
        ),
      );
      if (mounted.current && !abort.signal.aborted) {
        sealed.current = null;
        client.setQueryData(draftKey, null);
        setUncertain(false);
        onDirtyChange?.(false);
        onSuccess();
      }
    } catch (cause) {
      if (!mounted.current || abort.signal.aborted) return;
      if (denied(cause)) {
        onForbidden();
        return;
      }
      if (
        cause instanceof RequestError &&
        cause.status >= 400 &&
        cause.status < 500 &&
        cause.status !== 408
      ) {
        sealed.current = null;
        client.setQueryData(draftKey, null);
        setPreview(null);
        setUncertain(false);
        if (isReceipt && cause.status === 422) {
          const errors: ReceiptErrors = {};
          for (const entry of cause.fieldErrors) {
            const field = receiptFields.find((name) => name === entry.field);
            if (field) {
              errors[field] =
                entry.code === "INVALID_CHARACTERS"
                  ? "inventoryReceiptInvalidCharacters"
                  : receiptFieldMessages[field];
            }
          }
          if (cause.code?.startsWith("LOCATION_")) {
            errors.location_id = receiptFieldMessages.location_id;
          }
          if (Object.keys(errors).length) {
            showFieldErrors(errors);
            return;
          }
        }
        if (!isReceipt) {
          switch (cause.code) {
            case "INVENTORY_DISABLED":
              setError("inventoryTrackingDisabled");
              break;
            case "INVENTORY_NOT_INITIALIZED":
              setError("inventoryTransferInitializeProduct");
              break;
            case "INSUFFICIENT_FREE_STOCK":
              setError(
                nonSellable
                  ? "inventoryTransferInsufficientNonSellable"
                  : "inventoryTransferInsufficientSellable",
              );
              break;
            case "LOCATION_INVALID":
              setError("inventoryTransferLocationChanged");
              break;
            case "VERSION_CONFLICT":
              setError("inventoryConflict");
              break;
            default:
              setError("inventoryTransferRejected");
          }
          return;
        }
        setError(
          cause.code === "INVENTORY_DISABLED"
            ? "inventoryTrackingDisabled"
            : cause.code === "INVENTORY_NOT_INITIALIZED"
              ? "inventoryReceiptInitializeProduct"
              : cause.code === "INSUFFICIENT_FREE_STOCK"
                ? "inventoryInsufficient"
                : cause.code?.startsWith("LOCATION_")
                  ? "inventoryPreviewInvalid"
                  : cause.status === 409
                    ? "inventoryConflict"
                    : "inventoryReceiptRejected",
        );
      } else {
        setUncertain(true);
        setError("inventoryUnknown");
      }
    } finally {
      busy.current = false;
      if (mounted.current) setPending(false);
    }
  }
  const close = () => {
    if (pending) return;
    if (dirty) setDiscard(true);
    else onClose();
  };
  function fieldAccessibility(field: ReceiptField) {
    return fieldErrors[field]
      ? { "aria-invalid": true, "aria-describedby": `${fieldId}-${field}` }
      : {};
  }
  function fieldMessage(field: ReceiptField) {
    const message = fieldErrors[field];
    return message ? (
      <p id={`${fieldId}-${field}`} role="alert" className="text-sm text-red-700">
        {t(message)}
      </p>
    ) : null;
  }
  return (
    <>
      <Dialog
        title={t(mode === "receipt" ? "inventoryReceipt" : "inventoryTransfer")}
        closeLabel={t("close")}
        onClose={close}
      >
        <form
          ref={form}
          className="min-w-0 space-y-4"
          aria-busy={pending}
          noValidate={isReceipt}
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <h2 className="break-words font-bold">
            {row.product_name} · {row.sku}
          </h2>
          {mode === "transfer" && (
            <p className="break-words text-sm">
              {t("inventorySource")}: {row.location_path.join(" / ")}
            </p>
          )}
          <UnitBasis row={preview?.product ?? row} />
          <fieldset disabled={pending || uncertain} className="min-w-0 space-y-4">
            <LocationPicker
              initial={saved?.preview.node}
              context={context}
              disabled={pending || uncertain}
              onForbidden={onForbidden}
              error={fieldErrors.location_id ? t(fieldErrors.location_id) : undefined}
              onSelect={(node) => change(() => setDestination(node), "location_id")}
            />
            <label className="block text-sm font-semibold">
              {t("inventoryQuantity")}
              <input
                className={`${control} mt-1`}
                type="number"
                min={1}
                max={2147483647}
                step={1}
                required
                value={quantity}
                {...fieldAccessibility("quantity")}
                onChange={(event) => change(() => setQuantity(event.target.value), "quantity")}
              />
            </label>
            {fieldMessage("quantity")}
            <label className="block text-sm font-semibold">
              {t("inventoryStockState")}
              <select
                className={`${control} mt-1`}
                value={nonSellable ? "non_sellable" : "sellable"}
                onChange={(event) =>
                  change(() => setNonSellable(event.target.value === "non_sellable"))
                }
              >
                <option value="sellable">{t("inventorySellable")}</option>
                <option value="non_sellable">{t("inventoryNonSellable")}</option>
              </select>
            </label>
            <label className="block text-sm font-semibold">
              {t("inventoryReference")}
              <input
                className={`${control} mt-1`}
                value={reference}
                maxLength={isReceipt ? undefined : 120}
                required
                {...fieldAccessibility("reference")}
                onChange={(event) => change(() => setReference(event.target.value), "reference")}
              />
            </label>
            {fieldMessage("reference")}
            <label className="block text-sm font-semibold">
              {t("inventoryReason")}
              <textarea
                className={`${control} mt-1`}
                value={reason}
                minLength={isReceipt ? undefined : 10}
                maxLength={isReceipt ? undefined : 500}
                required
                {...fieldAccessibility("reason")}
                onChange={(event) => change(() => setReason(event.target.value), "reason")}
              />
            </label>
            {fieldMessage("reason")}
            <button
              className={button}
              type="button"
              disabled={(!isReceipt && !destination) || pending || uncertain}
              onClick={() => void refreshPreview()}
            >
              {t("inventoryRefreshPreview")}
            </button>
            {destination && !preview && !pending && !error && !fieldErrors.location_id && (
              <p className="text-sm text-slate-600">
                {t(
                  isReceipt ? "inventoryReceiptReviewRequired" : "inventoryTransferReviewRequired",
                )}
              </p>
            )}
          </fieldset>
          {preview && (
            <section
              aria-label={t("inventoryPreview")}
              className="min-w-0 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3"
            >
              <h3
                ref={previewHeading}
                tabIndex={-1}
                className="font-semibold focus-visible:outline-2 focus-visible:outline-brand"
              >
                {t("inventoryPreview")}
              </h3>
              <UnitBasis row={preview.product} />
              <p className="break-words text-sm">{preview.node.path.join(" / ")}</p>
              <p className="text-sm">
                {t("inventoryDestinationVersion", {
                  version: preview.destination?.balance_version ?? 0,
                })}
              </p>
              {preview.source && (
                <p className="text-sm">
                  {t("inventorySourcePreview", {
                    version: preview.source.balance_version!,
                    count: formatNumber(
                      nonSellable ? preview.source.non_sellable : preview.source.available,
                    ),
                  })}
                </p>
              )}
              <p className="text-sm text-slate-600">{t("inventoryPreviewHelp")}</p>
            </section>
          )}
          {error && (
            <p
              role="alert"
              className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"
            >
              {t(error)}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button className={button} type="submit" disabled={pending || (!preview && !uncertain)}>
              {t(uncertain ? "inventoryRetryExact" : "inventoryCommit")}
            </button>
            <button className={button} type="button" disabled={pending} onClick={close}>
              {t("cancel")}
            </button>
          </div>
        </form>
      </Dialog>
      {discard && (
        <Dialog
          title={t("inventoryDiscard")}
          closeLabel={t("close")}
          onClose={() => setDiscard(false)}
        >
          <p className="text-sm">{t(uncertain ? "inventoryUnknown" : "inventoryDiscardHelp")}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button className={button} type="button" onClick={() => setDiscard(false)}>
              {t("cancel")}
            </button>
            <button className={button} type="button" onClick={onClose}>
              {t(uncertain ? "close" : "discardChanges")}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
