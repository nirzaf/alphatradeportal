import { useEffect, useRef, useState, type MouseEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { skipToken, useQuery } from "@tanstack/react-query";
import { Pagination, useLanguage } from "@alphatrade/shared";
import { useAuth } from "@alphatrade/shared/auth";
import {
  getAdjustment,
  getAdjustments,
  getBalances,
  type Adjustment,
  type InventoryBalanceRow,
} from "@/api/inventory";
import { readAdminQuery, updateAdminQuery } from "../adminDashboardQuery";
import AdjustmentDialog, {
  type AdjustmentAction,
  type AdjustmentIntent,
  actionKeys,
} from "./AdjustmentDialog";
import AdjustmentReview from "./AdjustmentReview";
import { button, canRetainInventoryRead, control, denied, InventoryError } from "./inventoryUi";

export const adjustmentStatuses = {
  submitted: "inventoryCorrectionSubmitted",
  applied: "inventoryCorrectionApplied",
  rejected: "inventoryCorrectionRejected",
  cancelled: "inventoryCorrectionCancelled",
} as const;
export default function AdjustmentsPanel({
  context,
  writable,
  approvable,
  onForbidden,
  onDirtyChange,
}: {
  context: string;
  writable: boolean;
  approvable: boolean;
  onForbidden: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t, language } = useLanguage();
  const { user } = useAuth();
  const route = useLocation();
  const navigate = useNavigate();
  const state = readAdminQuery(new URLSearchParams(route.search));
  const list = useQuery({
    queryKey: [
      "admin",
      "inventory",
      context,
      "adjustments",
      state.inventoryAdjustmentStatus,
      state.inventoryPage,
    ],
    queryFn: ({ signal }) =>
      getAdjustments(state.inventoryAdjustmentStatus, state.inventoryPage, signal),
    retry: false,
    gcTime: 0,
  });
  const detail = useQuery({
    queryKey: ["admin", "inventory", context, "adjustment", state.inventoryAdjustment],
    queryFn: state.inventoryAdjustment
      ? ({ signal }) => getAdjustment(state.inventoryAdjustment!, signal)
      : skipToken,
    retry: false,
    gcTime: 0,
  });
  const baseline = useQuery({
    queryKey: [
      "admin",
      "inventory",
      context,
      "proposal-baseline",
      state.inventoryProduct,
      state.inventoryLocation,
    ],
    queryFn:
      writable && state.inventoryProposal && state.inventoryProduct && state.inventoryLocation
        ? ({ signal }) =>
            getBalances(
              {
                product_id: state.inventoryProduct,
                location_id: state.inventoryLocation,
                limit: 1,
              },
              signal,
            )
        : skipToken,
    retry: false,
    gcTime: 0,
  });
  const saved = useQuery<AdjustmentIntent | null>({
    queryKey: ["admin", "inventory", context, "pending-adjustment"],
    queryFn: skipToken,
    enabled: false,
    initialData: null,
    gcTime: Infinity,
  });
  const [editor, setEditor] = useState<{
    action: AdjustmentAction;
    row?: InventoryBalanceRow;
    record?: Adjustment;
    saved?: AdjustmentIntent;
  } | null>(null);
  const [notice, setNotice] = useState<Pick<Adjustment, "id" | "status">>();
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const panelHeading = useRef<HTMLHeadingElement>(null);
  const [focusResult, setFocusResult] = useState<string>();
  useEffect(() => {
    if (!editor && focusResult && (focusResult === "panel" || detail.data?.id === focusResult)) {
      (focusResult === "panel" ? panelHeading : resultHeading).current?.focus();
      setFocusResult(undefined);
    }
  }, [editor, focusResult, detail.data?.id]);
  const error = list.error || detail.error || baseline.error;
  const accessError = [list.error, detail.error, baseline.error].find(denied);
  useEffect(() => {
    if (accessError) onForbidden();
  }, [accessError, onForbidden]);
  const search = (updates: Parameters<typeof updateAdminQuery>[1]) =>
    `?${updateAdminQuery(route.search, updates)}`;
  function follow(event: MouseEvent<HTMLAnchorElement>, url: string) {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(url);
  }
  function refresh() {
    void list.refetch();
    if (state.inventoryAdjustment) void detail.refetch();
    if (state.inventoryProposal && writable) void baseline.refetch();
  }
  const record = detail.data;
  const listData = canRetainInventoryRead(list.error) ? list.data : undefined;
  const stock = canRetainInventoryRead(baseline.error) ? baseline.data?.rows[0] : undefined;
  const subject = user ? String(user.id) : null;
  const allowed =
    record?.status === "submitted"
      ? [
          ...(approvable && subject && subject !== record.created_by ? ["apply" as const] : []),
          ...(approvable && subject && subject !== record.created_by ? ["reject" as const] : []),
          ...(writable && subject === record.created_by ? ["cancel" as const] : []),
        ]
      : [];
  const newUrl = search({
    inventoryTab: "balances",
    inventoryPage: 1,
    inventoryAdjustment: undefined,
    inventoryProposal: undefined,
  });
  if (accessError) return <InventoryError error={accessError} />;
  return (
    <section aria-label={t("inventoryAdjustments")} className="min-w-0 space-y-4">
      <h2 ref={panelHeading} tabIndex={-1} className="font-semibold">
        {t("inventoryAdjustments")}
      </h2>
      <p className="text-sm text-slate-700">{t("inventoryProposalOnly")}</p>
      {notice && notice.id === state.inventoryAdjustment && (
        <p role="status" className="rounded-xl bg-slate-100 p-3 text-sm">
          {t(
            notice.status === "submitted"
              ? "inventoryCorrectionRecorded"
              : adjustmentStatuses[notice.status],
          )}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-semibold">
          {t("inventoryCorrectionStatus")}
          <select
            className={control}
            value={state.inventoryAdjustmentStatus}
            onChange={(event) =>
              navigate(search({ inventoryAdjustmentStatus: event.target.value, inventoryPage: 1 }))
            }
          >
            {Object.entries(adjustmentStatuses).map(([value, key]) => (
              <option key={value} value={value}>
                {t(key)}
              </option>
            ))}
            <option value="all">{t("inventoryCorrectionAll")}</option>
          </select>
        </label>
        <button
          className={button}
          type="button"
          onClick={refresh}
          disabled={list.isFetching || detail.isFetching || baseline.isFetching}
        >
          {t("refresh")}
        </button>
        {writable && (
          <a
            className={`${button} inline-flex items-center`}
            href={newUrl}
            onClick={(event) => follow(event, newUrl)}
          >
            {t("inventoryChooseCorrectionBalance")}
          </a>
        )}
      </div>
      <InventoryError error={list.error} stale={Boolean(listData)} />
      <InventoryError error={detail.error} />
      {saved.data && (
        <div role="status" className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm">
          <p>{t("inventoryResumeHelp")}</p>
          <button
            type="button"
            className={button}
            onClick={() => setEditor({ action: saved.data!.action, saved: saved.data! })}
          >
            {t("inventoryResume")}
          </button>
        </div>
      )}
      {state.inventoryProposal && writable && (
        <div className="space-y-2 rounded-xl border p-3">
          <h2 className="font-semibold">{t("inventoryProposeCorrection")}</h2>
          <InventoryError error={baseline.error} stale={Boolean(stock)} />
          {baseline.isFetching ? (
            <p role="status">{t("loading")}</p>
          ) : stock?.inventory_initialized &&
            stock.location_id &&
            !stock.location_is_system_unallocated ? (
            <>
              <p className="break-words text-sm">
                {stock.product_name} · {stock.location_path?.join(" / ")}
              </p>
              <button
                type="button"
                className={button}
                disabled={Boolean(saved.data) || Boolean(error)}
                onClick={() => setEditor({ action: "propose", row: stock })}
              >
                {t("inventoryProposeCorrection")}
              </button>
            </>
          ) : !baseline.error ? (
            <p className="text-sm">
              {t(
                stock && !stock.inventory_initialized
                  ? "inventoryAdjustmentInitialize"
                  : "inventoryAdjustmentBalanceRequired",
              )}
            </p>
          ) : null}
        </div>
      )}
      {list.isPending && <p role="status">{t("loading")}</p>}
      {listData && (
        <>
          <ul className="space-y-2">
            {listData.rows.map((row) => {
              const url = search({ inventoryAdjustment: row.id, inventoryProposal: undefined });
              return (
                <li className="min-w-0 rounded-xl border border-slate-200 p-3" key={row.id}>
                  <a
                    className={`${button} inline-flex items-center`}
                    href={url}
                    onClick={(event) => follow(event, url)}
                  >
                    {t("inventoryCorrectionId", { id: row.id })} ·{" "}
                    {t(adjustmentStatuses[row.status])}
                  </a>
                  <p className="break-words text-sm text-slate-700">{row.reason}</p>
                </li>
              );
            })}
          </ul>
          {!list.isError && !listData.rows.length && <p>{t("inventoryEmpty")}</p>}
          <Pagination
            page={state.inventoryPage}
            pageSize={listData.limit}
            totalCount={listData.total_count}
            disabled={list.isFetching}
            onPageChange={(page) => navigate(search({ inventoryPage: page }))}
          />
        </>
      )}
      {state.inventoryAdjustment && detail.isPending && <p role="status">{t("loading")}</p>}
      {record && !detail.error && (
        <article className="min-w-0 space-y-3 rounded-xl border border-slate-300 p-3">
          <h2 ref={resultHeading} tabIndex={-1} className="font-semibold">
            {t("inventoryCorrectionId", { id: record.id })} · {t(adjustmentStatuses[record.status])}
          </h2>
          <p className="break-words text-sm">{record.reason}</p>
          <p className="text-sm">
            {t("inventoryCorrectionProposer")}: #{record.created_by}
          </p>
          <AdjustmentReview lines={record.lines} />
          {record.decided_by && (
            <>
              <p className="text-sm">
                {t("inventoryCorrectionDecider")}: #{record.decided_by} ·{" "}
                {record.decided_at
                  ? new Intl.DateTimeFormat(
                      language === "si" ? "si-LK" : language === "ta" ? "ta-LK" : "en-GB",
                      { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" },
                    ).format(new Date(record.decided_at))
                  : t("inventoryNotReported")}{" "}
                UTC
              </p>
              <p className="break-words text-sm">{record.decision_reason}</p>
            </>
          )}
          {record.command_id &&
            (() => {
              const url = search({
                inventoryTab: "movements",
                inventoryCommand: record.command_id!,
                inventoryProduct: undefined,
                inventoryLocation: undefined,
                inventoryFrom: undefined,
                inventoryTo: undefined,
                inventoryKind: undefined,
                inventoryPage: 1,
              });
              return (
                <a
                  className={`${button} inline-flex items-center`}
                  href={url}
                  onClick={(event) => follow(event, url)}
                >
                  {t("inventoryCommandId")}: {record.command_id}
                </a>
              );
            })()}
          <div className="flex flex-wrap gap-2">
            {allowed.map((action) => (
              <button
                type="button"
                key={action}
                className={button}
                disabled={Boolean(saved.data) || detail.isFetching}
                onClick={() => setEditor({ action, record })}
              >
                {t(actionKeys[action])}
              </button>
            ))}
            {writable &&
              record.lines[0] &&
              (() => {
                const line = record.lines[0];
                const url = search({
                  inventoryTab: "balances",
                  inventoryProduct: line.product_id,
                  inventoryLocation: line.location_id,
                  inventoryPage: 1,
                  inventoryAdjustment: undefined,
                  inventoryProposal: undefined,
                });
                return (
                  <a
                    className={`${button} inline-flex items-center`}
                    href={url}
                    onClick={(event) => follow(event, url)}
                  >
                    {t("inventoryPrepareReplacement")}
                  </a>
                );
              })()}
          </div>
        </article>
      )}
      {editor && (
        <AdjustmentDialog
          {...editor}
          context={context}
          onDirtyChange={onDirtyChange}
          onForbidden={onForbidden}
          onClose={() => {
            setEditor(null);
            setFocusResult("panel");
            refresh();
          }}
          onSuccess={(result) => {
            setEditor(null);
            setNotice({ id: result.id, status: result.status });
            setFocusResult(result.id);
            navigate(search({ inventoryAdjustment: result.id, inventoryProposal: undefined }));
          }}
        />
      )}
    </section>
  );
}
