import { useEffect, useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Dialog, useLanguage, type TranslationKey } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import {
  createCount,
  recordCount,
  submitCount,
  decideCount,
  cancelCount,
  type InventoryCount,
  type CountCreate,
  type CountRecord,
  type CountSubmit,
  type CountDecision,
  type InventoryLocation,
} from "@/api/inventory";
import CountReview, {
  countNumber,
  countObservationIssue,
  type CountRowIssue,
  type CountValues,
} from "./CountReview";
import CountScope from "./CountScope";
import { button, control, denied } from "./inventoryUi";

export type CountAction = "create" | "record" | "submit" | "apply" | "reject" | "cancel";
export const countActions = {
  create: "inventoryCountNew",
  record: "inventoryCountRecord",
  submit: "inventoryCountSubmit",
  apply: "inventoryCountApply",
  reject: "inventoryCountReject",
  cancel: "inventoryCountCancel",
} as const;
export type CountIntent =
  | { action: "create"; body: CountCreate; record?: never }
  | { action: "apply" | "reject"; body: CountDecision; record: InventoryCount }
  | { action: "record"; body: CountRecord; record: InventoryCount }
  | { action: "submit"; body: CountSubmit; record: InventoryCount }
  | { action: "cancel"; body: CountSubmit; record: InventoryCount };
export const countHasReplay = (intent: CountIntent) =>
  ["create", "apply", "reject"].includes(intent.action);

type CountIssue =
  CountRowIssue | { message: TranslationKey; field?: "reason"; requestId?: string | null };

function rejectedCount(cause: RequestError, request: CountIntent): CountIssue {
  const requestId = cause.requestId;
  if (cause.code === "COUNT_BELOW_RESERVED" && request.action === "record") {
    const row = cause.details?.row;
    const line =
      typeof row === "number" && Number.isInteger(row) && row > 0
        ? request.body.lines[row - 1]
        : undefined;
    if (line) {
      return {
        productId: line.product_id,
        column: 0,
        message: "inventoryCountReservedViolation",
        requestId,
      };
    }
  }
  const messages: Partial<Record<string, TranslationKey>> = {
    COUNT_BASELINE_CHANGED: "inventoryCountConflict",
    COUNT_BELOW_RESERVED: "inventoryCountReservedViolation",
    COUNT_BIN_REQUIRED: "inventoryCountBinRequired",
    COUNT_INCOMPLETE: "inventoryCountIncomplete",
    COUNT_TERMINAL: "inventoryCountFrozen",
    INVENTORY_CONSERVATION_VIOLATION: "inventoryCountConflict",
    INVENTORY_DISABLED: "inventoryTrackingDisabled",
    INVENTORY_NOT_INITIALIZED: "inventoryCountProductsRequired",
    INVALID_TRANSITION: "inventoryCountMustSubmit",
    LOCATION_INVALID: "inventoryCountBinRequired",
    RESOURCE_NOT_FOUND: "inventoryReadNotFound",
    SELF_APPROVAL_FORBIDDEN: "inventoryCountIndependent",
    VERSION_CONFLICT: "inventoryCountStateConflict",
  };
  return {
    message:
      cause.code && Object.hasOwn(messages, cause.code)
        ? (messages[cause.code] ?? "inventoryCountActionRejected")
        : "inventoryCountActionRejected",
    requestId,
  };
}

export default function CountDialog({
  context,
  action,
  record,
  saved,
  onClose,
  onSuccess,
  onRead,
  onStale,
  onForbidden,
  onDirtyChange,
}: {
  context: string;
  action: CountAction;
  record?: InventoryCount;
  saved?: CountIntent;
  onClose: () => void;
  onSuccess: (result: InventoryCount) => void;
  onRead: (id: string) => Promise<void>;
  onStale: (id: string) => void;
  onForbidden: () => void;
  onDirtyChange?: (value: boolean) => void;
}) {
  const { t } = useLanguage();
  const client = useQueryClient();
  const errorId = useId();
  const key = ["admin", "inventory", context, "pending-count"];
  const [location, setLocation] = useState<InventoryLocation | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [reason, setReason] = useState(saved && "reason" in saved.body ? saved.body.reason : "");
  const [values, setValues] = useState<CountValues>(() =>
    Object.fromEntries(
      (record?.lines ?? []).map((line) => {
        const attempted =
          saved?.action === "record"
            ? saved.body.lines.find((item) => item.product_id === line.product_id)
            : undefined;
        const source = attempted ?? line;
        return [
          line.product_id,
          [
            source.counted_sellable === null ? "" : String(source.counted_sellable),
            source.counted_non_sellable === null ? "" : String(source.counted_non_sellable),
          ],
        ];
      }),
    ),
  );
  const [reviewed, setReviewed] = useState(Boolean(saved));
  const [pending, setPending] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState<CountIssue>();
  const rowIssue = error && "productId" in error ? error : undefined;
  const reasonError = error && "field" in error && error.field === "reason";
  const [discard, setDiscard] = useState(false);
  const sealed = useRef<CountIntent | null>(saved ?? null);
  const busy = useRef(false);
  const mounted = useRef(true);
  const abort = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const dirty = Boolean(
    reason ||
    selected.length ||
    Object.values(values).some((pair) => pair.some((value) => value !== "")) ||
    sealed.current ||
    pending,
  );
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
      abort.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (reviewed) heading.current?.focus();
  }, [reviewed]);
  useEffect(() => {
    if (!error || pending || rowIssue) return;
    if (reasonError) reasonRef.current?.focus();
    else errorRef.current?.focus();
  }, [error, pending, reasonError, rowIssue]);
  const lines = (record?.lines ?? []).flatMap((line) => {
    const pair = values[line.product_id];
    if (!pair || pair.every((value) => value === "")) return [];
    const sellable = countNumber(pair[0]),
      nonSellable = countNumber(pair[1]);
    return sellable === null || nonSellable === null
      ? []
      : [
          {
            product_id: line.product_id,
            counted_sellable: sellable,
            counted_non_sellable: nonSellable,
          },
        ];
  });
  const changed = lines.filter((line) => {
    const old = record!.lines.find((item) => item.product_id === line.product_id)!;
    return (
      line.counted_sellable !== old.counted_sellable ||
      line.counted_non_sellable !== old.counted_non_sellable
    );
  });
  function validationIssue(): CountIssue | undefined {
    if (action === "record") {
      if (record?.status !== "open") return { message: "inventoryCountFrozen" };
      for (const line of record.lines) {
        const issue = countObservationIssue(line, values[line.product_id]);
        if (issue) return { ...issue, productId: line.product_id };
      }
      if (!changed.length) return { message: "inventoryCountObservationChange" };
      return;
    }
    if (reason.includes("\0"))
      return { field: "reason", message: "inventoryReceiptInvalidCharacters" };
    const reasonLength = [...reason.trim()].length;
    if (reasonLength < 10 || reasonLength > 500)
      return { field: "reason", message: "inventoryReceiptReasonInvalid" };
    if (action === "create") {
      if (!location) return { message: "inventoryCountBinRequired" };
      if (!selected.length || selected.length > 500)
        return { message: "inventoryCountProductsRequired" };
      return;
    }
    if (!record || record.status === "applied" || record.status === "cancelled")
      return { message: "inventoryCountFrozen" };
    if (action === "submit") {
      if (record.status !== "open") return { message: "inventoryCountFrozen" };
      if (
        record.lines.some(
          (line) => line.counted_sellable === null || line.counted_non_sellable === null,
        )
      )
        return { message: "inventoryCountIncomplete" };
    } else if (action !== "cancel" && record.status !== "submitted") {
      return { message: "inventoryCountMustSubmit" };
    }
  }
  function intent(): CountIntent {
    if (action === "create")
      return {
        action,
        body: {
          operation_id: crypto.randomUUID(),
          reason: reason.trim(),
          location_id: location!.id,
          product_ids: selected,
        },
      };
    if (action === "record")
      return {
        action,
        record: record!,
        body: { expected_version: record!.version, lines: changed },
      };
    if (action === "apply" || action === "reject")
      return {
        action,
        record: record!,
        body: {
          operation_id: crypto.randomUUID(),
          expected_version: record!.version,
          reason: reason.trim(),
          decision: action,
        },
      };
    return {
      action,
      record: record!,
      body: { expected_version: record!.version, reason: reason.trim() },
    };
  }
  async function send() {
    if (busy.current || blocked) return;
    if (!sealed.current) {
      const issue = validationIssue();
      if (!reviewed || issue) {
        setReviewed(false);
        setError(issue);
        return;
      }
      sealed.current = intent();
      client.setQueryData(key, sealed.current);
    } else if (!countHasReplay(sealed.current)) return;
    const request = sealed.current;
    busy.current = true;
    setPending(true);
    setError(undefined);
    const controller = new AbortController();
    abort.current = controller;
    try {
      const result =
        request.action === "create"
          ? await createCount(request.body, controller.signal)
          : request.action === "record"
            ? await recordCount(request.record.id, request.body, controller.signal)
            : request.action === "submit"
              ? await submitCount(request.record.id, request.body, controller.signal)
              : request.action === "cancel"
                ? await cancelCount(request.record.id, request.body, controller.signal)
                : await decideCount(request.record.id, request.body, controller.signal);
      if (!mounted.current || controller.signal.aborted) return;
      sealed.current = null;
      client.setQueryData(key, null);
      onDirtyChange?.(false);
      void client.invalidateQueries({ queryKey: ["admin", "inventory", context] });
      onSuccess(result);
    } catch (cause) {
      if (!mounted.current || controller.signal.aborted) return;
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
        const issue = rejectedCount(cause, request);
        setBlocked(!("productId" in issue));
        setReviewed(false);
        setError(issue);
        if (cause.code === "COUNT_BASELINE_CHANGED" && request.record) onStale(request.record.id);
      } else {
        setError({
          message: countHasReplay(request) ? "inventoryUnknown" : "inventoryCountReadBeforeWrite",
          requestId: cause instanceof RequestError ? cause.requestId : null,
        });
      }
    } finally {
      busy.current = false;
      if (mounted.current) setPending(false);
    }
  }
  async function read() {
    if (busy.current || !sealed.current?.record) return;
    busy.current = true;
    setPending(true);
    try {
      await onRead(sealed.current.record.id);
    } catch (cause) {
      if (denied(cause)) onForbidden();
      else
        setError({
          message: "inventoryUnavailable",
          requestId: cause instanceof RequestError ? cause.requestId : null,
        });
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
    setReviewed(false);
    setError(undefined);
  }
  return (
    <Dialog title={t(countActions[action])} closeLabel={t("close")} onClose={close}>
      <div className="min-w-0 space-y-4">
        <p className="text-sm text-slate-700">{t("inventoryCountNoStock")}</p>
        {action === "create" && !sealed.current && (
          <CountScope
            context={context}
            disabled={!editable}
            location={location}
            selected={selected}
            onLocation={(node) => {
              setLocation(node);
              edit();
            }}
            onSelect={(ids) => {
              setSelected(ids);
              edit();
            }}
            onForbidden={onForbidden}
          />
        )}
        {sealed.current?.action === "create" && (
          <p className="break-words text-sm">
            {t("inventoryLocationId")}: {sealed.current.body.location_id} ·{" "}
            {t("inventoryProductId")}: {sealed.current.body.product_ids.join(", ")}
          </p>
        )}
        {action !== "record" && (
          <label className="block text-sm font-semibold">
            {t("inventoryReason")}
            <textarea
              className={control}
              ref={reasonRef}
              rows={3}
              minLength={10}
              maxLength={500}
              value={reason}
              disabled={!editable}
              aria-invalid={reasonError || undefined}
              aria-describedby={reasonError ? errorId : undefined}
              onChange={(event) => {
                setReason(event.target.value);
                edit();
              }}
            />
          </label>
        )}
        {record && (
          <CountReview
            record={record}
            values={action === "record" ? values : undefined}
            issue={rowIssue}
            disabled={!editable}
            onChange={
              action === "record"
                ? (product, column, value) => {
                    setValues((old) => ({
                      ...old,
                      [product]: old[product].map((previous, index) =>
                        index === column ? value : previous,
                      ) as [string, string],
                    }));
                    edit();
                  }
                : undefined
            }
          />
        )}
        {error && !rowIssue && (
          <p
            id={errorId}
            ref={errorRef}
            tabIndex={-1}
            role="alert"
            className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950"
          >
            {t(error.message)}
            {error.requestId && <> {t("readFailureReference", { requestId: error.requestId })}</>}
          </p>
        )}
        {reviewed && action === "create" && !sealed.current && (
          <p className="break-words text-sm">
            {t("inventoryLocationId")}: {location?.id} · {t("inventoryProductId")}:{" "}
            {selected.join(", ")}
          </p>
        )}
        {reviewed && (
          <h3 tabIndex={-1} ref={heading} className="font-semibold">
            {t("inventoryPreview")}
          </h3>
        )}
        <div className="flex flex-wrap gap-2">
          {blocked ? (
            <button className={button} type="button" onClick={onClose}>
              {t("inventoryCorrectionRefresh")}
            </button>
          ) : sealed.current && !countHasReplay(sealed.current) ? (
            <button className={button} type="button" disabled={pending} onClick={() => void read()}>
              {t("inventoryCountReadCurrent")}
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
            <button className={button} type="button" disabled={pending} onClick={() => void send()}>
              {pending ? t("loading") : sealed.current ? t("inventoryRetryExact") : t("confirm")}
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
