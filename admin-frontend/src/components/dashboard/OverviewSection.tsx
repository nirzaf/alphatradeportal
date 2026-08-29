import { IconButton } from "@alphatrade/shared";
import type { PortalData } from "@alphatrade/shared";
import { localizeStatus, useLanguage } from "@alphatrade/shared";
import type { ReactNode } from "react";
import { Boxes, Check, Clock3, PackageCheck, RefreshCw, Users, X } from "lucide-react";

const isPendingApproval = (status: string) =>
  status === "email_unverified" || status === "pending" || status === "pending_approval";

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
  highlight,
  highlightValue,
  compact = false,
}: MetricProps) {
  if (compact) {
    return (
      <div className="flex min-h-[68px] items-center gap-3 px-3 py-2.5">
        <span
          className={`grid size-9 shrink-0 place-items-center rounded-lg ${highlight ? "bg-amber-100 text-amber-700" : "bg-slate-100 text-slate-600"}`}
          aria-hidden="true"
        >
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-5 text-ink">{label}</p>
          <p className="mt-0.5 text-[11px] leading-4 text-slate-500">{foot}</p>
        </div>
        <p
          className={`shrink-0 text-right font-display text-xl font-extrabold leading-6 tracking-tight tabular-nums ${highlightValue ? "text-amber-700" : "text-ink"}`}
        >
          {value}
        </p>
      </div>
    );
  }

  return (
    <div
      className={`rounded-2xl border ${highlight ? "border-amber-200 bg-amber-50/40" : "border-slate-200 bg-white"} p-5 shadow-xs flex flex-col justify-between`}
    >
      <div>
        <div className="flex items-center justify-between text-slate-400 mb-3">
          <span
            className={`p-2 rounded-xl ${highlight ? "bg-amber-100 text-amber-700" : "bg-slate-100 text-slate-600"}`}
            aria-hidden="true"
          >
            {icon}
          </span>
          <small className="font-bold text-[10px] tracking-wider uppercase text-slate-400">
            {label}
          </small>
        </div>
        <p className="text-xs font-semibold text-slate-500 mb-1">{label}</p>
        <p className="font-display font-extrabold text-2xl text-ink tracking-tight">{value}</p>
      </div>
      <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-500">{foot}</div>
    </div>
  );
}

function PanelHead({ kicker, title, action }: { kicker: string; title: string; action?: string }) {
  return (
    <div className="flex items-center justify-between gap-3 mb-4">
      <div>
        <span className="block text-xs font-extrabold tracking-[0.14em] uppercase text-brand-dark mb-1">
          {kicker}
        </span>
        <h2 className="font-display font-extrabold text-xl text-ink tracking-tight">{title}</h2>
      </div>
      {action && (
        <span className="text-xs font-bold text-slate-500 px-2.5 py-1 rounded-full bg-slate-100">
          {action}
        </span>
      )}
    </div>
  );
}

type Props = {
  portalData: PortalData;
  isFetching: boolean;
  buyerActionPending: boolean;
  onRefresh: () => void | Promise<void>;
  onBuyerStatus: (id: number, status: "active" | "rejected", business: string) => void;
  onOpenBuyers: () => void;
};

export default function OverviewSection({
  portalData,
  isFetching,
  buyerActionPending,
  onRefresh,
  onBuyerStatus,
  onOpenBuyers,
}: Props) {
  const { t, language, formatCurrency, formatDate, formatNumber } = useLanguage();
  const stats = portalData.stats;
  const formatPercent = (value: number) =>
    new Intl.NumberFormat(language === "ta" ? "ta-LK" : language === "si" ? "si-LK" : "en-LK", {
      maximumFractionDigits: 1,
      minimumFractionDigits: 1,
    }).format(value) + "%";

  const metrics: Array<MetricProps & { id: string }> = [
    {
      id: "active-buyers",
      icon: <Users size={18} />,
      label: t("activeBuyers"),
      value: formatNumber(stats?.activeBuyers ?? 0),
      foot: t("currentActiveAccounts"),
    },
    {
      id: "pending-approvals",
      icon: <Clock3 size={18} />,
      label: t("pendingApprovals"),
      value: formatNumber(stats?.pendingBuyers ?? 0),
      foot: t("awaitingReview"),
      highlight: true,
      highlightValue: (stats?.pendingBuyers ?? 0) > 0,
    },
    {
      id: "total-orders",
      icon: <PackageCheck size={18} />,
      label: t("totalOrders"),
      value: formatNumber(stats?.totalOrders ?? 0),
      foot: t("grossValue", { amount: formatCurrency(stats?.grossOrderValue ?? 0) }),
    },
    {
      id: "products",
      icon: <Boxes size={18} />,
      label: t("products"),
      value: formatNumber(stats?.totalProducts ?? 0),
      foot: t("inStockCount", { count: formatNumber(stats?.inStockProducts ?? 0) }),
    },
  ];

  const renderMetrics = (compact: boolean) =>
    metrics.map(({ id, ...metric }) => <Metric key={id} compact={compact} {...metric} />);

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 mb-4 sm:mb-6">
        <div>
          <span className="block text-xs font-extrabold tracking-[0.14em] uppercase text-brand-dark mb-1">
            {t("adminDashboard")}
          </span>
          <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-ink tracking-tight">
            {t("platformOverview")}
          </h1>
          <p className="text-sm text-slate-600 mt-1">{t("platformOverviewDesc")}</p>
        </div>
        <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:justify-end sm:gap-3">
          <IconButton
            className="size-11 rounded-xl"
            type="button"
            pending={isFetching}
            pendingLabel={t("refreshing")}
            label={t("refresh")}
            tooltip={t("refresh")}
            icon={<RefreshCw size={16} aria-hidden="true" />}
            onClick={() => void onRefresh()}
          />
          <div className="inline-flex min-w-0 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-600 shadow-2xs sm:px-3.5 sm:py-2">
            <span className="truncate text-slate-400 font-semibold">{t("lastUpdated")}</span>
            <b className="shrink-0 font-bold text-ink">{formatDate(new Date())}</b>
          </div>
        </div>
      </div>

      {isFetching ? (
        <div className="mb-6" role="status" aria-label={t("loadingPortal")} aria-busy="true">
          <div
            className="admin-mobile-kpi-skeleton divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs sm:hidden"
            aria-hidden="true"
          >
            {Array.from({ length: 4 }, (_, index) => (
              <div
                key={index}
                className="admin-mobile-kpi-row flex min-h-[68px] items-center gap-3 px-3 py-2.5"
              >
                <div className="size-9 shrink-0 rounded-lg bg-slate-200 motion-safe:animate-pulse" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="h-3 w-2/5 rounded-full bg-slate-200 motion-safe:animate-pulse" />
                  <div className="h-2.5 w-3/5 rounded-full bg-slate-100 motion-safe:animate-pulse" />
                </div>
                <div className="h-5 w-8 shrink-0 rounded-full bg-slate-200 motion-safe:animate-pulse" />
              </div>
            ))}
          </div>
          <div
            className="admin-desktop-kpi-skeleton hidden grid-cols-1 gap-4 sm:grid sm:grid-cols-2 xl:grid-cols-4"
            aria-hidden="true"
          >
            {Array(4)
              .fill(0)
              .map((_, index) => (
                <div
                  key={index}
                  className="h-36 rounded-2xl bg-slate-100 motion-safe:animate-pulse"
                />
              ))}
          </div>
        </div>
      ) : (
        <>
          <div
            className="mb-6 divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs sm:hidden"
            role="group"
            aria-label={t("platformOverview")}
          >
            {renderMetrics(true)}
          </div>
          <div className="admin-desktop-kpi-grid hidden grid-cols-1 gap-4 sm:grid sm:grid-cols-2 xl:grid-cols-4 mb-6">
            {renderMetrics(false)}
          </div>
        </>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <PanelHead kicker={t("retention")} title={t("buyerRetention")} action={t("sixMonths")} />
          <p className="text-sm text-slate-600 mb-5 leading-relaxed">{t("retentionDescription")}</p>
          <div className="flex items-center justify-between p-4 rounded-xl bg-slate-50 border border-slate-200 mb-5">
            <div>
              <b className="font-display font-extrabold text-2xl text-ink">
                {(() => {
                  const latest = portalData.retention
                    .filter((item) => item.periodDays === 30)
                    .at(-1);
                  return latest ? formatPercent(Number(latest.rate)) : "—";
                })()}
              </b>
              <span className="block text-xs text-slate-500 font-semibold mt-0.5">
                {t("retention30Day")}
              </span>
            </div>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold border border-emerald-200">
              <Check size={13} aria-hidden="true" /> {t("healthy")}
            </span>
          </div>
          <div className="space-y-3.5">
            {[7, 30, 90].map((periodDays) => {
              const latest = portalData.retention
                .filter((item) => item.periodDays === periodDays)
                .at(-1);
              const value = latest ? Number(latest.rate) : 0;
              return (
                <div key={periodDays} className="space-y-1.5">
                  <div className="flex justify-between text-xs font-bold">
                    <span className="text-slate-600">
                      {t("retentionDays", { count: periodDays })}
                    </span>
                    <b className="text-ink tabular-nums">{formatPercent(value)}</b>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-brand origin-left transition-[transform,background-color] duration-500"
                      style={{ transform: `scaleX(${Math.min(Math.max(value, 0), 100) / 100})` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs flex flex-col justify-between">
          <div>
            <PanelHead kicker={t("approvals")} title={t("newApprovalRequests")} />
            <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700 mb-4">
              <span>
                <b>{formatNumber(stats?.pendingBuyers ?? 0)}</b> {t("pendingApprovals")}
              </span>
              <small className="text-slate-400 font-medium">{t("updatedNow")}</small>
            </div>
            <div className="space-y-2.5">
              {portalData.userRetention
                .filter((buyer) => isPendingApproval(buyer.status))
                .slice(0, 3)
                .map((buyer) => (
                  <div
                    className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-100 hover:bg-slate-50 transition-colors"
                    key={buyer.id}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="size-9 rounded-xl bg-slate-100 text-slate-700 font-bold text-xs grid place-items-center shrink-0">
                        {buyer.contact
                          .split(" ")
                          .map((word) => word[0])
                          .join("")
                          .slice(0, 2)}
                      </span>
                      <div className="min-w-0">
                        <b className="block text-xs font-bold text-ink truncate">
                          {buyer.business}
                        </b>
                        <small className="block text-[11px] text-slate-500 truncate">
                          {buyer.contact} · {buyer.lastActive}
                        </small>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <IconButton
                        className="size-11 rounded-xl bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border-emerald-200"
                        disabled={buyerActionPending}
                        onClick={() => onBuyerStatus(buyer.id, "active", buyer.business)}
                        label={`${t("approve")} ${buyer.business}`}
                        icon={<Check size={16} />}
                      />
                      <IconButton
                        className="size-11 rounded-xl bg-red-50 text-red-700 hover:bg-red-100 border-red-200"
                        disabled={buyerActionPending}
                        onClick={() => onBuyerStatus(buyer.id, "rejected", buyer.business)}
                        label={`${t("reject")} ${buyer.business}`}
                        icon={<X size={16} />}
                      />
                    </div>
                  </div>
                ))}
              {!portalData.userRetention.some((buyer) => isPendingApproval(buyer.status)) && (
                <div className="py-8 text-center text-xs text-slate-400 font-medium">
                  {t("noApprovalRequests")}
                </div>
              )}
            </div>
          </div>
          <button
            className="w-full min-h-11 mt-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs flex items-center justify-center cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            onClick={onOpenBuyers}
          >
            {t("buyerManagement")}
          </button>
        </section>
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <PanelHead kicker={t("userRetention")} title={t("buyerActivityMatrix")} />
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-left text-sm border-collapse">
            <thead>
              <tr className="bg-slate-50 text-slate-500 font-bold text-xs uppercase tracking-wider border-b border-slate-200">
                <th className="p-3.5 pl-4">{t("buyer")}</th>
                <th className="p-3.5">{t("orders")}</th>
                <th className="p-3.5">{t("retentionDays", { count: 7 })}</th>
                <th className="p-3.5">{t("retentionDays", { count: 30 })}</th>
                <th className="p-3.5">{t("retentionDays", { count: 90 })}</th>
                <th className="p-3.5">{t("status")}</th>
                <th className="p-3.5 pr-4">{t("lastActive")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {portalData.userRetention.slice(0, 5).map((buyer) => (
                <tr key={buyer.id} className="hover:bg-slate-50/50 transition-colors">
                  <td className="p-3.5 pl-4">
                    <b className="block text-xs font-bold text-ink">{buyer.business}</b>
                    <small className="text-[11px] text-slate-500">{buyer.contact}</small>
                  </td>
                  <td className="p-3.5 text-xs font-semibold tabular-nums">
                    {formatNumber(buyer.orders)}
                  </td>
                  <td className="p-3.5 text-xs font-semibold tabular-nums text-slate-600">
                    {formatPercent(buyer.retention7)}
                  </td>
                  <td className="p-3.5 text-xs font-semibold tabular-nums text-slate-600">
                    {formatPercent(buyer.retention30)}
                  </td>
                  <td className="p-3.5 text-xs font-semibold tabular-nums text-slate-600">
                    {formatPercent(buyer.retention90)}
                  </td>
                  <td className="p-3.5 text-xs">
                    {buyer.status === "active" ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded-md text-[11px]">
                        <Check size={12} strokeWidth={2.5} aria-hidden="true" />
                        {localizeStatus(buyer.status, language)}
                      </span>
                    ) : (
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold ${isPendingApproval(buyer.status) ? "bg-amber-50 text-amber-700" : "bg-red-50 text-red-700"}`}
                      >
                        {localizeStatus(buyer.status, language)}
                      </span>
                    )}
                  </td>
                  <td className="p-3.5 pr-4 text-xs text-slate-400 tabular-nums">
                    {buyer.lastActive}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
