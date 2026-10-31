import { useEffect, useRef, useState } from "react";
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
import CountReview, { countNumber, type CountValues } from "./CountReview";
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
  const [error, setError] = useState<TranslationKey>();
  const [discard, setDiscard] = useState(false);
  const sealed = useRef<CountIntent | null>(saved ?? null);
  const busy = useRef(false);
  const mounted = useRef(true);
  const abort = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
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
    if (error) errorRef.current?.focus();
  }, [error]);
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
  function valid() {
    if (action === "record")
      return (
        changed.length > 0 &&
        record?.status === "open" &&
        record.lines.every((line) => {
          const pair = values[line.product_id];
          if (pair.every((value) => value === "")) return line.counted_sellable === null;
          const sellable = countNumber(pair[0]),
            nonSellable = countNumber(pair[1]);
          return (
            sellable !== null &&
            nonSellable !== null &&
            sellable >= line.baseline_reserved &&
            sellable + nonSellable <= 2147483647
          );
        })
      );
    if (reason.trim().length < 10 || reason.trim().length > 500 || reason.includes("\0"))
      return false;
    if (action === "create") return Boolean(location && selected.length && selected.length <= 500);
    if (action === "submit")
      return (
        record?.status === "open" &&
        record.lines.every(
          (line) => line.counted_sellable !== null && line.counted_non_sellable !== null,
        )
      );
    return action === "cancel"
      ? ["open", "submitted"].includes(record?.status ?? "")
      : record?.status === "submitted";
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
      if (!reviewed || !valid()) {
        setError("inventoryInvalid");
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
        setBlocked(true);
        if (cause.code === "COUNT_BASELINE_CHANGED") {
          onStale(record!.id);
          setError("inventoryCountConflict");
        } else
          setError(
            cause.code === "INVENTORY_DISABLED"
              ? "inventoryTrackingDisabled"
              : cause.status === 409
                ? "inventoryCountStateConflict"
                : "inventoryInvalid",
          );
      } else
        setError(countHasReplay(request) ? "inventoryUnknown" : "inventoryCountReadBeforeWrite");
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
      else setError("inventoryUnavailable");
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
              setReviewed(false);
            }}
            onSelect={(ids) => {
              setSelected(ids);
              setReviewed(false);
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
        )}
        {record && (
          <CountReview
            record={record}
            values={action === "record" ? values : undefined}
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
                    setReviewed(false);
                  }
                : undefined
            }
          />
        )}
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
                if (valid()) {
                  setReviewed(true);
                  setError(undefined);
                } else setError("inventoryInvalid");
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
