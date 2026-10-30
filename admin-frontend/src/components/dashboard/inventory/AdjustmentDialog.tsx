import { useEffect, useRef, useState } from "react";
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
  const [blocked, setBlocked] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [error, setError] = useState<TranslationKey>();
  const sealed = useRef<AdjustmentIntent | null>(saved ?? null);
  const busy = useRef(false);
  const mounted = useRef(true);
  const controller = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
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
    if (error) errorRef.current?.focus();
  }, [error]);
  const deltaHand = Number(hand),
    deltaNs = Number(nonSellable);
  const validDelta =
    /^-?\d+$/.test(hand) &&
    /^-?\d+$/.test(nonSellable) &&
    [deltaHand, deltaNs].every(
      (value) => Number.isSafeInteger(value) && Math.abs(value) <= 2147483647,
    ) &&
    (deltaHand !== 0 || deltaNs !== 0);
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
  function valid() {
    if (reason.trim().length < 10 || reason.trim().length > 500 || reason.includes("\0"))
      return false;
    if (action !== "propose") return Boolean(record?.status === "submitted");
    const line = lines[0];
    return (
      validDelta &&
      line &&
      row?.inventory_initialized &&
      !row.location_is_system_unallocated &&
      line.preview_on_hand >= 0 &&
      line.preview_on_hand <= 2147483647 &&
      line.preview_non_sellable >= 0 &&
      line.preview_non_sellable <= 2147483647 &&
      line.preview_available >= 0 &&
      (reasonCode !== "restock" || (deltaHand === 0 && deltaNs < 0)) &&
      (reasonCode !== "write_off" || (deltaHand < 0 && deltaHand === deltaNs))
    );
  }
  async function submit() {
    if (busy.current || blocked) return;
    if (!sealed.current) {
      if (!reviewed || !valid()) {
        setError("inventoryInvalid");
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
      if (cause instanceof RequestError && cause.status >= 400 && cause.status < 500) {
        sealed.current = null;
        client.setQueryData(key, null);
        setUncertain(false);
        setReviewed(false);
        setBlocked(true);
        setError(cause.status === 409 ? "inventoryCorrectionConflict" : "inventoryInvalid");
      } else {
        setUncertain(true);
        setError("inventoryUnknown");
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
  return (
    <Dialog closeLabel={t("close")} onClose={close} title={t(actionKeys[action])}>
      <div className="min-w-0 space-y-4">
        <p className="text-sm text-slate-700">{t("inventoryProposalOnly")}</p>
        {action === "propose" && (
          <>
            <label className="block text-sm font-semibold">
              {t("inventoryCorrectionReasonCode")}
              <select
                className={control}
                value={reasonCode}
                disabled={!editable}
                onChange={(event) => {
                  setReasonCode(event.target.value as AdjustmentCreate["reason_code"]);
                  setReviewed(false);
                }}
              >
                {Object.entries(reasonKeys).map(([value, key]) => (
                  <option key={value} value={value}>
                    {t(key)}
                  </option>
                ))}
              </select>
            </label>
            <p className="text-sm">{t("inventorySignedHelp")}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                ["inventoryHandDelta", hand, setHand],
                ["inventoryNsDelta", nonSellable, setNonSellable],
              ].map(([label, value, setter]) => (
                <label key={label as string} className="text-sm font-semibold">
                  {t(label as TranslationKey)}
                  <input
                    className={control}
                    value={value as string}
                    name={label as string}
                    autoComplete="off"
                    inputMode="text"
                    maxLength={11}
                    disabled={!editable}
                    onChange={(event) => {
                      (setter as (value: string) => void)(event.target.value);
                      setReviewed(false);
                    }}
                  />
                </label>
              ))}
            </div>
          </>
        )}
        <label className="block text-sm font-semibold">
          {t("inventoryReason")}
          <textarea
            className={control}
            name="adjustmentReason"
            autoComplete="off"
            rows={3}
            minLength={10}
            maxLength={500}
            value={reason}
            disabled={!editable}
            onChange={(event) => {
              setReason(event.target.value);
              setReviewed(false);
            }}
          />
        </label>
        {error && (
          <p
            ref={errorRef}
            tabIndex={-1}
            role="alert"
            className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950"
          >
            {t(error)}
          </p>
        )}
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
                if (!valid()) setError("inventoryInvalid");
                else {
                  setError(undefined);
                  setReviewed(true);
                }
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
