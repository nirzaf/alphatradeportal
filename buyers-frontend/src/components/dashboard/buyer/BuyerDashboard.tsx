import { useSearchParams } from "react-router-dom";
import type { BusinessContent, PortalData, Product, User } from "@alphatrade/shared";
import {
  localizeStatus,
  localizeCategory,
  ResponsiveTable,
  resolveLocalizedProductField,
  resolveLocalizedText,
  useLanguage,
} from "@alphatrade/shared";
import {
  Check,
  CircleDollarSign,
  Clock3,
  ChevronRight,
  Heart,
  LayoutDashboard,
  PackageCheck,
  Plus,
  RefreshCw,
  Search,
  ShoppingBag,
  Truck,
  UserCheck,
} from "lucide-react";
import InvoiceActions from "@/components/common/InvoiceActions";
import type { TrackingOrder } from "@/components/common/TrackingDrawer";

function Metric({
  icon,
  label,
  value,
  foot,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  foot: React.ReactNode;
}) {
  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col justify-between shadow-2xs">
      <div className="flex items-center justify-between">
        <span
          className="size-9 rounded-xl bg-brand-soft text-brand grid place-items-center"
          aria-hidden="true"
        >
          {icon}
        </span>
        <small className="text-[10px] font-black tracking-wider text-slate-400 uppercase">
          {label}
        </small>
      </div>
      <div className="my-3">
        <p className="text-xs text-slate-500 font-medium mb-1">{label}</p>
        <h3 className="font-display font-extrabold text-2xl text-ink tracking-tight tabular-nums">
          {value}
        </h3>
      </div>
      <div className="text-[11px] text-slate-400 font-medium flex items-center gap-1.5 pt-2 border-t border-slate-100">
        <span className="size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
        <span>{foot}</span>
      </div>
    </div>
  );
}

function PanelHead({
  kicker,
  title,
  action,
}: {
  kicker: string;
  title: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between pb-3 mb-4 border-b border-slate-100">
      <div>
        <span className="block text-[10px] font-black uppercase tracking-wider text-brand mb-0.5">
          {kicker}
        </span>
        <h2 className="font-display font-extrabold text-base text-ink tracking-tight">{title}</h2>
      </div>
      {action}
    </div>
  );
}

type Props = {
  user: Pick<User, "name"> & Partial<Pick<User, "role">>;
  portalData: PortalData;
  isFetching: boolean;
  setView: (v: "catalog" | "buyer") => void;
  setTrackingOrder: (order: TrackingOrder) => void;
  businessContent: BusinessContent;
  favoriteIds?: readonly number[];
  favoriteProducts?: Product[];
  favoriteProductsLoading?: boolean;
  favoriteProductsError?: boolean;
  onOpenProduct?: (product: Product) => void;
};

type BuyerSection = "overview" | "orders" | "saved" | "reorders";

export default function BuyerDashboard({
  user,
  portalData,
  isFetching,
  setView,
  setTrackingOrder,
  businessContent,
  favoriteIds = [],
  favoriteProducts = [],
  favoriteProductsLoading = false,
  favoriteProductsError = false,
  onOpenProduct = () => undefined,
}: Props) {
  const { t, language, formatCurrency, formatNumber, formatDate } = useLanguage();
  const isSuperAdminSupport = user.role === "super_admin";
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedSection = searchParams.get("buyerSection") as BuyerSection | null;
  const validSections: BuyerSection[] = ["overview", "orders", "saved", "reorders"];
  const section: BuyerSection = validSections.includes(requestedSection as BuyerSection)
    ? (requestedSection as BuyerSection)
    : "overview";
  const orderSearch = searchParams.get("buyerOrderSearch") ?? "";

  function updateQuery(updates: Record<string, string | undefined>) {
    setSearchParams(
      (current) => {
        const params = new URLSearchParams(current);
        Object.entries(updates).forEach(([key, value]) =>
          value ? params.set(key, value) : params.delete(key),
        );
        return params.toString() === current.toString() ? current : params;
      },
      { replace: true },
    );
  }
  function setSection(next: BuyerSection) {
    updateQuery({ buyerSection: next === "overview" ? undefined : next });
  }
  function setOrderSearch(next: string) {
    updateQuery({ buyerOrderSearch: next });
  }

  const liveOrders = portalData.orders.map((o) => ({
    id: o.id,
    date: formatDate(o.date),
    items: Number(o.items),
    amount: formatCurrency(Number(o.amount)),
    status: localizeStatus(o.status, language),
    raw_status: o.status,
    invoice_available: o.invoice_available,
    invoice_generated_at: o.invoice_generated_at,
  }));
  const filteredOrders = liveOrders.filter((order) =>
    order.id.toString().toLowerCase().includes(orderSearch.trim().toLowerCase()),
  );
  const totalSpend = portalData.orders.reduce((sum, order) => sum + Number(order.amount), 0);
  const monthBuckets = Array.from({ length: 6 }, (_, index) => {
    const date = new Date();
    date.setDate(1);
    date.setMonth(date.getMonth() - 5 + index);
    return {
      date,
      label: new Intl.DateTimeFormat(language === "en" ? "en-LK" : language + "-LK", {
        month: "short",
      }).format(date),
      total: 0,
    };
  });
  portalData.orders.forEach((order) => {
    const date = new Date(order.date);
    const bucket = monthBuckets.find(
      (month) =>
        month.date.getFullYear() === date.getFullYear() &&
        month.date.getMonth() === date.getMonth(),
    );
    if (bucket) bucket.total += Number(order.amount);
  });
  const maxMonthlySpend = Math.max(...monthBuckets.map((month) => month.total), 1);
  const monthlySpend = monthBuckets.map((month) => ({
    ...month,
    height: month.total ? Math.max(8, (month.total / maxMonthlySpend) * 100) : 0,
  }));
  const chartSummary = t("monthlySpendChartSummary", { total: formatCurrency(totalSpend) });

  return (
    <div className="min-h-[calc(100dvh-114px)] grid grid-cols-1 md:grid-cols-[230px_1fr] bg-slate-100/60">
      <aside className="hidden md:flex flex-col justify-between bg-white border-r border-slate-200 p-5">
        <div className="space-y-6">
          <div>
            <span className="block text-[11px] font-black uppercase tracking-wider text-brand mb-1">
              {t("buyerPortal")}
            </span>
            <h2 className="font-display font-extrabold text-lg text-ink">{t("buyerPortal")}</h2>
          </div>
          <nav aria-label={t("portalNavigation")} className="space-y-1">
            {[
              {
                id: "overview" as const,
                label: t("overview"),
                icon: <LayoutDashboard size={18} />,
              },
              { id: "orders" as const, label: t("myOrders"), icon: <ShoppingBag size={18} /> },
              { id: "saved" as const, label: t("savedProducts"), icon: <Heart size={18} /> },
              { id: "reorders" as const, label: t("reorderLists"), icon: <RefreshCw size={18} /> },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                className={`w-full min-h-11 px-3.5 py-2.5 rounded-xl font-bold text-xs flex items-center gap-3 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${section === item.id ? "bg-brand text-white shadow-xs" : "text-slate-600 hover:bg-slate-50"}`}
                onClick={() => setSection(item.id)}
              >
                {item.icon} {item.label}
              </button>
            ))}
          </nav>
        </div>
        <div
          className={`p-3 rounded-xl border flex items-center gap-2.5 ${isSuperAdminSupport ? "border-violet-200 bg-violet-50/60 text-violet-900" : "border-emerald-200 bg-emerald-50/50 text-emerald-800"}`}
          role={isSuperAdminSupport ? "status" : undefined}
        >
          <UserCheck
            size={20}
            className={`shrink-0 ${isSuperAdminSupport ? "text-violet-600" : "text-emerald-600"}`}
            aria-hidden="true"
          />
          <div className="min-w-0">
            <b className="block text-xs font-bold text-slate-900 truncate">
              {isSuperAdminSupport ? t("superAdminSupportView") : t("verifiedBuyer")}
            </b>
            <small
              className={`block text-[10px] font-medium truncate ${isSuperAdminSupport ? "text-violet-700" : "text-emerald-700"}`}
            >
              {isSuperAdminSupport ? t("superAdminSupportViewDesc") : t("activeTradeAccount")}
            </small>
          </div>
        </div>
      </aside>

      <div className="p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6">
        {section === "overview" ? (
          <>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div>
                <span className="block text-[11px] font-black uppercase tracking-wider text-brand mb-1">
                  {t("buyerDashboard")}
                </span>
                <h1
                  data-feedback-sensitive
                  className="font-display font-extrabold text-2xl sm:text-3xl text-ink tracking-tight"
                >
                  {t("goodMorning", { name: user.name })}
                </h1>
                <p className="text-xs sm:text-sm text-slate-500 mt-1">{t("buyerDashboardDesc")}</p>
              </div>
              <button
                type="button"
                className="inline-flex min-h-11 items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors shadow-xs shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                onClick={() => setView("catalog")}
              >
                <Plus size={16} aria-hidden="true" /> {t("createNewOrder")}
              </button>
            </div>

            {isFetching ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {Array(4)
                  .fill(0)
                  .map((_, i) => (
                    <div
                      key={i}
                      className="h-32 rounded-2xl bg-white border border-slate-200 animate-pulse"
                    />
                  ))}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <Metric
                  icon={<CircleDollarSign size={20} />}
                  label={t("recordedSpend")}
                  value={formatCurrency(totalSpend)}
                  foot={t("submittedOrders")}
                />
                <Metric
                  icon={<ShoppingBag size={20} />}
                  label={t("ordersOnRecord")}
                  value={formatNumber(liveOrders.length)}
                  foot={t("submittedOrders")}
                />
                <Metric
                  icon={<Truck size={20} />}
                  label={t("inTransit")}
                  value={formatNumber(
                    liveOrders.filter((o) => o.raw_status === "processing").length,
                  )}
                  foot={t("estimatedArrival")}
                />
                <Metric
                  icon={<Clock3 size={20} />}
                  label={t("accountStatus")}
                  value={t("active")}
                  foot={resolveLocalizedText(
                    businessContent.localized?.finance_contact_message ??
                      businessContent.finance_contact_message,
                    language,
                  )}
                />
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <section className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs flex flex-col justify-between">
                <PanelHead
                  kicker={t("purchasing")}
                  title={t("monthlySpend")}
                  action={t("lastSixMonths")}
                />
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between mb-4">
                  <div>
                    <small className="block text-[10px] font-black uppercase text-slate-400 tracking-wider">
                      {t("totalSpend")}
                    </small>
                    <b className="font-display font-extrabold text-xl text-ink tabular-nums">
                      {formatCurrency(totalSpend)}
                    </b>
                  </div>
                </div>
                <div
                  className="h-44 flex items-end gap-3 pt-4 border-t border-slate-100"
                  role="img"
                  aria-label={chartSummary}
                >
                  <div className="flex-1 flex items-end justify-between gap-2 h-full">
                    {monthlySpend.map((month, i) => (
                      <div
                        key={month.label}
                        className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end"
                      >
                        <span
                          title={`${month.label}: ${formatCurrency(month.total)}`}
                          style={{ transform: `scaleY(${month.height / 100})` }}
                          className={`h-full w-full max-w-[36px] origin-bottom rounded-t-lg transition-[transform,background-color] ${i === monthlySpend.length - 1 ? "bg-brand" : "bg-slate-200 hover:bg-slate-300"}`}
                        />
                        <small className="text-[10px] font-bold text-slate-400 uppercase">
                          {month.label}
                        </small>
                      </div>
                    ))}
                  </div>
                </div>
                <table className="sr-only">
                  <caption>{t("monthlySpendTable")}</caption>
                  <thead>
                    <tr>
                      <th>{t("date")}</th>
                      <th>{t("amount")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {monthlySpend.map((month) => (
                      <tr key={month.label}>
                        <th scope="row">{month.label}</th>
                        <td>{formatCurrency(month.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>

              <section className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs flex flex-col justify-between">
                <PanelHead kicker={t("liveOrder")} title={t("deliveryProgress")} />
                {liveOrders[0] ? (
                  <div className="space-y-4">
                    <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-600">
                        {t("order")} #{liveOrders[0].id}
                      </span>
                      <b className="font-display font-extrabold text-sm text-ink tabular-nums">
                        {liveOrders[0].amount}
                      </b>
                    </div>
                    <div className="space-y-3 py-2">
                      {(() => {
                        const status = liveOrders[0]?.raw_status || "";
                        const isPrep =
                          status === "processing" ||
                          status === "dispatched" ||
                          status === "delivered";
                        const isShipped = status === "dispatched" || status === "delivered";
                        const isDelivered = status === "delivered";
                        return (
                          <>
                            <div className="flex items-center gap-3 text-xs">
                              <span className="size-6 rounded-full bg-emerald-500 text-white grid place-items-center text-xs font-bold">
                                <Check size={13} />
                              </span>
                              <div>
                                <b className="block font-bold text-ink">{t("orderConfirmed")}</b>
                                <small className="text-slate-400">{liveOrders[0]?.date}</small>
                              </div>
                            </div>
                            <div className="flex items-center gap-3 text-xs">
                              <span
                                className={`size-6 rounded-full grid place-items-center text-xs font-bold ${isPrep ? "bg-emerald-500 text-white" : "bg-slate-100 text-slate-400"}`}
                              >
                                {isPrep ? <Check size={13} /> : <Truck size={13} />}
                              </span>
                              <div>
                                <b className="block font-bold text-ink">{t("preparingOrder")}</b>
                                <small className="text-slate-400">{t("packingItems")}</small>
                              </div>
                            </div>
                            <div className="flex items-center gap-3 text-xs">
                              <span
                                className={`size-6 rounded-full grid place-items-center text-xs font-bold ${isShipped ? "bg-emerald-500 text-white" : "bg-slate-100 text-slate-400"}`}
                              >
                                {isShipped ? <Check size={13} /> : <Truck size={13} />}
                              </span>
                              <div>
                                <b className="block font-bold text-ink">{t("outForDelivery")}</b>
                                <small className="text-slate-400">{t("expectedTomorrow")}</small>
                              </div>
                            </div>
                            <div className="flex items-center gap-3 text-xs">
                              <span
                                className={`size-6 rounded-full grid place-items-center text-xs font-bold ${isDelivered ? "bg-emerald-500 text-white" : "bg-slate-100 text-slate-400"}`}
                              >
                                {isDelivered ? <Check size={13} /> : <PackageCheck size={13} />}
                              </span>
                              <div>
                                <b className="block font-bold text-ink">{t("delivered")}</b>
                              </div>
                            </div>
                          </>
                        );
                      })()}
                    </div>
                    <button
                      type="button"
                      className="w-full min-h-11 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                      onClick={() => setTrackingOrder(liveOrders[0])}
                    >
                      {t("tracking")}
                    </button>
                  </div>
                ) : (
                  <div className="py-12 text-center text-slate-400 space-y-2">
                    <PackageCheck size={36} className="mx-auto text-slate-300" />
                    <h3 className="font-display font-bold text-sm text-ink">{t("noDeliveries")}</h3>
                    <p className="text-xs text-slate-500">{t("ordersWillAppear")}</p>
                  </div>
                )}
              </section>
            </div>

            <section className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs">
              <PanelHead
                kicker={t("orderHistory")}
                title={t("recentOrders")}
                action={
                  <button
                    type="button"
                    onClick={() => setSection("orders")}
                    className="min-h-11 rounded-lg px-3 text-xs font-bold text-slate-500 hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    {t("viewAllOrders")}
                  </button>
                }
              />
              <ResponsiveTable
                caption={t("recentOrders")}
                rows={liveOrders.slice(0, 5)}
                getRowKey={(order) => order.id}
                empty={
                  <>
                    <h3 className="font-display font-bold text-sm text-ink">{t("noOrders")}</h3>
                    <p className="text-xs text-slate-500">{t("ordersWillAppear")}</p>
                  </>
                }
                columns={[
                  { key: "order", label: t("order"), render: (order) => <b>#{order.id}</b> },
                  { key: "date", label: t("date"), render: (order) => order.date },
                  {
                    key: "items",
                    label: t("items"),
                    render: (order) => `${formatNumber(order.items)} ${t("cases")}`,
                  },
                  { key: "amount", label: t("amount"), render: (order) => <b>{order.amount}</b> },
                  {
                    key: "status",
                    label: t("status"),
                    render: (order) => <span>{order.status}</span>,
                  },
                  {
                    key: "action",
                    label: t("actions"),
                    className:
                      "w-[1%] whitespace-nowrap max-tablet:w-auto max-tablet:whitespace-normal",
                    render: (order) => (
                      <div className="flex items-center justify-end gap-2">
                        {order.invoice_available && (
                          <InvoiceActions orderNumber={order.id} compact />
                        )}
                        <button
                          type="button"
                          className="size-11 rounded-xl hover:bg-slate-100 text-slate-500 hover:text-slate-900 grid place-items-center cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-brand focus-visible:outline-offset-2"
                          aria-label={`${t("tracking")} ${order.id}`}
                          onClick={() => setTrackingOrder(order)}
                        >
                          <ChevronRight size={18} aria-hidden="true" />
                        </button>
                      </div>
                    ),
                  },
                ]}
              />
            </section>
          </>
        ) : (
          <div className="space-y-6">
            <div>
              <span className="block text-[11px] font-black uppercase tracking-wider text-brand mb-1">
                {section === "orders"
                  ? t("myOrders")
                  : section === "saved"
                    ? t("savedProducts")
                    : t("reorderLists")}
              </span>
              <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-ink tracking-tight">
                {section === "orders"
                  ? t("myOrders")
                  : section === "saved"
                    ? t("savedProducts")
                    : t("reorderLists")}
              </h1>
            </div>
            {section === "orders" && (
              <section className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs space-y-4">
                <div className="flex items-center">
                  <label className="flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-200 bg-slate-50 focus-within:bg-white focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20 w-full max-w-sm">
                    <Search size={16} className="text-slate-400 shrink-0" aria-hidden="true" />
                    <span className="sr-only">{t("searchOrders")}</span>
                    <input
                      name="order-search"
                      value={orderSearch}
                      onChange={(event) => setOrderSearch(event.target.value)}
                      placeholder={t("searchOrders")}
                      aria-label={t("searchOrders")}
                      autoComplete="off"
                      spellCheck={false}
                      className="w-full border-0 bg-transparent text-xs text-ink outline-none"
                    />
                  </label>
                </div>
                <ResponsiveTable
                  caption={t("myOrders")}
                  rows={filteredOrders}
                  getRowKey={(order) => order.id}
                  empty={
                    <>
                      <h3 className="font-display font-bold text-sm text-ink">{t("noOrders")}</h3>
                      <p className="text-xs text-slate-500">{t("ordersWillAppear")}</p>
                    </>
                  }
                  columns={[
                    {
                      key: "order",
                      label: t("order"),
                      render: (order) => <span className="font-bold text-brand">#{order.id}</span>,
                    },
                    { key: "date", label: t("date"), render: (order) => order.date },
                    {
                      key: "items",
                      label: t("items"),
                      render: (order) => `${formatNumber(order.items)} ${t("cases")}`,
                    },
                    {
                      key: "amount",
                      label: t("totalSpend"),
                      render: (order) => <b>{order.amount}</b>,
                    },
                    {
                      key: "status",
                      label: t("status"),
                      render: (order) => <span>{order.status}</span>,
                    },
                    {
                      key: "invoice",
                      label: t("invoice"),
                      className:
                        "w-[1%] whitespace-nowrap max-tablet:w-auto max-tablet:whitespace-normal",
                      render: (order) =>
                        order.invoice_available ? (
                          <InvoiceActions orderNumber={order.id} />
                        ) : (
                          <span className="text-xs text-slate-400">{t("invoiceUnavailable")}</span>
                        ),
                    },
                  ]}
                />
              </section>
            )}
            {section === "saved" &&
              (favoriteProductsLoading && favoriteProducts.length === 0 ? (
                <div
                  className="py-16 text-center text-slate-400 space-y-3 bg-white rounded-2xl border border-slate-200 p-8 shadow-2xs"
                  role="status"
                  aria-live="polite"
                >
                  <RefreshCw size={36} className="mx-auto animate-spin text-slate-300" />
                  <p className="text-sm font-bold text-ink">{t("loadingPortal")}</p>
                </div>
              ) : favoriteProductsError && favoriteProducts.length === 0 ? (
                <div
                  className="py-16 text-center text-red-700 space-y-3 bg-white rounded-2xl border border-red-200 p-8 shadow-2xs"
                  role="alert"
                >
                  <p className="text-sm font-bold">{t("unableLoadCatalog")}</p>
                </div>
              ) : favoriteIds.length === 0 ? (
                <div className="py-16 text-center text-slate-400 space-y-3 bg-white rounded-2xl border border-slate-200 p-8 shadow-2xs">
                  <Heart size={36} className="mx-auto text-slate-300" />
                  <h3 className="font-display font-bold text-sm text-ink">
                    {t("noSavedProducts")}
                  </h3>
                  <p className="text-xs text-slate-500 max-w-xs mx-auto">{t("saveProductsDesc")}</p>
                  <button
                    type="button"
                    className="min-h-11 px-5 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                    onClick={() => setView("catalog")}
                  >
                    {t("browseCatalog")}
                  </button>
                </div>
              ) : favoriteProducts.length > 0 ? (
                <section
                  className="grid grid-cols-1 sm:grid-cols-2 gap-4"
                  aria-label={t("savedProducts")}
                >
                  {favoriteProducts.map((product) => {
                    const displayName = resolveLocalizedProductField(
                      product.localized,
                      language,
                      "name",
                      product.name,
                    );
                    return (
                      <button
                        key={product.id}
                        type="button"
                        className="min-h-28 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-2xs transition-colors hover:border-brand/40 hover:bg-brand-soft/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                        onClick={() => onOpenProduct(product)}
                        aria-label={`${t("productDetail")}: ${displayName}`}
                      >
                        <span className="block truncate font-display text-sm font-extrabold text-ink">
                          {displayName}
                        </span>
                        <span className="mt-1 block text-xs font-medium text-slate-500">
                          {localizeCategory(product.category, language, product.categoryLocalized)}
                        </span>
                        <span className="mt-3 block text-sm font-extrabold tabular-nums text-brand">
                          {formatCurrency(product.price)}
                        </span>
                      </button>
                    );
                  })}
                </section>
              ) : (
                <div className="py-16 text-center text-slate-400 space-y-3 bg-white rounded-2xl border border-slate-200 p-8 shadow-2xs">
                  <p className="text-sm font-bold text-ink">{t("unableLoadCatalog")}</p>
                </div>
              ))}
            {section === "reorders" && (
              <div className="py-16 text-center text-slate-400 space-y-3 bg-white rounded-2xl border border-slate-200 p-8 shadow-2xs">
                <RefreshCw size={36} className="mx-auto text-slate-300" />
                <h3 className="font-display font-bold text-sm text-ink">{t("noReorderLists")}</h3>
                <p className="text-xs text-slate-500 max-w-xs mx-auto">{t("reorderListsDesc")}</p>
                <button
                  type="button"
                  className="min-h-11 px-5 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                  onClick={() => setView("catalog")}
                >
                  {t("browseCatalog")}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
