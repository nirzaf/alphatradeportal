import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import {
  localizeStatus,
  Pagination,
  queryKeys,
  ResponsiveTable,
  useLanguage,
} from "@alphatrade/shared";
import { getMyOrders } from "@/api/orders";
import InvoiceActions from "@/components/common/InvoiceActions";

export default function BuyerOrders() {
  const { t, language, formatDate, formatCurrency, formatNumber } = useLanguage();
  const [params, setParams] = useSearchParams();
  const rawPage = Number(params.get("buyerOrderPage") ?? 1);
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const search = params.get("buyerOrderSearch") ?? "";
  const query = useQuery({
    queryKey: queryKeys.buyerOrders({ page, search: search.trim() }),
    queryFn: ({ signal }) => getMyOrders({ page, search, signal }),
    retry: 0,
  });
  function update(page: number, search: string, replace = false) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (page === 1) next.delete("buyerOrderPage");
        else next.set("buyerOrderPage", String(page));
        if (search) next.set("buyerOrderSearch", search);
        else next.delete("buyerOrderSearch");
        return next;
      },
      { replace },
    );
  }
  const count = query.data?.totalCount ?? 0;
  useEffect(() => {
    if (!query.isSuccess || query.data.totalCount == null) return;
    const lastPage = Math.max(1, Math.ceil(query.data.totalCount / 10));
    if (page <= lastPage) return;
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (lastPage === 1) next.delete("buyerOrderPage");
        else next.set("buyerOrderPage", String(lastPage));
        return next;
      },
      { replace: true },
    );
  }, [page, query.isSuccess, query.data?.totalCount, setParams]);
  return (
    <section
      className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
      aria-label={t("myOrders")}
    >
      <label className="block text-sm font-bold">
        {t("searchOrders")}
        <input
          className="block w-full min-h-11 border rounded-xl px-3 mt-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          type="text"
          name="order-search"
          autoComplete="off"
          spellCheck={false}
          value={search}
          onChange={(event) => update(1, event.target.value, true)}
        />
      </label>
      {query.isPending ? (
        <p role="status">{t("loadingPortal")}</p>
      ) : query.isError ? (
        <div role="alert">
          <p>{t("unableLoad")}</p>
          <button type="button" className="min-h-11 px-3" onClick={() => void query.refetch()}>
            {t("retry")}
          </button>
        </div>
      ) : (
        <>
          <ResponsiveTable
            caption={t("myOrders")}
            rows={query.data.orders}
            getRowKey={(order) => order.id}
            empty={<p>{search.trim() ? t("buyerOrdersNoMatches") : t("noOrders")}</p>}
            columns={[
              { key: "id", label: t("order"), render: (order) => `#${order.id}` },
              { key: "date", label: t("date"), render: (order) => formatDate(order.date) },
              {
                key: "items",
                label: t("items"),
                render: (order) => `${formatNumber(order.items)} ${t("cases")}`,
              },
              {
                key: "amount",
                label: t("totalSpend"),
                render: (order) => formatCurrency(order.amount),
              },
              {
                key: "status",
                label: t("status"),
                render: (order) => localizeStatus(order.status, language),
              },
              {
                key: "invoice",
                label: t("invoice"),
                render: (order) =>
                  order.invoice_available ? (
                    <InvoiceActions orderNumber={order.id} />
                  ) : (
                    t("invoiceUnavailable")
                  ),
              },
            ]}
          />
          {search && (
            <button type="button" className="min-h-11 px-3" onClick={() => update(1, "")}>
              {t("clearSearch")}
            </button>
          )}
          <Pagination
            page={page}
            pageSize={10}
            totalCount={count}
            disabled={query.isFetching}
            onPageChange={(next) => update(next, search)}
          />
        </>
      )}
    </section>
  );
}
