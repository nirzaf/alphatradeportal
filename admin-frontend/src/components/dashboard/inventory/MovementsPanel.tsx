import { useEffect, type MouseEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Pagination, useLanguage } from "@alphatrade/shared";
import { getMovements } from "@/api/inventory";
import { readAdminQuery, updateAdminQuery } from "../adminDashboardQuery";
import InventoryFilters from "./InventoryFilters";
import {
  button,
  canRetainInventoryRead,
  denied,
  InventoryError,
  kinds,
  UnitBasis,
} from "./inventoryUi";

export default function MovementsPanel({
  context,
  ordersReadable,
  onForbidden,
}: {
  context: string;
  ordersReadable: boolean;
  onForbidden: () => void;
}) {
  const { t, formatNumber, language } = useLanguage();
  const route = useLocation();
  const navigate = useNavigate();
  const state = readAdminQuery(new URLSearchParams(route.search));
  const filters = {
    command_id: state.inventoryCommand,
    product_id: state.inventoryProduct,
    location_id: state.inventoryLocation,
    date_from: state.inventoryFrom,
    date_to: state.inventoryTo,
    kind: state.inventoryKind,
    page: state.inventoryPage,
  };
  const query = useQuery({
    queryKey: ["admin", "inventory", context, "movements", filters],
    queryFn: ({ signal }) => getMovements(filters, signal),
    retry: false,
    gcTime: 0,
  });
  useEffect(() => {
    if (denied(query.error)) onForbidden();
  }, [query.error, onForbidden]);
  const orderSearch = (number: string) =>
    updateAdminQuery(route.search, {
      section: "orders",
      orderNumber: number,
      orderPage: 1,
      orderSearch: undefined,
      orderStatus: undefined,
    });
  const follow = (event: MouseEvent<HTMLAnchorElement>, number: string) => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate({ pathname: route.pathname, search: `?${orderSearch(number)}` });
  };
  if (denied(query.error)) return <InventoryError error={query.error} />;
  const data = canRetainInventoryRead(query.error) ? query.data : undefined;
  return (
    <section aria-label={t("inventoryMovements")} className="min-w-0 space-y-4">
      <p className="text-sm text-slate-600">{t("inventoryHistoryHelp")}</p>
      <InventoryFilters history />
      <button
        className={button}
        type="button"
        disabled={query.isFetching}
        onClick={() => void query.refetch()}
      >
        {t("refresh")}
      </button>
      {query.isPending && <p role="status">{t("loading")}</p>}
      <InventoryError error={query.error} stale={Boolean(data)} />
      {data && (
        <>
          {!query.isError && !data.rows.length && <p>{t("inventoryEmpty")}</p>}
          {!data.order_references_visible && (
            <p className="text-sm text-slate-600">{t("inventoryOrderRestricted")}</p>
          )}
          <ul className="min-w-0 space-y-3">
            {data.rows.map((row) => (
              <li
                key={row.id}
                className="min-w-0 space-y-3 rounded-2xl border border-slate-200 bg-white p-4"
              >
                <div className="flex flex-wrap justify-between gap-2">
                  <h2 className="break-words font-bold">
                    {row.product_name} · {row.sku}
                  </h2>
                  <span className="text-sm">{t(kinds[row.kind])}</span>
                </div>
                <UnitBasis row={row} />
                <p className="break-words text-sm">{row.location_path.join(" / ")}</p>
                {row.location_is_system_unallocated && (
                  <p className="text-sm font-semibold text-amber-900">{t("locationVirtual")}</p>
                )}
                <p className="text-sm text-slate-600">
                  <time dateTime={row.created_at}>
                    {new Intl.DateTimeFormat(language, {
                      timeZone: "UTC",
                      dateStyle: "medium",
                      timeStyle: "short",
                    }).format(new Date(row.created_at))}
                  </time>{" "}
                  UTC
                </p>
                <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                  {(
                    [
                      ["inventoryOnHand", row.delta_on_hand, row.after_on_hand],
                      ["inventoryReserved", row.delta_reserved, row.after_reserved],
                      ["inventoryNonSellable", row.delta_non_sellable, row.after_non_sellable],
                      ["inventoryPicked", row.delta_picked, row.after_picked],
                    ] as const
                  ).map(([key, delta, after]) => (
                    <div key={key}>
                      <dt className="text-slate-600">{t(key)}</dt>
                      <dd className="font-bold tabular-nums">
                        {delta > 0 ? "+" : ""}
                        {formatNumber(delta)}
                      </dd>
                      <dd className="text-slate-600">
                        {t("inventoryAfter", { count: formatNumber(after) })}
                      </dd>
                    </div>
                  ))}
                </dl>
                <p className="break-words text-sm text-slate-600">
                  {t("inventoryAuthor")}:{" "}
                  {row.actor?.name ?? (row.actor ? `#${row.actor.id}` : t("inventoryNotReported"))}
                  {row.operator
                    ? ` · ${t("inventoryOperator")}: ${row.operator.name ?? `#${row.operator.id}`}`
                    : ""}
                </p>
                <p className="text-xs text-slate-600">
                  {t("inventoryCurrentNames")} · {t("inventoryCommandId")}: {row.command_id}
                </p>
                {row.reason && (
                  <p className="break-words text-sm">
                    {t("inventoryReason")}: {row.reason}
                  </p>
                )}
                {row.reference && (
                  <p className="break-words text-sm">
                    {t("inventoryReference")}: {row.reference}
                  </p>
                )}
                {ordersReadable && data?.order_references_visible && row.order_number && (
                  <a
                    className={`${button} inline-flex max-w-full items-center break-all`}
                    href={`?${orderSearch(row.order_number)}`}
                    onClick={(event) => follow(event, row.order_number!)}
                  >
                    {t("inventoryOpenOrder", { number: row.order_number })}
                  </a>
                )}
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
    </section>
  );
}
