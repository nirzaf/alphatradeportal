import { Link, useSearchParams } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import type { BusinessContent, PortalData, Product, User } from "@alphatrade/shared";
import {
  localizeStatus,
  localizeCategory,
  sellingUnitLabel,
  ResponsiveTable,
  resolveLocalizedProductField,
  resolveLocalizedText,
  useLanguage,
  useUpdateBlocker,
} from "@alphatrade/shared";
import {
  CircleDollarSign,
  ClipboardList,
  Clock3,
  ChevronRight,
  Heart,
  LayoutDashboard,
  PackageCheck,
  Plus,
  RefreshCw,
  ShoppingBag,
  Truck,
  UserCheck,
} from "lucide-react";
import BuyerOrders from "./BuyerOrders";
import BuyerClaims from "./BuyerClaims";
import InvoiceActions from "@/components/common/InvoiceActions";
import type { TrackingOrder } from "@/components/common/TrackingDrawer";
import {
  getBuyerNotificationPreferences,
  patchBuyerNotificationPreferences,
  type BuyerNotificationPreferences,
} from "@/api/buyerFeatures";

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
  user: Pick<User, "name"> & Partial<Pick<User, "id" | "role">>;
  portalData: PortalData;
  isFetching: boolean;
  overviewUnavailable?: boolean;
  setTrackingOrder: (order: TrackingOrder) => void;
  businessContent: BusinessContent;
  favoriteIds?: readonly number[];
  favoriteProducts?: Product[];
  favoriteProductsLoading?: boolean;
  favoriteProductsError?: boolean;
  favoriteProductsRefetch?: () => unknown;
  onOpenProduct?: (product: Product) => void;
  onOpenCart?: () => void;
};

type BuyerSection = "overview" | "orders" | "saved" | "reorders" | "claims";

export default function BuyerDashboard({
  user,
  portalData,
  isFetching,
  overviewUnavailable,
  setTrackingOrder,
  businessContent,
  favoriteIds = [],
  favoriteProducts = [],
  favoriteProductsLoading = false,
  favoriteProductsError = false,
  favoriteProductsRefetch = () => undefined,
  onOpenProduct = () => undefined,
  onOpenCart,
}: Props) {
  const { t, language, formatCurrency, formatNumber, formatDate } = useLanguage();
  const isSuperAdminSupport = user.role === "super_admin";
  const [preferences, setPreferences] = useState<BuyerNotificationPreferences | null>(null);
  const preferencesBaseline = useRef<BuyerNotificationPreferences | null>(null);
  const preferencesScope = useRef<AbortSignal | null>(null);
  const [preferencesSaving, setPreferencesSaving] = useState(false);
  const [preferencesMessage, setPreferencesMessage] = useState<
    "preferencesSaved" | "preferencesFailed" | null
  >(null);
  const [preferencesLoadAttempt, setPreferencesLoadAttempt] = useState(0);
  const [preferencesLoadError, setPreferencesLoadError] = useState(false);
  useUpdateBlocker(
    Boolean(
      preferences &&
      preferencesBaseline.current &&
      JSON.stringify(preferences) !== JSON.stringify(preferencesBaseline.current),
    ),
    "dirty_form",
    "buyer_notifications",
  );
  const [searchParams] = useSearchParams();
  const requestedSection = searchParams.get("buyerSection") as BuyerSection | null;
  const validSections: BuyerSection[] = ["overview", "orders", "saved", "reorders", "claims"];
  const section: BuyerSection = validSections.includes(requestedSection as BuyerSection)
    ? (requestedSection as BuyerSection)
    : "overview";

  useEffect(() => {
    preferencesBaseline.current = null;
    setPreferences(null);
    setPreferencesSaving(false);
    setPreferencesMessage(null);
    setPreferencesLoadError(false);
    if (!user.id || user.role !== "buyer") {
      return;
    }
    const controller = new AbortController();
    preferencesScope.current = controller.signal;
    void getBuyerNotificationPreferences(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) {
          preferencesBaseline.current = value;
          setPreferences(value);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setPreferencesLoadError(true);
      });
    return () => controller.abort();
  }, [user.id, user.role, preferencesLoadAttempt]);

  async function savePreferences() {
    const scope = preferencesScope.current;
    if (!preferences || preferencesSaving || !scope || scope.aborted) return;
    setPreferencesSaving(true);
    setPreferencesMessage(null);
    try {
      const saved = await patchBuyerNotificationPreferences(preferences);
      if (scope.aborted) return;
      preferencesBaseline.current = saved;
      setPreferences(saved);
      setPreferencesMessage("preferencesSaved");
    } catch {
      if (scope.aborted) return;
      setPreferences(preferencesBaseline.current);
      setPreferencesMessage("preferencesFailed");
    } finally {
      if (!scope.aborted) setPreferencesSaving(false);
    }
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
  const totalSpend = portalData.spendingSummary?.total ?? 0;
  const monthBuckets = (portalData.spendingSummary?.months ?? []).map((month) => ({
    label: new Intl.DateTimeFormat(language === "en" ? "en-LK" : language + "-LK", {
      month: "short",
      timeZone: "UTC",
    }).format(new Date(month.month)),
    total: month.total,
  }));
  function sectionDestination(next: BuyerSection) {
    const params = new URLSearchParams(searchParams);
    params.set("view", "buyer");
    if (next === "overview") params.delete("buyerSection");
    else params.set("buyerSection", next);
    return { search: params.toString() };
  }
  function catalogDestination() {
    const params = new URLSearchParams(searchParams);
    params.delete("view");
    params.delete("buyerSection");
    params.delete("buyerOrder");
    return { search: params.toString() };
  }
  function orderDestination(orderNumber: string) {
    const params = new URLSearchParams(searchParams);
    params.set("view", "buyer");
    params.set("buyerSection", "orders");
    params.set("buyerOrder", orderNumber);
    return { search: params.toString() };
  }
  const maxMonthlySpend = Math.max(...monthBuckets.map((month) => month.total), 1);
  const monthlySpend = monthBuckets.map((month) => ({
    ...month,
    height: month.total ? Math.max(8, (month.total / maxMonthlySpend) * 100) : 0,
  }));
  const spendLabel = portalData.spendingSummary ? formatCurrency(totalSpend) : t("unavailable");
  const chartSummary = portalData.spendingSummary
    ? t("monthlySpendChartSummary", { total: spendLabel })
    : t("unavailable");

  return (
    <div className="min-h-[calc(100dvh-114px)] grid grid-cols-1 md:grid-cols-[230px_1fr] bg-slate-100/60">
      <aside className="flex flex-col justify-between bg-white border-r border-slate-200 p-3 md:p-5">
        <div className="space-y-6">
          <div className="hidden md:block">
            <span className="block text-[11px] font-black uppercase tracking-wider text-brand mb-1">
              {t("buyerPortal")}
            </span>
            <h2 className="font-display font-extrabold text-lg text-ink">{t("buyerPortal")}</h2>
          </div>
          <nav
            aria-label={t("portalNavigation")}
            className="grid grid-cols-2 gap-1 md:block md:space-y-1"
          >
            {[
              {
                id: "overview" as const,
                label: t("overview"),
                icon: <LayoutDashboard size={18} />,
              },
              { id: "orders" as const, label: t("myOrders"), icon: <ShoppingBag size={18} /> },
              { id: "saved" as const, label: t("savedProducts"), icon: <Heart size={18} /> },
              { id: "reorders" as const, label: t("reorderLists"), icon: <RefreshCw size={18} /> },
              { id: "claims" as const, label: t("claims"), icon: <ClipboardList size={18} /> },
            ].map((item) => (
              <Link
                key={item.id}
                to={sectionDestination(item.id)}
                aria-current={section === item.id ? "page" : undefined}
                className={`w-full min-h-11 px-3.5 py-2.5 rounded-xl font-bold text-xs flex items-center gap-3 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${section === item.id ? "bg-brand text-white shadow-xs" : "text-slate-600 hover:bg-slate-50"}`}
              >
                {item.icon} {item.label}
              </Link>
            ))}
          </nav>
        </div>
        <div
          className={`p-3 rounded-xl border hidden md:flex items-center gap-2.5 ${isSuperAdminSupport ? "border-violet-200 bg-violet-50/60 text-violet-900" : "border-emerald-200 bg-emerald-50/50 text-emerald-800"}`}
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
        {section === "overview" && !overviewUnavailable ? (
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
              <Link
                to={catalogDestination()}
                className="inline-flex min-h-11 items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors shadow-xs shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
              >
                <Plus size={16} aria-hidden="true" /> {t("createNewOrder")}
              </Link>
            </div>

            <nav aria-label={t("orderActions")} className="flex flex-wrap gap-2">
              <Link
                to={sectionDestination("orders")}
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                {t("viewAllOrders")}
              </Link>
              <Link
                to={sectionDestination("reorders")}
                className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                {t("buyAgain")}
              </Link>
              {onOpenCart && (
                <button
                  type="button"
                  onClick={onOpenCart}
                  className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  {t("openCart")}
                </button>
              )}
            </nav>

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
                  label={t("buyerSixMonthSpend")}
                  value={spendLabel}
                  foot={t("lastSixMonths")}
                />
                <Metric
                  icon={<ShoppingBag size={20} />}
                  label={t("ordersOnRecord")}
                  value={
                    portalData.stats?.totalOrders == null
                      ? t("unavailable")
                      : formatNumber(portalData.stats.totalOrders)
                  }
                  foot={t("ordersAllStatuses")}
                />
                <Metric
                  icon={<Truck size={20} />}
                  label={t("inTransit")}
                  value={formatNumber(
                    liveOrders.filter((o) => o.raw_status === "dispatched").length,
                  )}
                  foot={t("inTransitRecentPreview")}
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

            {!!user.id && user.role === "buyer" && !isSuperAdminSupport && (
              <details className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
                <summary className="min-h-11 cursor-pointer font-display font-extrabold text-base text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
                  {t("notificationPreferences")}
                </summary>
                <div className="pt-4">
                  <div className="grid gap-5 md:grid-cols-2">
                    <fieldset className="space-y-2" disabled={!preferences || preferencesSaving}>
                      <legend className="text-xs font-extrabold text-ink">
                        {t("promotionalNotifications")}
                      </legend>
                      {(
                        [
                          ["promotionalInApp", t("inAppNotifications")],
                          ["promotionalEmail", t("emailNotifications")],
                          ["promotionalSms", t("smsNotifications")],
                        ] as const
                      ).map(([key, label]) => (
                        <label
                          key={key}
                          className="flex min-h-11 items-center gap-2 text-xs font-semibold text-slate-700"
                        >
                          <input
                            type="checkbox"
                            className="size-4 accent-brand"
                            checked={preferences?.[key] ?? false}
                            onChange={(event) =>
                              preferences &&
                              setPreferences({ ...preferences, [key]: event.target.checked })
                            }
                          />
                          {label}
                        </label>
                      ))}
                    </fieldset>
                    <fieldset className="space-y-2" disabled={!preferences || preferencesSaving}>
                      <legend className="text-xs font-extrabold text-ink">
                        {t("stockNotifications")}
                      </legend>
                      {(
                        [
                          ["stockAlertInApp", t("inAppNotifications")],
                          ["stockAlertEmail", t("emailNotifications")],
                          ["stockAlertSms", t("smsNotifications")],
                        ] as const
                      ).map(([key, label]) => (
                        <label
                          key={key}
                          className="flex min-h-11 items-center gap-2 text-xs font-semibold text-slate-700"
                        >
                          <input
                            type="checkbox"
                            className="size-4 accent-brand"
                            checked={preferences?.[key] ?? false}
                            onChange={(event) =>
                              preferences &&
                              setPreferences({ ...preferences, [key]: event.target.checked })
                            }
                          />
                          {label}
                        </label>
                      ))}
                    </fieldset>
                    <fieldset className="space-y-2" disabled={!preferences || preferencesSaving}>
                      <legend className="text-xs font-extrabold text-ink">
                        {t("orderUpdateNotifications")}
                      </legend>
                      <p className="text-xs leading-5 text-slate-600">
                        {t("orderUpdateNotificationsHint")}
                      </p>
                      {(
                        [
                          ["orderUpdateInApp", t("inAppNotifications")],
                          ["orderUpdateEmail", t("emailNotifications")],
                          ["orderUpdateSms", t("smsNotifications")],
                        ] as const
                      ).map(([key, label]) => (
                        <label
                          key={key}
                          className="flex min-h-11 items-center gap-2 text-xs font-semibold text-slate-700"
                        >
                          <input
                            type="checkbox"
                            className="size-4 accent-brand"
                            checked={preferences?.[key] ?? false}
                            onChange={(event) =>
                              preferences &&
                              setPreferences({ ...preferences, [key]: event.target.checked })
                            }
                          />
                          {label}
                        </label>
                      ))}
                    </fieldset>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      className="min-h-11 rounded-xl bg-brand px-4 text-xs font-bold text-white hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                      disabled={preferencesSaving || (!preferences && !preferencesLoadError)}
                      onClick={() => {
                        if (preferences) void savePreferences();
                        else setPreferencesLoadAttempt((attempt) => attempt + 1);
                      }}
                    >
                      {!preferences && preferencesLoadError
                        ? t("retry")
                        : preferencesSaving
                          ? t("submitting")
                          : t("savePreferences")}
                    </button>
                    {(preferencesMessage || preferencesLoadError) && (
                      <span className="text-xs font-semibold text-slate-600" role="status">
                        {preferencesLoadError
                          ? t("preferencesLoadFailed")
                          : preferencesMessage && t(preferencesMessage)}
                      </span>
                    )}
                  </div>
                </div>
              </details>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <section className="bg-white rounded-2xl border border-slate-200 p-5 shadow-2xs flex flex-col justify-between">
                <PanelHead
                  kicker={t("purchasing")}
                  title={t("monthlySpend")}
                  action={t("lastSixMonths")}
                />
                <p className="mb-3 text-xs text-slate-600">{t("buyerSpendScope")}</p>
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between mb-4">
                  <div>
                    <small className="block text-[10px] font-black uppercase text-slate-400 tracking-wider">
                      {t("totalSpend")}
                    </small>
                    <b className="font-display font-extrabold text-xl text-ink tabular-nums">
                      {spendLabel}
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
                      <p className="font-bold text-ink" role="status">
                        {localizeStatus(liveOrders[0].raw_status, language)}
                      </p>
                      <p className="text-slate-500">{liveOrders[0].date}</p>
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
                  <Link
                    to={sectionDestination("orders")}
                    className="inline-flex min-h-11 items-center justify-center rounded-lg px-3 text-xs font-bold text-slate-500 hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    {t("viewAllOrders")}
                  </Link>
                }
              />
              <p className="-mt-2 mb-3 text-xs text-slate-600">{t("recentOrdersPreviewScope")}</p>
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
                  {
                    key: "order",
                    label: t("order"),
                    render: (order) => (
                      <Link
                        to={orderDestination(order.id)}
                        aria-label={`${t("viewOrder")} #${order.id}`}
                        className="inline-flex min-h-11 items-center break-all font-bold text-brand underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                      >
                        #{order.id}
                      </Link>
                    ),
                  },
                  { key: "date", label: t("date"), render: (order) => order.date },
                  {
                    key: "items",
                    label: t("items"),
                    render: (order) => `${formatNumber(order.items)} ${t("sellingUnits")}`,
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
        ) : section !== "overview" ? (
          <div className="space-y-6">
            <div>
              <span className="block text-[11px] font-black uppercase tracking-wider text-brand mb-1">
                {section === "orders"
                  ? t("myOrders")
                  : section === "saved"
                    ? t("savedProducts")
                    : section === "reorders"
                      ? t("reorderLists")
                      : t("claims")}
              </span>
              <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-ink tracking-tight">
                {section === "orders"
                  ? t("myOrders")
                  : section === "saved"
                    ? t("savedProducts")
                    : section === "reorders"
                      ? t("reorderLists")
                      : t("claims")}
              </h1>
            </div>
            {section === "orders" &&
              (isSuperAdminSupport ? (
                <p role="status">{t("superAdminSupportViewDesc")}</p>
              ) : (
                <BuyerOrders key={user.id} onOpenCart={onOpenCart} />
              ))}
            {section === "claims" &&
              (isSuperAdminSupport ? (
                <p role="status">{t("superAdminSupportViewDesc")}</p>
              ) : (
                <BuyerClaims />
              ))}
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
              ) : favoriteProductsError ? (
                <div
                  className="py-16 text-center text-red-700 space-y-3 bg-white rounded-2xl border border-red-200 p-8 shadow-2xs"
                  role="alert"
                >
                  <p className="text-sm font-bold">{t("unableLoadCatalog")}</p>
                  <button
                    type="button"
                    className="min-h-11 px-4"
                    onClick={() => void favoriteProductsRefetch()}
                  >
                    {t("retry")}
                  </button>
                </div>
              ) : favoriteIds.length === 0 ? (
                <div className="py-16 text-center text-slate-400 space-y-3 bg-white rounded-2xl border border-slate-200 p-8 shadow-2xs">
                  <Heart size={36} className="mx-auto text-slate-300" />
                  <h3 className="font-display font-bold text-sm text-ink">
                    {t("noSavedProducts")}
                  </h3>
                  <p className="text-xs text-slate-500 max-w-xs mx-auto">{t("saveProductsDesc")}</p>
                  <Link
                    to={catalogDestination()}
                    className="inline-flex min-h-11 items-center justify-center px-5 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                  >
                    {t("browseCatalog")}
                  </Link>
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
                          {formatCurrency(product.price)} /{" "}
                          {sellingUnitLabel(
                            product.priceUnit,
                            product.piecesPerUnit,
                            product.customUnitLabel,
                            t,
                            formatNumber,
                          )}
                        </span>
                      </button>
                    );
                  })}
                </section>
              ) : (
                <div className="py-16 text-center text-slate-400 space-y-3 bg-white rounded-2xl border border-slate-200 p-8 shadow-2xs">
                  <p className="text-sm font-bold text-ink">{t("buyerSavedUnavailable")}</p>
                  <button
                    type="button"
                    className="min-h-11 px-4"
                    onClick={() => void favoriteProductsRefetch()}
                  >
                    {t("retry")}
                  </button>
                </div>
              ))}
            {section === "reorders" &&
              (isSuperAdminSupport ? (
                <p role="status">{t("superAdminSupportViewDesc")}</p>
              ) : (
                <BuyerOrders key={user.id} deliveredOnly onOpenCart={onOpenCart} />
              ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
