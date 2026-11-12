import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLanguage } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import {
  getLowStockAlertSettings,
  updateLowStockAlertSettings,
  type LowStockAlertRecipient,
} from "@/api/lowStockAlerts";
import { button, canRetainInventoryRead, control, denied, InventoryError } from "./inventoryUi";

const MAX_RECIPIENTS = 100;

function recipientLabel(recipient: LowStockAlertRecipient) {
  return `${recipient.displayName} · ${recipient.role.replaceAll("_", " ")}`;
}

export default function LowStockAlertsPanel({
  context,
  onForbidden,
  onDirtyChange,
}: {
  context: string;
  onForbidden: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t } = useLanguage();
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const [draftVersion, setDraftVersion] = useState<number | null>(null);
  const [baselineIds, setBaselineIds] = useState<string[] | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [knownRecipients, setKnownRecipients] = useState<Record<string, LowStockAlertRecipient>>(
    {},
  );
  const [notice, setNotice] = useState<"saved" | "conflict" | "invalid" | "failed" | null>(null);
  const preserveNoticeVersion = useRef<number | null>(null);
  const query = useQuery({
    queryKey: ["admin", "inventory", context, "low-stock-alerts", search],
    queryFn: ({ signal }) => getLowStockAlertSettings(search, signal),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2] === context ? previous : undefined,
    retry: false,
    gcTime: 0,
  });
  const save = useMutation({
    mutationFn: () =>
      updateLowStockAlertSettings(
        query.data!.version,
        [...selectedIds].sort((left, right) => left.localeCompare(right)),
      ),
    onSuccess: async (updated) => {
      preserveNoticeVersion.current = updated.version;
      await client.invalidateQueries({
        queryKey: ["admin", "inventory", context, "low-stock-alerts"],
      });
      setNotice("saved");
    },
    onError: async (error: unknown) => {
      if (denied(error)) {
        onForbidden();
        return;
      }
      if (error instanceof RequestError && error.status === 409) {
        await client.invalidateQueries({
          queryKey: ["admin", "inventory", context, "low-stock-alerts"],
        });
        setNotice("conflict");
      } else if (error instanceof RequestError && error.status === 422) {
        setNotice("invalid");
      } else {
        setNotice("failed");
      }
    },
  });

  useEffect(() => {
    if (denied(query.error)) onForbidden();
  }, [query.error, onForbidden]);

  useEffect(() => {
    if (!query.data || query.data.version === draftVersion) return;
    const ids = query.data.selectedRecipients.map((recipient) => recipient.id);
    setDraftVersion(query.data.version);
    setBaselineIds(ids);
    setSelectedIds(ids);
    if (preserveNoticeVersion.current === query.data.version) {
      preserveNoticeVersion.current = null;
    } else {
      setNotice(null);
    }
  }, [draftVersion, query.data]);

  useEffect(() => {
    if (!query.data) return;
    const recipients = [...query.data.selectedRecipients, ...query.data.eligibleRecipients];
    setKnownRecipients((current) => {
      let changed = false;
      const next = { ...current };
      for (const recipient of recipients) {
        if (next[recipient.id] !== recipient) {
          next[recipient.id] = recipient;
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [query.data]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const baselineSet = useMemo(() => new Set(baselineIds ?? []), [baselineIds]);
  const selectedRows = useMemo(() => {
    const rows = new Map<string, LowStockAlertRecipient>();
    for (const recipient of query.data?.selectedRecipients ?? []) rows.set(recipient.id, recipient);
    for (const recipientId of selectedIds) {
      const recipient = knownRecipients[recipientId];
      if (recipient) rows.set(recipientId, recipient);
    }
    return [...rows.values()].sort(
      (left, right) =>
        left.displayName.localeCompare(right.displayName) || left.id.localeCompare(right.id),
    );
  }, [knownRecipients, query.data?.selectedRecipients, selectedIds]);
  const eligibleUnselected = (query.data?.eligibleRecipients ?? []).filter(
    (recipient) => !selectedSet.has(recipient.id) && !baselineSet.has(recipient.id),
  );
  const hasChanges = Boolean(
    query.data &&
    baselineIds &&
    draftVersion === query.data.version &&
    (selectedIds.length !== baselineIds.length || selectedIds.some((id) => !baselineSet.has(id))),
  );

  useEffect(() => {
    onDirtyChange?.(hasChanges);
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    if (hasChanges) window.addEventListener("beforeunload", warn);
    return () => {
      onDirtyChange?.(false);
      window.removeEventListener("beforeunload", warn);
    };
  }, [hasChanges, onDirtyChange]);

  const toggle = (recipientId: string, checked: boolean) => {
    setNotice(null);
    setSelectedIds((current) => {
      if (checked) return current.includes(recipientId) ? current : [...current, recipientId];
      return current.filter((id) => id !== recipientId);
    });
  };

  const noticeText =
    notice === "saved"
      ? t("lowStockAlertsSaved")
      : notice === "conflict"
        ? t("lowStockAlertsConflict")
        : notice === "invalid"
          ? t("lowStockAlertsInvalidSelection")
          : notice === "failed"
            ? t("lowStockAlertsLoadError")
            : null;

  if (denied(query.error)) return <InventoryError error={query.error} />;
  const data = canRetainInventoryRead(query.error) ? query.data : undefined;
  return (
    <section
      aria-labelledby="low-stock-alerts-heading"
      className="min-w-0 space-y-4 rounded-2xl border border-slate-200 bg-white p-4"
    >
      <div className="space-y-1">
        <h2 id="low-stock-alerts-heading" className="font-bold text-ink">
          {t("lowStockAlertsTitle")}
        </h2>
        <p className="text-sm text-slate-600">{t("lowStockAlertsHelp")}</p>
      </div>

      {query.isPending && (
        <p role="status" className="text-sm">
          {t("loading")}
        </p>
      )}
      <InventoryError
        error={query.error}
        stale={Boolean(data)}
        fallback="lowStockAlertsLoadError"
      />
      {query.isError && (
        <button className={button} type="button" onClick={() => void query.refetch()}>
          {t("retry")}
        </button>
      )}
      {query.data && query.isFetching && (
        <p role="status" className="text-sm text-slate-600">
          {t("loading")}
        </p>
      )}

      {data && (
        <>
          <label className="block space-y-1 text-sm font-semibold text-slate-800">
            <span>{t("lowStockAlertsSearch")}</span>
            <input
              className={control}
              type="search"
              maxLength={80}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>

          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            <fieldset className="min-w-0 space-y-2">
              <legend className="font-semibold text-ink">
                {t("lowStockAlertsSelected")} ({selectedIds.length})
              </legend>
              {selectedRows.length > 0 && (
                <ul className="space-y-1">
                  {selectedRows.map((recipient) => (
                    <li key={recipient.id}>
                      <label className="flex min-h-11 items-center gap-3 rounded-lg px-2 py-1 text-sm">
                        <input
                          type="checkbox"
                          className="size-5 shrink-0 accent-brand"
                          checked={selectedSet.has(recipient.id)}
                          disabled={
                            save.isPending ||
                            query.isFetching ||
                            (!recipient.eligible && !selectedSet.has(recipient.id))
                          }
                          onChange={(event) => toggle(recipient.id, event.target.checked)}
                        />
                        <span className="min-w-0 break-words">{recipientLabel(recipient)}</span>
                        {!recipient.eligible && (
                          <span className="text-xs font-medium text-amber-800">
                            {t(
                              selectedSet.has(recipient.id)
                                ? "lowStockAlertsInactiveSelected"
                                : "lowStockAlertsInactiveRemoved",
                            )}
                          </span>
                        )}
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </fieldset>

            <fieldset className="min-w-0 space-y-2">
              <legend className="font-semibold text-ink">{t("lowStockAlertsEligible")}</legend>
              {eligibleUnselected.length === 0 ? (
                !query.isError && (
                  <p className="text-sm text-slate-600">{t("lowStockAlertsNoEligible")}</p>
                )
              ) : (
                <ul className="max-h-72 space-y-1 overflow-y-auto">
                  {eligibleUnselected.map((recipient) => (
                    <li key={recipient.id}>
                      <label className="flex min-h-11 items-center gap-3 rounded-lg px-2 py-1 text-sm">
                        <input
                          type="checkbox"
                          className="size-5 shrink-0 accent-brand"
                          checked={false}
                          disabled={
                            selectedIds.length >= MAX_RECIPIENTS ||
                            save.isPending ||
                            query.isFetching
                          }
                          onChange={(event) => toggle(recipient.id, event.target.checked)}
                        />
                        <span className="min-w-0 break-words">{recipientLabel(recipient)}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
              {data.eligibleTruncated && (
                <p className="text-xs text-slate-600">{t("lowStockAlertsSearchTruncated")}</p>
              )}
              {selectedIds.length >= MAX_RECIPIENTS && (
                <p className="text-xs text-slate-600">{t("lowStockAlertsRecipientLimit")}</p>
              )}
            </fieldset>
          </div>

          {noticeText && (
            <p role={notice === "saved" ? "status" : "alert"} className="text-sm text-slate-700">
              {noticeText}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <button
              className={button}
              type="button"
              disabled={!hasChanges || save.isPending || query.isFetching || query.isError}
              onClick={() => save.mutate()}
            >
              {t("lowStockAlertsSave")}
            </button>
            {!query.isError && selectedIds.length === 0 && (
              <span className="text-sm text-slate-600" aria-live="polite">
                {t(hasChanges ? "lowStockAlertsNoneSelectedDraft" : "lowStockAlertsNoneSelected")}
              </span>
            )}
          </div>
        </>
      )}
    </section>
  );
}
