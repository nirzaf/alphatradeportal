import { useEffect, useState, type MouseEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { skipToken, useQuery } from "@tanstack/react-query";
import { Pagination, useLanguage } from "@alphatrade/shared";
import { getBalances, type InventoryBalanceRow } from "@/api/inventory";
import { readAdminQuery, updateAdminQuery } from "../adminDashboardQuery";
import InventoryFilters from "./InventoryFilters";
import StockCommandDialog, { type PendingInventoryCommand } from "./StockCommandDialog";
import { button, canRetainInventoryRead, denied, InventoryError, UnitBasis } from "./inventoryUi";

export default function BalancesPanel({
  context,
  writable,
  onForbidden,
  onDirtyChange,
}: {
  context: string;
  writable: boolean;
  onForbidden: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t, formatNumber } = useLanguage();
  const route = useLocation();
  const navigate = useNavigate();
  const state = readAdminQuery(new URLSearchParams(route.search));
  const filters = {
    product_id: state.inventoryProduct,
    location_id: state.inventoryLocation,
    include_descendants: state.inventoryDescendants,
    initialized: state.inventoryInitialized,
    page: state.inventoryPage,
  };
  const query = useQuery({
    queryKey: ["admin", "inventory", context, "balances", filters],
    queryFn: ({ signal }) => getBalances(filters, signal),
    retry: false,
    gcTime: 0,
  });
  useEffect(() => {
    if (denied(query.error)) onForbidden();
  }, [query.error, onForbidden]);
  const [editor, setEditor] = useState<{
    row: InventoryBalanceRow;
    mode: "receipt" | "transfer";
    saved?: PendingInventoryCommand;
  } | null>(null);
  const pendingCommand = useQuery<PendingInventoryCommand | null>({
    queryKey: ["admin", "inventory", context, "pending-command"],
    queryFn: skipToken,
    enabled: false,
    initialData: null,
    gcTime: Infinity,
  });
  const [recorded, setRecorded] = useState(false);
  const historySearch = (id: string) =>
    updateAdminQuery(route.search, {
      inventoryTab: "movements",
      inventoryProduct: id,
      inventoryPage: 1,
    });
  const follow = (event: MouseEvent<HTMLAnchorElement>, id: string) => {
    if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate({ pathname: route.pathname, search: `?${historySearch(id)}` });
  };
  if (denied(query.error)) return <InventoryError error={query.error} />;
  const data = canRetainInventoryRead(query.error) ? query.data : undefined;
  return (
    <section aria-label={t("inventoryBalances")} className="min-w-0 space-y-4">
      <p className="text-sm text-slate-600">{t("inventoryQuantitiesHelp")}</p>
      <InventoryFilters history={false} />
      <button
        className={button}
        type="button"
        disabled={query.isFetching}
        onClick={() => void query.refetch()}
      >
        {t("refresh")}
      </button>
      {pendingCommand.data && !editor && (
        <div role="status" className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3">
          <p className="text-sm">{t("inventoryResumeHelp")}</p>
          <button
            type="button"
            className={button}
            onClick={() =>
              setEditor({
                row: pendingCommand.data!.row,
                mode: pendingCommand.data!.intent.mode,
                saved: pendingCommand.data!,
              })
            }
          >
            {t("inventoryResume")}
          </button>
        </div>
      )}
      {recorded && <p role="status">{t("inventoryRecorded")}</p>}
      {query.isPending && <p role="status">{t("loading")}</p>}
      <InventoryError error={query.error} stale={Boolean(data)} />
      {data && (
        <>
          {!query.isError && !data.rows.length && <p>{t("inventoryEmpty")}</p>}
          <ul className="grid min-w-0 gap-3 lg:grid-cols-2">
            {data.rows.map((row) => (
              <li
                key={`${row.product_id}-${row.location_id ?? "legacy"}`}
                className="min-w-0 space-y-3 rounded-2xl border border-slate-200 bg-white p-4"
              >
                <div>
                  <h2 className="break-words font-bold text-ink">{row.product_name}</h2>
                  <p className="break-words text-sm text-slate-600">
                    {row.sku} · {t("inventoryProductId")}: {row.product_id}
                  </p>
                </div>
                <UnitBasis row={row} />
                <p className="break-words text-sm">
                  {row.location_path.length
                    ? row.location_path.join(" / ")
                    : t("inventoryNoLocation")}
                </p>
                {row.location_path_ids.length > 0 && (
                  <p className="text-xs text-slate-600">
                    {t("inventoryLocationId")}: {row.location_id}
                  </p>
                )}
                {row.location_is_system_unallocated && (
                  <p className="text-sm font-semibold text-amber-900">{t("locationVirtual")}</p>
                )}
                {!row.inventory_initialized && (
                  <p className="text-sm font-semibold text-amber-900">
                    {t("inventoryNotInitialized")}
                  </p>
                )}
                {row.provenance === "legacy_counters" && (
                  <p className="text-sm text-slate-600">{t("inventoryLegacy")}</p>
                )}
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  {(
                    [
                      ["inventoryOnHand", row.on_hand],
                      ["inventoryReserved", row.reserved],
                      ["inventoryNonSellable", row.non_sellable],
                      ["inventoryAvailable", row.available],
                      ["inventoryPicked", row.picked],
                      ["inventoryBalanceVersion", row.balance_version],
                    ] as const
                  ).map(([key, value]) => (
                    <div key={key}>
                      <dt className="text-slate-600">{t(key)}</dt>
                      <dd className="font-bold tabular-nums">
                        {value === null ? t("inventoryNotReported") : formatNumber(value)}
                      </dd>
                    </div>
                  ))}
                </dl>
                <div className="flex flex-wrap gap-2">
                  <a
                    className={`${button} inline-flex items-center`}
                    href={`?${historySearch(row.product_id)}`}
                    onClick={(event) => follow(event, row.product_id)}
                  >
                    {t("inventoryMovements")}
                  </a>
                  {writable &&
                    row.inventory_initialized &&
                    row.location_id &&
                    !row.location_is_system_unallocated && (
                      <a
                        className={`${button} inline-flex items-center`}
                        href={`?${updateAdminQuery(route.search, { inventoryTab: "adjustments", inventoryProduct: row.product_id, inventoryLocation: row.location_id, inventoryProposal: true, inventoryAdjustment: undefined, inventoryPage: 1 })}`}
                        onClick={(event) => {
                          if (
                            event.button ||
                            event.metaKey ||
                            event.ctrlKey ||
                            event.shiftKey ||
                            event.altKey
                          )
                            return;
                          event.preventDefault();
                          navigate(event.currentTarget.getAttribute("href")!);
                        }}
                      >
                        {t("inventoryProposeCorrection")}
                      </a>
                    )}
                  {writable && row.inventory_initialized && (
                    <>
                      <button
                        type="button"
                        className={button}
                        disabled={Boolean(pendingCommand.data)}
                        onClick={() => {
                          setRecorded(false);
                          setEditor({ row, mode: "receipt" });
                        }}
                      >
                        {t("inventoryReceipt")}
                      </button>
                      {row.location_id && (
                        <button
                          type="button"
                          className={button}
                          disabled={Boolean(pendingCommand.data)}
                          onClick={() => {
                            setRecorded(false);
                            setEditor({ row, mode: "transfer" });
                          }}
                        >
                          {t("inventoryTransfer")}
                        </button>
                      )}
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <Pagination
            page={state.inventoryPage}
            pageSize={data.limit}
            totalCount={data.total_count}
            disabled={query.isFetching}
            onPageChange={(page) =>
              navigate({
                pathname: route.pathname,
                search: `?${updateAdminQuery(route.search, { inventoryPage: page })}`,
              })
            }
          />
        </>
      )}
      {editor && writable && (
        <StockCommandDialog
          key={context}
          context={context}
          row={editor.row}
          mode={editor.mode}
          saved={editor.saved}
          onDirtyChange={onDirtyChange}
          onForbidden={onForbidden}
          onClose={() => setEditor(null)}
          onSuccess={() => {
            setEditor(null);
            setRecorded(true);
          }}
        />
      )}
    </section>
  );
}
