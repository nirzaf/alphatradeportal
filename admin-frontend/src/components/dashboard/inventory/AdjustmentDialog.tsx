import { useEffect, useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Dialog, useLanguage, type TranslationKey } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import {
  proposeAdjustment,
  decideAdjustment,
  cancelAdjustment,
  type Adjustment,
  type AdjustmentCreate,
  type AdjustmentDecision,
  type AdjustmentCancel,
  type InventoryBalanceRow,
} from "@/api/inventory";
import { button, control, denied, reasonKeys } from "./inventoryUi";
import AdjustmentReview from "./AdjustmentReview";

export type AdjustmentAction = "propose" | "apply" | "reject" | "cancel";
export type AdjustmentIntent =
  | { action: "propose"; body: AdjustmentCreate; lines: Adjustment["lines"] }
  | { action: "apply" | "reject"; id: string; body: AdjustmentDecision; lines: Adjustment["lines"] }
  | { action: "cancel"; id: string; body: AdjustmentCancel; lines: Adjustment["lines"] };
export const actionKeys = {
  propose: "inventoryProposeCorrection",
  apply: "inventoryApplyCorrection",
  reject: "inventoryRejectCorrection",
  cancel: "inventoryCancelCorrection",
} as const;

type AdjustmentField = "reason" | "reason_code" | "delta_on_hand" | "delta_non_sellable";
type AdjustmentIssue = {
  message: TranslationKey;
  field?: AdjustmentField;
  row?: number;
  requestId?: string | null;
  refresh?: boolean;
};
const maxQuantity = 2_147_483_647;

function rejection(cause: RequestError, action: AdjustmentAction): AdjustmentIssue {
  const requestId = cause.requestId;
  const refresh = { refresh: true, requestId };
  const row = cause.details?.row;
  const issueRow =
    typeof row === "number" && Number.isInteger(row) && row >= 1 && row <= 100 ? row : undefined;
  for (const { field, code, row } of cause.fieldErrors) {
    if (field === "reason") {
      return {
        field,
        message:
          code === "INVALID_CHARACTERS"
            ? "inventoryReceiptInvalidCharacters"
            : "inventoryReceiptReasonInvalid",
        requestId,
      };
    }
    if (action === "propose") {
      if (field === "reason_code")
        return { field, message: "inventoryAdjustmentReasonCodeInvalid", requestId };
      if (field === "delta_on_hand" || field === "delta_non_sellable")
        return { field, message: "inventoryAdjustmentSignedInvalid", requestId };
      if (field === "location_id")
        return { ...refresh, message: "inventoryAdjustmentLocationInvalid", row };
      if (field === "lines" || field === "product_id")
        return { ...refresh, message: "inventoryAdjustmentBalanceRequired", row };
    }
    if (field === "expected_version" || field === "expected_balance_version")
      return { ...refresh, message: "inventoryAdjustmentVersionChanged", row };
  }
  switch (cause.code) {
    case "SELF_APPROVAL_FORBIDDEN":
      return { ...refresh, message: "inventoryAdjustmentIndependentReviewer" };
    case "ADJUSTMENT_TERMINAL":
      return { ...refresh, message: "inventoryAdjustmentAlreadyDecided" };
    case "ADJUSTMENT_BASELINE_CHANGED":
      return { ...refresh, message: "inventoryAdjustmentBaselineChanged", row: issueRow };
    case "VERSION_CONFLICT":
      return { ...refresh, message: "inventoryAdjustmentVersionChanged", row: issueRow };
    case "INVENTORY_DISABLED":
      return { ...refresh, message: "inventoryTrackingDisabled" };
    case "INVENTORY_NOT_INITIALIZED":
      return { ...refresh, message: "inventoryAdjustmentInitialize" };
    case "LOCATION_INVALID":
      return { ...refresh, message: "inventoryAdjustmentLocationInvalid" };
    case "PRODUCT_INACTIVE":
    case "RESOURCE_NOT_FOUND":
      return {
        ...refresh,
        message:
          action === "propose" ? "inventoryAdjustmentBalanceRequired" : "inventoryReadNotFound",
      };
    case "INVENTORY_CONSERVATION_VIOLATION":
    case "INVENTORY_TOTAL_RANGE":
      return action === "propose"
        ? { message: "inventoryAdjustmentQuantityLimit", row: issueRow, requestId }
        : { ...refresh, message: "inventoryAdjustmentBaselineChanged", row: issueRow };
    case "INPUT_INVALID":
      if (issueRow && action === "propose") {
        return { message: "inventorySignedHelp", row: issueRow, requestId };
      }
      break;
  }
  return { ...refresh, message: "inventoryCorrectionConflict", row: issueRow };
}

export default function AdjustmentDialog({
  context,
  action,
  row,
  record,
  saved,
  onClose,
  onSuccess,
  onForbidden,
  onDirtyChange,
}: {
  context: string;
  action: AdjustmentAction;
  row?: InventoryBalanceRow;
  record?: Adjustment;
  saved?: AdjustmentIntent;
  onClose: () => void;
  onSuccess: (result: Adjustment) => void;
  onForbidden: () => void;
  onDirtyChange?: (value: boolean) => void;
}) {
  const { t } = useLanguage();
  const client = useQueryClient();
  const errorId = useId();
  const key = ["admin", "inventory", context, "pending-adjustment"] as const;
  const [reason, setReason] = useState(saved?.body.reason ?? "");
  const [reasonCode, setReasonCode] = useState<AdjustmentCreate["reason_code"]>(
    saved?.action === "propose" ? saved.body.reason_code : "audit_correction",
  );
  const [hand, setHand] = useState(
    saved?.action === "propose" ? String(saved.body.lines[0].delta_on_hand) : "",
  );
  const [nonSellable, setNonSellable] = useState(
    saved?.action === "propose" ? String(saved.body.lines[0].delta_non_sellable) : "0",
  );
  const [reviewed, setReviewed] = useState(Boolean(saved));
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(Boolean(saved));
  const [discard, setDiscard] = useState(false);
  const [error, setError] = useState<AdjustmentIssue>();
  const blocked = Boolean(error?.refresh);
  const sealed = useRef<AdjustmentIntent | null>(saved ?? null);
  const busy = useRef(false);
  const mounted = useRef(true);
  const controller = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const form = useRef<HTMLDivElement>(null);
  const dirty = Boolean(reason || hand || pending || sealed.current);
  useEffect(() => {
    onDirtyChange?.(dirty);
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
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
  useEffect(() => {
    if (reviewed) heading.current?.focus();
  }, [reviewed]);
  useEffect(() => {
    if (!error || pending) return;
    if (error.field) form.current?.querySelector<HTMLElement>(`[name="${error.field}"]`)?.focus();
    else errorRef.current?.focus();
  }, [error, pending]);
  const deltaHand = Number(hand),
    deltaNs = Number(nonSellable);
  const localLines: Adjustment["lines"] =
    row && row.location_id && row.picked !== null
      ? [
          {
            product_id: row.product_id,
            location_id: row.location_id,
            delta_on_hand: deltaHand,
            delta_non_sellable: deltaNs,
            expected_balance_version: row.balance_version ?? 0,
            expected_unit_version: row.inventory_unit_version,
            baseline_on_hand: row.on_hand,
            baseline_reserved: row.reserved,
            baseline_non_sellable: row.non_sellable,
            baseline_picked: row.picked,
            preview_on_hand: row.on_hand + deltaHand,
            preview_non_sellable: row.non_sellable + deltaNs,
            preview_available: row.on_hand + deltaHand - row.reserved - row.non_sellable - deltaNs,
            price_unit: row.price_unit,
            pieces_per_unit: row.pieces_per_unit,
            custom_unit_label: row.custom_unit_label,
          },
        ]
      : [];
  const lines = saved?.lines ?? (action === "propose" ? localLines : (record?.lines ?? []));
  function validationIssue(): AdjustmentIssue | undefined {
    if (reason.includes("\0"))
      return { field: "reason", message: "inventoryReceiptInvalidCharacters" };
    const length = [...reason.trim()].length;
    if (length < 10 || length > 500)
      return { field: "reason", message: "inventoryReceiptReasonInvalid" };
    if (action !== "propose")
      return record?.status === "submitted"
        ? undefined
        : {
            message: "inventoryAdjustmentAlreadyDecided",
            refresh: true,
          };
    const line = lines[0];
    if (!line || !row || row.location_is_system_unallocated)
      return { message: "inventoryAdjustmentBalanceRequired", refresh: true };
    if (!row.inventory_initialized)
      return { message: "inventoryAdjustmentInitialize", refresh: true };
    for (const [field, value] of [
      ["delta_on_hand", hand],
      ["delta_non_sellable", nonSellable],
    ] as const) {
      if (!/^-?\d+$/.test(value) || Math.abs(Number(value)) > maxQuantity)
        return { field, message: "inventoryAdjustmentSignedInvalid" };
    }
    if (deltaHand === 0 && deltaNs === 0)
      return { field: "delta_on_hand", message: "inventoryAdjustmentNonZero" };
    if (reasonCode === "restock" && (deltaHand !== 0 || deltaNs >= 0))
      return {
        field: deltaHand !== 0 ? "delta_on_hand" : "delta_non_sellable",
        message: "inventorySignedHelp",
      };
    if (reasonCode === "write_off" && (deltaHand >= 0 || deltaHand !== deltaNs))
      return {
        field: deltaHand >= 0 ? "delta_on_hand" : "delta_non_sellable",
        message: "inventorySignedHelp",
      };
    if (line.preview_on_hand < 0 || line.preview_on_hand > maxQuantity)
      return { field: "delta_on_hand", message: "inventoryAdjustmentQuantityLimit" };
    if (line.preview_non_sellable < 0 || line.preview_non_sellable > maxQuantity)
      return { field: "delta_non_sellable", message: "inventoryAdjustmentQuantityLimit" };
    if (line.preview_available < 0)
      return {
        field: deltaHand < 0 ? "delta_on_hand" : "delta_non_sellable",
        message: "inventoryAdjustmentQuantityLimit",
      };
  }
  async function submit() {
    if (busy.current || blocked) return;
    if (!sealed.current) {
      const issue = validationIssue();
      if (!reviewed || issue) {
        setReviewed(false);
        setError(issue);
        return;
      }
      const common = { operation_id: crypto.randomUUID(), reason: reason.trim() };
      sealed.current =
        action === "propose"
          ? {
              action,
              body: {
                ...common,
                reason_code: reasonCode,
                lines: localLines.map((line) => ({
                  product_id: line.product_id,
                  location_id: line.location_id,
                  delta_on_hand: line.delta_on_hand,
                  delta_non_sellable: line.delta_non_sellable,
                  expected_balance_version: line.expected_balance_version,
                })),
              },
              lines,
            }
          : action === "cancel"
            ? {
                action,
                id: record!.id,
                body: { ...common, expected_version: record!.version },
                lines,
              }
            : {
                action,
                id: record!.id,
                body: { ...common, expected_version: record!.version, decision: action },
                lines,
              };
      client.setQueryData(key, sealed.current);
    }
    const intent = sealed.current;
    busy.current = true;
    setPending(true);
    setError(undefined);
    const abort = new AbortController();
    controller.current = abort;
    try {
      const result =
        intent.action === "propose"
          ? await proposeAdjustment(intent.body, abort.signal)
          : intent.action === "cancel"
            ? await cancelAdjustment(intent.id, intent.body, abort.signal)
            : await decideAdjustment(intent.id, intent.body, abort.signal);
      if (!mounted.current || abort.signal.aborted) return;
      sealed.current = null;
      client.setQueryData(key, null);
      setUncertain(false);
      onDirtyChange?.(false);
      void client.invalidateQueries({ queryKey: ["admin", "inventory", context] });
      onSuccess(result);
    } catch (cause) {
      if (!mounted.current || abort.signal.aborted) return;
      if (denied(cause)) {
        client.removeQueries({ queryKey: key });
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
        client.setQueryData(key, null);
        setUncertain(false);
        setReviewed(false);
        const issue = rejection(cause, action);
        setError(saved ? { ...issue, field: undefined, refresh: true } : issue);
      } else {
        setUncertain(true);
        setError({
          message: "inventoryUnknown",
          requestId: cause instanceof RequestError ? cause.requestId : null,
        });
      }
    } finally {
      busy.current = false;
      if (mounted.current) setPending(false);
    }
  }
  function close() {
    if (busy.current) return;
    if (dirty && !sealed.current && !blocked) setDiscard(true);
    else onClose();
  }
  const editable = !pending && !sealed.current && !blocked;
  function edit() {
    setError(undefined);
    setReviewed(false);
  }
  function accessibility(field: AdjustmentField) {
    return error?.field === field ? { "aria-invalid": true, "aria-describedby": errorId } : {};
  }
  function errorMessage(field?: AdjustmentField) {
    if (!error || error.field !== field) return null;
    return (
      <p
        id={errorId}
        ref={field ? undefined : errorRef}
        tabIndex={field ? undefined : -1}
        role={field ? undefined : "alert"}
        className="break-words rounded-xl bg-amber-50 p-3 text-sm text-amber-950"
      >
        {typeof error.row === "number" &&
        Number.isInteger(error.row) &&
        error.row >= 1 &&
        error.row <= 100
          ? t("inventoryAdjustmentLineError", { row: error.row, message: t(error.message) })
          : t(error.message)}
        {error.requestId && <> {t("readFailureReference", { requestId: error.requestId })}</>}
      </p>
    );
  }
  return (
    <Dialog closeLabel={t("close")} onClose={close} title={t(actionKeys[action])}>
      <div ref={form} className="min-w-0 space-y-4">
        {action === "propose" && (
          <p className="text-sm text-slate-700">{t("inventoryProposalOnly")}</p>
        )}
        {action === "propose" && (
          <>
            <label className="block text-sm font-semibold">
              {t("inventoryCorrectionReasonCode")}
              <select
                className={control}
                name="reason_code"
                value={reasonCode}
                disabled={!editable}
                {...accessibility("reason_code")}
                onChange={(event) => {
                  setReasonCode(event.target.value as AdjustmentCreate["reason_code"]);
                  edit();
                }}
              >
                {Object.entries(reasonKeys).map(([value, key]) => (
                  <option key={value} value={value}>
                    {t(key)}
                  </option>
                ))}
              </select>
            </label>
            {errorMessage("reason_code")}
            <p className="text-sm">{t("inventorySignedHelp")}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  ["delta_on_hand", "inventoryHandDelta", hand, setHand],
                  ["delta_non_sellable", "inventoryNsDelta", nonSellable, setNonSellable],
                ] as const
              ).map(([field, label, value, setter]) => (
                <div key={field}>
                  <label className="text-sm font-semibold">
                    {t(label)}
                    <input
                      className={control}
                      value={value}
                      name={field}
                      autoComplete="off"
                      inputMode="text"
                      maxLength={11}
                      disabled={!editable}
                      {...accessibility(field)}
                      onChange={(event) => {
                        setter(event.target.value);
                        edit();
                      }}
                    />
                  </label>
                  {errorMessage(field)}
                </div>
              ))}
            </div>
          </>
        )}
        <label className="block text-sm font-semibold">
          {t("inventoryReason")}
          <textarea
            className={control}
            name="reason"
            autoComplete="off"
            rows={3}
            minLength={10}
            maxLength={500}
            value={reason}
            disabled={!editable}
            {...accessibility("reason")}
            onChange={(event) => {
              setReason(event.target.value);
              edit();
            }}
          />
        </label>
        {errorMessage("reason")}
        {errorMessage()}
        {(reviewed || action !== "propose") && (
          <>
            <h3 ref={heading} tabIndex={-1} className="font-semibold">
              {t("inventoryPreview")}
            </h3>
            <AdjustmentReview lines={lines} />
          </>
        )}
        <div className="flex flex-wrap gap-2">
          {blocked ? (
            <button className={button} type="button" onClick={onClose}>
              {t("inventoryCorrectionRefresh")}
            </button>
          ) : !reviewed ? (
            <button
              className={button}
              type="button"
              disabled={pending}
              onClick={() => {
                const issue = validationIssue();
                setError(issue);
                if (!issue) setReviewed(true);
              }}
            >
              {t("inventoryPreview")}
            </button>
          ) : (
            <button
              className={button}
              type="button"
              disabled={pending}
              onClick={() => void submit()}
            >
              {pending ? t("loading") : uncertain ? t("inventoryRetryExact") : t("confirm")}
            </button>
          )}
          <button className={button} type="button" disabled={pending} onClick={close}>
            {t("close")}
          </button>
        </div>
        {discard && (
          <div role="alert" className="space-y-2 rounded-xl border p-3">
            <p>{t("inventoryDiscardHelp")}</p>
            <button type="button" className={button} onClick={onClose}>
              {t("confirm")}
            </button>
            <button type="button" className={button} onClick={() => setDiscard(false)}>
              {t("cancel")}
            </button>
          </div>
        )}
      </div>
    </Dialog>
  );
}
