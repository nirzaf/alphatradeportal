import { Pagination, ResponsiveTable, localizeStatus, useLanguage } from "@alphatrade/shared";
import type { AdminOrderRow } from "@alphatrade/shared";
import { Eye, Search } from "lucide-react";

type Props = {
  orders: AdminOrderRow[];
  loading: boolean;
  error: string;
  page: number;
  totalCount: number;
  search: string;
  status: string;
  onSearch: (value: string) => void;
  onStatus: (value: string) => void;
  onOpenOrder: (id: number) => void;
  onPage: (page: number) => void;
};

export default function OrdersSection({
  orders,
  loading,
  error,
  page,
  totalCount,
  search,
  status,
  onSearch,
  onStatus,
  onOpenOrder,
  onPage,
}: Props) {
  const { t, language, formatCurrency, formatDate, formatNumber } = useLanguage();
  const safeOrders = orders || [];

  const getStatusBadge = (orderStatus: string) => {
    switch (orderStatus) {
      case "submitted":
        return "bg-amber-50 text-amber-700 border-amber-200";
      case "approved":
      case "processing":
        return "bg-blue-50 text-blue-700 border-blue-200";
      case "dispatched":
        return "bg-purple-50 text-purple-700 border-purple-200";
      case "delivered":
        return "bg-emerald-50 text-emerald-700 border-emerald-200";
      case "rejected":
      case "cancelled":
        return "bg-red-50 text-red-700 border-red-200";
      default:
        return "bg-slate-50 text-slate-700 border-slate-200";
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="block text-xs font-extrabold tracking-[0.14em] uppercase text-brand-dark mb-1">
            {t("adminConsole")}
          </span>
          <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-ink tracking-tight">
            {t("orderManagement")}
          </h1>
          <p className="text-sm text-slate-600 mt-1">{t("orderManagementDesc")}</p>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl border border-slate-200 bg-white shadow-xs">
          <b className="font-display font-extrabold text-2xl text-ink block tabular-nums">
            {formatNumber(totalCount)}
          </b>
          <small className="text-xs font-semibold text-slate-500">{t("totalOrders")}</small>
        </div>
        <div className="p-4 rounded-2xl border border-amber-200 bg-amber-50/40 shadow-xs">
          <b className="font-display font-extrabold text-2xl text-amber-800 block tabular-nums">
            {formatNumber(safeOrders.filter((order) => order.status === "submitted").length)}
          </b>
          <small className="text-xs font-semibold text-amber-700">{t("pending")}</small>
        </div>
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        {error && (
          <div
            className="p-3 m-4 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs"
            role="alert"
          >
            {error}
          </div>
        )}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-4 sm:p-5 border-b border-slate-100">
          <label className="relative flex-1 flex items-center h-11 px-3 rounded-xl border border-slate-200 bg-slate-50/50 focus-within:bg-white focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20 transition-colors">
            <Search size={16} className="text-slate-400 shrink-0" aria-hidden="true" />
            <span className="sr-only">{t("searchOrders")}</span>
            <input
              name="order-search"
              value={search}
              onChange={(event) => onSearch(event.target.value)}
              placeholder={t("searchOrders")}
              autoComplete="off"
              spellCheck={false}
              className="w-full bg-transparent border-0 outline-none text-xs text-ink px-2"
            />
          </label>
          <select
            name="order-status-filter"
            value={status}
            onChange={(event) => onStatus(event.target.value)}
            aria-label={t("status")}
            className="h-11 px-3 rounded-xl border border-slate-200 bg-slate-50/50 text-xs font-semibold text-slate-700 focus-visible:bg-white focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <option value="">{t("allStatuses")}</option>
            {[
              "submitted",
              "approved",
              "processing",
              "dispatched",
              "delivered",
              "rejected",
              "cancelled",
            ].map((option) => (
              <option key={option} value={option}>
                {localizeStatus(option, language)}
              </option>
            ))}
          </select>
        </div>

        <ResponsiveTable<AdminOrderRow>
          caption={t("orderManagement")}
          loading={loading}
          loadingLabel={t("loadingOrders")}
          rows={safeOrders}
          getRowKey={(order) => order.id}
          empty={
            <div className="py-12 text-center">
              <h3 className="font-display font-bold text-base text-ink mb-1">{t("noOrders")}</h3>
              <p className="text-xs text-slate-500">{t("tryAnother")}</p>
            </div>
          }
          columns={[
            {
              key: "order",
              label: t("order"),
              render: (order) => (
                <button
                  className="inline-flex items-center gap-1.5 min-h-11 px-2 text-brand font-bold text-xs hover:underline cursor-pointer border-0 bg-transparent rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  onClick={() => onOpenOrder(order.id)}
                  aria-label={`${t("orderDetail")} ${order.order_number}`}
                >
                  <Eye size={14} aria-hidden="true" />
                  {order.order_number}
                </button>
              ),
            },
            { key: "business", label: t("business"), render: (order) => order.business ?? "—" },
            { key: "date", label: t("date"), render: (order) => formatDate(order.created_at) },
            { key: "items", label: t("items"), render: (order) => formatNumber(order.items) },
            {
              key: "amount",
              label: t("amount"),
              render: (order) => (
                <span className="tabular-nums">{formatCurrency(Number(order.total))}</span>
              ),
            },
            {
              key: "status",
              label: t("status"),
              render: (order) => (
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${getStatusBadge(order.status)}`}
                >
                  {localizeStatus(order.status, language)}
                </span>
              ),
            },
          ]}
        />
        <Pagination
          page={page}
          pageSize={10}
          totalCount={totalCount}
          disabled={loading}
          onPageChange={onPage}
        />
      </section>
    </div>
  );
}
