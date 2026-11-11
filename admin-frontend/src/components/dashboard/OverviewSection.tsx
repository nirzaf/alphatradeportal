import { PermissionGate } from "@alphatrade/shared";
import type { ReactNode } from "react";
import { IconButton, localizeStatus, type PortalData, useLanguage } from "@alphatrade/shared";
import { useAdminBuyerOrderingActivity } from "@/hooks/useAdminData";
import {
  ArrowRight,
  Boxes,
  Clock3,
  PackageCheck,
  RefreshCw,
  ShoppingCart,
  Users,
} from "lucide-react";

type MetricProps = {
  icon: ReactNode;
  label: string;
  value: string;
  foot: ReactNode;
  highlight?: boolean;
  highlightValue?: boolean;
  compact?: boolean;
};

function Metric({
  icon,
  label,
  value,
  foot,
  highlight = false,
  highlightValue = false,
  compact = false,
}: MetricProps) {
  if (compact) {
    return (
      <div className="flex min-h-[72px] items-center gap-3 px-3 py-2.5">
        <span
          className={`grid size-9 shrink-0 place-items-center rounded-lg ${highlight ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-600"}`}
          aria-hidden="true"
        >
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-5 text-ink">{label}</p>
          <div className="mt-0.5 text-xs leading-4 text-slate-600">{foot}</div>
        </div>
        <p
          className={`shrink-0 text-right font-display text-xl font-extrabold leading-6 tracking-tight tabular-nums ${highlightValue ? "text-amber-800" : "text-ink"}`}
        >
          {value}
        </p>
      </div>
    );
  }

  return (
    <article
      className={`flex min-h-40 flex-col justify-between rounded-2xl border p-5 shadow-xs ${highlight ? "border-amber-200 bg-amber-50/50" : "border-slate-200 bg-white"}`}
    >
      <div>
        <div className="mb-3 flex items-center justify-between gap-2">
          <span
            className={`grid size-10 place-items-center rounded-xl ${highlight ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-700"}`}
            aria-hidden="true"
          >
            {icon}
          </span>
          <span className="max-w-[65%] text-right text-xs font-bold uppercase tracking-wide text-slate-600">
            {label}
          </span>
        </div>
        <p
          className={`font-display text-2xl font-extrabold tracking-tight tabular-nums ${highlightValue ? "text-amber-800" : "text-ink"}`}
        >
          {value}
        </p>
      </div>
      <div className="mt-3 border-t border-slate-200/80 pt-3 text-xs leading-5 text-slate-600">
        {foot}
      </div>
    </article>
  );
}

type Props = {
  portalData: PortalData;
  initialLoading: boolean;
  refreshing: boolean;
  summaryError: boolean;
  summaryAccessDenied?: boolean;
  summaryRequestId?: string | null;
  lastSuccessfulFetchAt: number | null;
  buyerActivityEnabled: boolean;
  onRefresh: () => void | Promise<void>;
  onOpenBuyers: () => void;
  onOpenSubmittedOrders: () => void;
};

export default function OverviewSection({
  portalData,
  initialLoading,
  refreshing,
  summaryError,
  summaryAccessDenied,
  summaryRequestId,
  lastSuccessfulFetchAt,
  buyerActivityEnabled,
  onRefresh,
  onOpenBuyers,
  onOpenSubmittedOrders,
}: Props) {
  const { t, language, formatCurrency, formatDateTime, formatNumber } = useLanguage();
  const buyerActivityQuery = useAdminBuyerOrderingActivity(buyerActivityEnabled);
  const buyerActivity = buyerActivityQuery.data;
  const buyerActivityLoading = buyerActivityQuery.isPending;
  const buyerActivityRefreshing = buyerActivityQuery.isFetching && buyerActivity !== undefined;
  const buyerActivityError = buyerActivityQuery.error !== null;
  const buyerActivityLastSuccessfulFetchAt =
    buyerActivityQuery.dataUpdatedAt > 0 ? buyerActivityQuery.dataUpdatedAt : null;
  const stats = portalData.stats;
  const hasSuccessfulFetch = lastSuccessfulFetchAt !== null;
  const buyerActivitySummary = buyerActivity?.activitySummary;
  const recentBuyers = buyerActivity?.users.slice(0, 5) ?? [];
  const locale = language === "ta" ? "ta-LK" : language === "si" ? "si-LK" : "en-LK";
  const formatUtcDateTime = (value: string | Date) =>
    `${new Intl.DateTimeFormat(locale, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "UTC",
    }).format(new Date(value))} UTC`;
  const metricValue = (value: number | null | undefined) =>
    value == null ? "—" : formatNumber(value);

  const metrics: Array<MetricProps & { id: string }> = [
    {
      id: "active-buyers",
      icon: <Users size={19} aria-hidden="true" />,
      label: t("activeBuyers"),
      value: metricValue(stats?.activeBuyers),
      foot: t("currentActiveAccounts"),
    },
    {
      id: "total-orders",
      icon: <PackageCheck size={19} aria-hidden="true" />,
      label: t("allOrders"),
      value: metricValue(stats?.totalOrders),
      foot: t("ordersAllStatuses"),
    },
    {
      id: "commercial-order-value",
      icon: <ShoppingCart size={19} aria-hidden="true" />,
      label: t("commercialOrderValue"),
      value: stats ? formatCurrency(stats.grossOrderValue) : "—",
      foot: t("commercialOrderValueExplanation"),
    },
    {
      id: "active-products",
      icon: <Boxes size={19} aria-hidden="true" />,
      label: t("activeProducts"),
      value: metricValue(stats?.totalProducts),
      foot: stats
        ? stats.inventoryEnabled === true
          ? t("netAvailableProducts", { count: formatNumber(stats.inStockProducts) })
          : stats.inventoryEnabled === false
            ? t("inventoryChecksDisabled")
            : t("inventoryStatusUnavailable")
        : t("overviewMetricsUnavailable"),
    },
  ];

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div className="min-w-0">
          <span className="mb-1 block text-xs font-extrabold uppercase tracking-[0.14em] text-brand-dark">
            {t("adminDashboard")}
          </span>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-ink sm:text-3xl">
            {t("platformOverview")}
          </h1>
          <p className="mt-1 text-sm text-slate-600">{t("platformOverviewDesc")}</p>
        </div>
        <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:justify-end">
          <p className="min-w-0 text-xs text-slate-600">
            {hasSuccessfulFetch ? (
              <>
                <span className="font-semibold">{t("lastUpdated")}: </span>
                <time dateTime={new Date(lastSuccessfulFetchAt).toISOString()}>
                  {formatDateTime(new Date(lastSuccessfulFetchAt))}
                </time>
              </>
            ) : (
              t("notUpdatedYet")
            )}
          </p>
          <IconButton
            className="size-11 shrink-0 rounded-xl"
            type="button"
            pending={refreshing}
            pendingLabel={t("refreshing")}
            disabled={refreshing || initialLoading}
            label={t("refreshOverview")}
            tooltip={t("refreshOverview")}
            icon={<RefreshCw size={16} aria-hidden="true" />}
            onClick={() => void onRefresh()}
          />
        </div>
      </div>

      {refreshing && (
        <p className="text-sm text-slate-600" role="status" aria-live="polite">
          {t("refreshing")}
        </p>
      )}

      {summaryError && (
        <div
          className="flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 sm:flex-row sm:items-center sm:justify-between"
          role="alert"
        >
          <p>
            {hasSuccessfulFetch
              ? t("overviewRefreshFailed", {
                  date: formatDateTime(new Date(lastSuccessfulFetchAt)),
                })
              : t(summaryAccessDenied ? "portalReadDenied" : "overviewLoadFailed")}
            {summaryRequestId && <> {t("readFailureReference", { requestId: summaryRequestId })}</>}
          </p>
          <button
            className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-red-300 bg-white px-3 font-semibold text-red-800 transition-colors hover:bg-red-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-700"
            type="button"
            onClick={() => void onRefresh()}
          >
            <RefreshCw size={15} aria-hidden="true" />
            {t("retry")}
          </button>
        </div>
      )}

      {initialLoading && !hasSuccessfulFetch ? (
        <div className="space-y-5" role="status" aria-label={t("loadingOverview")} aria-busy="true">
          <div className="h-36 rounded-2xl border border-slate-200 bg-white motion-safe:animate-pulse" />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => (
              <div
                className="h-40 rounded-2xl border border-slate-200 bg-white motion-safe:animate-pulse"
                key={index}
              />
            ))}
          </div>
        </div>
      ) : (
        <>
          {!stats && hasSuccessfulFetch && (
            <p
              className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700"
              role="status"
            >
              {t("overviewMetricsUnavailable")}
            </p>
          )}

          <section
            className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5"
            aria-labelledby="admin-overview-actions"
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-extrabold uppercase tracking-[0.14em] text-brand-dark">
                  {t("adminDashboard")}
                </p>
                <h2 id="admin-overview-actions" className="mt-1 text-lg font-extrabold text-ink">
                  {t("actionNeeded")}
                </h2>
              </div>
            </div>

            {stats ? (
              stats.submittedOrders === 0 && stats.pendingBuyers === 0 ? (
                <p
                  className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700"
                  role="status"
                >
                  {t("noReviewsWaiting")}
                </p>
              ) : (
                <div className="grid gap-3 md:grid-cols-2">
                  {stats.submittedOrders !== 0 && (
                    <div className="flex min-w-0 flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3 sm:flex-row sm:items-center">
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className="grid size-10 shrink-0 place-items-center rounded-lg bg-amber-100 text-amber-900"
                          aria-hidden="true"
                        >
                          <PackageCheck size={19} />
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-ink">
                            {t("submittedOrdersAwaitingReview")}
                          </p>
                          <p className="text-xs text-slate-600">
                            {t("globalCountIndependentOfFilters")}
                          </p>
                        </div>
                        <strong className="ml-auto text-xl tabular-nums text-ink sm:ml-2">
                          {stats.submittedOrders === null
                            ? "—"
                            : formatNumber(stats.submittedOrders)}
                        </strong>
                      </div>
                      <PermissionGate permission="orders.read">
                        <button
                          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-ink transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                          type="button"
                          onClick={onOpenSubmittedOrders}
                        >
                          {t("viewSubmittedOrders")}
                          <ArrowRight size={15} aria-hidden="true" />
                        </button>
                      </PermissionGate>
                    </div>
                  )}

                  {stats.pendingBuyers !== 0 && (
                    <div className="flex min-w-0 flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3 sm:flex-row sm:items-center">
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className="grid size-10 shrink-0 place-items-center rounded-lg bg-amber-100 text-amber-900"
                          aria-hidden="true"
                        >
                          <Clock3 size={19} />
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-ink">
                            {t("pendingBuyerAccounts")}
                          </p>
                          <p className="text-xs text-slate-600">{t("pendingBuyerDefinition")}</p>
                        </div>
                        <strong className="ml-auto text-xl tabular-nums text-ink sm:ml-2">
                          {formatNumber(stats.pendingBuyers)}
                        </strong>
                      </div>
                      <PermissionGate permission="buyers.read">
                        <button
                          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-ink transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                          type="button"
                          onClick={onOpenBuyers}
                        >
                          {t("reviewBuyerAccounts")}
                          <ArrowRight size={15} aria-hidden="true" />
                        </button>
                      </PermissionGate>
                    </div>
                  )}
                </div>
              )
            ) : (
              <p className="text-sm text-slate-700">{t("overviewMetricsUnavailable")}</p>
            )}
          </section>

          <div
            className="admin-mobile-kpi-summary divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs sm:hidden"
            role="group"
            aria-label={t("platformOverview")}
          >
            {metrics.map(({ id, ...metric }) => (
              <Metric key={id} compact {...metric} />
            ))}
          </div>
          <div className="admin-desktop-kpi-grid hidden grid-cols-1 gap-4 sm:grid sm:grid-cols-2 xl:grid-cols-4">
            {metrics.map(({ id, ...metric }) => (
              <Metric key={id} {...metric} />
            ))}
          </div>

          <PermissionGate allOf={["reports.read", "buyers.read"]}>
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
              <section
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5"
                aria-labelledby="buyer-ordering-activity-heading"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2
                      id="buyer-ordering-activity-heading"
                      className="text-lg font-extrabold text-ink"
                    >
                      {t("buyerOrderingActivity")}
                    </h2>
                    <p className="mt-1 text-sm leading-5 text-slate-600">
                      {t("buyerOrderingActivityDefinition")}
                    </p>
                  </div>
                  {buyerActivityRefreshing && (
                    <span className="shrink-0 text-xs font-semibold text-slate-600" role="status">
                      {t("refreshing")}
                    </span>
                  )}
                </div>

                {buyerActivityError && (
                  <div
                    className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"
                    role="alert"
                  >
                    <p>
                      {buyerActivity
                        ? buyerActivityLastSuccessfulFetchAt !== null
                          ? t("buyerActivityRefreshFailed", {
                              date: formatDateTime(new Date(buyerActivityLastSuccessfulFetchAt)),
                            })
                          : buyerActivitySummary
                            ? t("buyerActivityRefreshFailed", {
                                date: formatDateTime(new Date(buyerActivitySummary.asOfUtc)),
                              })
                            : t("buyerActivityUnavailable")
                        : t("buyerActivityLoadFailed")}
                    </p>
                    <button
                      className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-lg border border-red-300 bg-white px-3 font-semibold text-red-800 hover:bg-red-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-700"
                      type="button"
                      onClick={() => void buyerActivityQuery.refetch()}
                    >
                      <RefreshCw size={15} aria-hidden="true" />
                      {t("retry")}
                    </button>
                  </div>
                )}

                {buyerActivityLoading && !buyerActivity && (
                  <div
                    className="mt-4 grid grid-cols-3 gap-2"
                    role="status"
                    aria-busy="true"
                    aria-label={t("loadingBuyerActivity")}
                  >
                    {Array.from({ length: 3 }, (_, index) => (
                      <div
                        className="h-24 rounded-xl bg-slate-100 motion-safe:animate-pulse"
                        key={index}
                      />
                    ))}
                  </div>
                )}

                {!buyerActivityLoading &&
                  (!buyerActivity || !buyerActivitySummary) &&
                  !buyerActivityError && (
                    <p
                      className="mt-4 rounded-xl bg-slate-50 p-3 text-sm text-slate-700"
                      role="status"
                    >
                      {t("buyerActivityUnavailable")}
                    </p>
                  )}

                {buyerActivitySummary && (
                  <>
                    <p className="mt-4 text-xs text-slate-600">
                      {t("asOfUtc", { date: formatUtcDateTime(buyerActivitySummary.asOfUtc) })}
                    </p>
                    <dl className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {[
                        [7, buyerActivitySummary.buyersOrdered7],
                        [30, buyerActivitySummary.buyersOrdered30],
                        [90, buyerActivitySummary.buyersOrdered90],
                      ].map(([days, count]) => (
                        <div
                          className="rounded-xl border border-slate-200 bg-slate-50/60 p-3"
                          key={days}
                        >
                          <dt className="text-xs font-semibold leading-5 text-slate-600">
                            {t("buyersOrderedInDays", { count: Number(days) })}
                          </dt>
                          <dd className="mt-1 font-display text-2xl font-extrabold tabular-nums text-ink">
                            {formatNumber(Number(count))}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </>
                )}
              </section>

              <section
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5"
                aria-labelledby="recent-buyers-heading"
              >
                <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <h2 id="recent-buyers-heading" className="text-lg font-extrabold text-ink">
                      {t("recentBuyers")}
                    </h2>
                    <p className="mt-1 text-sm text-slate-600">{t("recentBuyersScope")}</p>
                  </div>
                  <PermissionGate permission="buyers.read">
                    <button
                      className="inline-flex min-h-11 items-center gap-2 self-start rounded-lg px-2 text-sm font-semibold text-brand-dark hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:self-auto"
                      type="button"
                      onClick={onOpenBuyers}
                    >
                      {t("viewAllBuyers")}
                      <ArrowRight size={15} aria-hidden="true" />
                    </button>
                  </PermissionGate>
                </div>

                {recentBuyers.length > 0 ? (
                  <>
                    <ul className="mt-4 space-y-2 xl:hidden">
                      {recentBuyers.map((buyer) => (
                        <li className="rounded-xl border border-slate-200 p-3" key={buyer.id}>
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="truncate text-sm font-bold text-ink">
                                {buyer.business}
                              </p>
                              <p className="truncate text-xs text-slate-600">{buyer.contact}</p>
                            </div>
                            <span className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-semibold text-slate-700">
                              {localizeStatus(buyer.status, language)}
                            </span>
                          </div>
                          <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                            <div>
                              <dt className="text-slate-600">{t("ordersInLast7Days")}</dt>
                              <dd className="font-semibold tabular-nums text-ink">
                                {metricValue(buyer.orders7)}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-slate-600">{t("ordersInLast30Days")}</dt>
                              <dd className="font-semibold tabular-nums text-ink">
                                {metricValue(buyer.orders30)}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-slate-600">{t("ordersInLast90Days")}</dt>
                              <dd className="font-semibold tabular-nums text-ink">
                                {metricValue(buyer.orders90)}
                              </dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-slate-600">{t("latestOrder")}</dt>
                              <dd className="truncate font-semibold text-ink">
                                {buyer.lastOrderAt
                                  ? formatDateTime(buyer.lastOrderAt)
                                  : t("noRecordedOrders")}
                              </dd>
                            </div>
                            <div className="min-w-0">
                              <dt className="text-slate-600">{t("lastRecordedActivity")}</dt>
                              <dd className="truncate font-semibold text-ink">
                                {buyer.lastActiveAt
                                  ? formatDateTime(buyer.lastActiveAt)
                                  : t("notRecorded")}
                              </dd>
                            </div>
                          </dl>
                        </li>
                      ))}
                    </ul>

                    <div className="mt-4 hidden overflow-hidden rounded-xl border border-slate-200 xl:block">
                      <table className="w-full table-fixed border-collapse text-left text-sm">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-700">
                            <th className="w-[25%] p-3">{t("buyer")}</th>
                            <th className="w-[12%] p-3">{t("status")}</th>
                            <th className="w-[20%] p-3">{t("orders7d30d90d")}</th>
                            <th className="w-[22%] p-3">{t("latestOrder")}</th>
                            <th className="w-[21%] p-3">{t("lastRecordedActivity")}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {recentBuyers.map((buyer) => (
                            <tr className="align-top" key={buyer.id}>
                              <td className="p-3">
                                <p className="truncate text-xs font-bold text-ink">
                                  {buyer.business}
                                </p>
                                <p className="truncate text-xs text-slate-600">{buyer.contact}</p>
                              </td>
                              <td className="p-3 text-xs text-slate-700">
                                {localizeStatus(buyer.status, language)}
                              </td>
                              <td className="p-3 text-xs tabular-nums text-ink">
                                <span className="sr-only">
                                  {t("orders7d30d90dValues", {
                                    seven: metricValue(buyer.orders7),
                                    thirty: metricValue(buyer.orders30),
                                    ninety: metricValue(buyer.orders90),
                                  })}
                                </span>
                                <span aria-hidden="true">
                                  {metricValue(buyer.orders7)} / {metricValue(buyer.orders30)} /{" "}
                                  {metricValue(buyer.orders90)}
                                </span>
                              </td>
                              <td className="p-3 text-xs text-slate-700">
                                {buyer.lastOrderAt
                                  ? formatDateTime(buyer.lastOrderAt)
                                  : t("noRecordedOrders")}
                              </td>
                              <td className="p-3 text-xs text-slate-700">
                                {buyer.lastActiveAt
                                  ? formatDateTime(buyer.lastActiveAt)
                                  : t("notRecorded")}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : buyerActivityLoading ? null : buyerActivityError ? null : (
                  <p
                    className="mt-4 rounded-xl bg-slate-50 p-4 text-sm text-slate-700"
                    role="status"
                  >
                    {t("noRecentBuyers")}
                  </p>
                )}
              </section>
            </div>
          </PermissionGate>
        </>
      )}
    </div>
  );
}
