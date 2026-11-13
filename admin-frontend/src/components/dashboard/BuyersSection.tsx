import { useState } from "react";
import { BuyerSalesOwner, BuyerSalesOwnerDialog } from "./sales/SalesAttributionPanel";
import { PermissionGate } from "@alphatrade/shared";
import {
  Pagination,
  ResponsiveTable,
  Tooltip,
  localizeStatus,
  useLanguage,
} from "@alphatrade/shared";
import type { BuyerRow, PortalData } from "@alphatrade/shared";
import { Check, Loader2, RotateCcw, Search, UserX, X } from "lucide-react";

const isPendingApproval = (status: string) =>
  status === "email_unverified" || status === "pending" || status === "pending_approval";

type Props = {
  onDirtyChange?: (dirty: boolean) => void;
  buyers: BuyerRow[];
  portalData: PortalData;
  loading: boolean;
  error: string;
  page: number;
  totalCount: number;
  search: string;
  status: string;
  actionId: number | null;
  statusBlocked?: boolean;
  onSearch: (value: string) => void;
  onStatus: (value: string) => void;
  onPage: (page: number) => void;
  onBuyerStatus: (
    id: number,
    status: "active" | "suspended" | "disabled" | "rejected",
    business: string,
    currentStatus: string,
  ) => void;
};

export default function BuyersSection({
  onDirtyChange,
  buyers,
  portalData,
  loading,
  error,
  page,
  totalCount,
  search,
  status,
  actionId,
  statusBlocked = false,
  onSearch,
  onStatus,
  onPage,
  onBuyerStatus,
}: Props) {
  const { t, language, formatNumber } = useLanguage();
  const [salesBuyer, setSalesBuyer] = useState<number | null>(null);
  const [salesOwnerSaved, setSalesOwnerSaved] = useState(false);

  const getStatusBadge = (buyerStatus: string) => {
    switch (buyerStatus) {
      case "active":
        return "bg-emerald-50 text-emerald-700 border-emerald-200";
      case "pending":
      case "pending_approval":
      case "email_unverified":
        return "bg-amber-50 text-amber-700 border-amber-200";
      case "suspended":
        return "bg-red-50 text-red-700 border-red-200";
      case "disabled":
      case "rejected":
        return "bg-slate-100 text-slate-600 border-slate-200";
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
            {t("buyerManagement")}
          </h1>
          <p className="text-sm text-slate-600 mt-1">{t("buyerManagementDesc")}</p>
        </div>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
        <div className="p-4 rounded-2xl border border-slate-200 bg-white shadow-xs">
          <b className="font-display font-extrabold text-2xl text-ink block tabular-nums">
            {formatNumber(totalCount)}
          </b>
          <small className="text-xs font-semibold text-slate-500">{t("matchingBuyers")}</small>
        </div>
        <div className="p-4 rounded-2xl border border-emerald-200 bg-emerald-50/40 shadow-xs">
          <b className="font-display font-extrabold text-2xl text-emerald-800 block tabular-nums">
            {portalData.stats ? formatNumber(portalData.stats.activeBuyers) : "—"}
          </b>
          <small className="text-xs font-semibold text-emerald-700">{t("active")}</small>
        </div>
        <div className="p-4 rounded-2xl border border-amber-200 bg-amber-50/40 shadow-xs col-span-2 sm:col-span-1">
          <b className="font-display font-extrabold text-2xl text-amber-800 block tabular-nums">
            {portalData.stats ? formatNumber(portalData.stats.pendingBuyers) : "—"}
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
          <label className="relative flex-1 flex items-center h-10 px-3 rounded-xl border border-slate-200 bg-slate-50/50 focus-within:bg-white focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20 transition-colors">
            <Search size={16} className="text-slate-400 shrink-0" aria-hidden="true" />
            <span className="sr-only">{t("searchBuyers")}</span>
            <input
              name="buyer-search"
              value={search}
              onChange={(event) => onSearch(event.target.value)}
              placeholder={t("searchBuyers")}
              autoComplete="off"
              spellCheck={false}
              className="w-full bg-transparent border-0 outline-none text-xs text-ink px-2"
            />
          </label>
          <select
            name="buyer-status-filter"
            value={status}
            onChange={(event) => onStatus(event.target.value)}
            aria-label={t("filterByStatus")}
            className="h-11 px-3 rounded-xl border border-slate-200 bg-slate-50/50 text-xs font-semibold text-slate-700 focus-visible:bg-white focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <option value="">{t("allStatuses")}</option>
            {[
              ["active", t("active")],
              ["email_unverified", t("pending")],
              ["pending", t("pending")],
              ["pending_approval", t("pending")],
              ["suspended", t("suspended")],
              ["disabled", t("disabled")],
              ["rejected", t("rejected")],
            ].map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <ResponsiveTable<BuyerRow>
          caption={t("buyerManagement")}
          loading={loading}
          loadingLabel={t("loadingBuyers")}
          rows={buyers}
          getRowKey={(buyer) => buyer.id}
          empty={
            <div className="py-12 text-center">
              <h3 className="font-display font-bold text-base text-ink mb-1">{t("noBuyers")}</h3>
              <p className="text-xs text-slate-500">{t("tryAnother")}</p>
            </div>
          }
          columns={[
            {
              key: "business",
              label: t("business"),
              render: (buyer) => (
                <span className="font-bold text-ink text-xs block">{buyer.business}</span>
              ),
            },
            {
              key: "contact",
              label: t("contact"),
              render: (buyer) => <span className="text-xs text-slate-600">{buyer.contact}</span>,
            },
            {
              key: "orders",
              label: t("orders"),
              render: (buyer) => (
                <span className="text-xs font-semibold tabular-nums">
                  {formatNumber(buyer.orders)}
                </span>
              ),
            },
            {
              key: "status",
              label: t("status"),
              render: (buyer) =>
                buyer.status === "active" ? (
                  <span
                    className="inline-flex items-center gap-1 text-emerald-700 font-bold bg-emerald-50 border border-emerald-200/80 px-2.5 py-0.5 rounded-full text-[11px]"
                    title={localizeStatus(buyer.status, language)}
                  >
                    <Check size={12} strokeWidth={2.5} aria-hidden="true" />
                    {localizeStatus(buyer.status, language)}
                  </span>
                ) : (
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${getStatusBadge(buyer.status)}`}
                  >
                    {localizeStatus(buyer.status, language)}
                  </span>
                ),
            },
            {
              key: "lastActive",
              label: t("lastActive"),
              render: (buyer) => (
                <span className="text-xs text-slate-400 tabular-nums">
                  {buyer.lastActive || "—"}
                </span>
              ),
            },
            {
              key: "actions",
              label: t("actions"),
              render: (buyer) => (
                <div className="flex flex-wrap items-center gap-1.5">
                  <BuyerSalesOwner
                    buyerId={buyer.id}
                    onOpen={() => {
                      setSalesOwnerSaved(false);
                      setSalesBuyer(buyer.id);
                    }}
                  />
                  {isPendingApproval(buyer.status) && (
                    <>
                      <Tooltip label={t("approveBuyerAction", { name: buyer.business })}>
                        <PermissionGate permission="buyers.manage">
                          <button
                            type="button"
                            className="inline-flex min-h-11 items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                            disabled={actionId !== null || statusBlocked}
                            onClick={() =>
                              onBuyerStatus(buyer.id, "active", buyer.business, buyer.status)
                            }
                          >
                            {actionId === buyer.id ? (
                              <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                            ) : (
                              <Check size={13} aria-hidden="true" />
                            )}
                            {actionId === buyer.id ? t("submitting") : t("approve")}
                          </button>
                        </PermissionGate>
                      </Tooltip>
                      <Tooltip label={t("rejectBuyerAction", { name: buyer.business })}>
                        <PermissionGate permission="buyers.manage">
                          <button
                            type="button"
                            className="inline-flex min-h-11 items-center gap-1 px-3 py-1.5 rounded-xl bg-red-50 text-red-700 hover:bg-red-100 border border-red-200 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
                            disabled={actionId !== null || statusBlocked}
                            onClick={() =>
                              onBuyerStatus(buyer.id, "rejected", buyer.business, buyer.status)
                            }
                          >
                            <X size={13} aria-hidden="true" />
                            {t("reject")}
                          </button>
                        </PermissionGate>
                      </Tooltip>
                    </>
                  )}
                  {buyer.status === "active" && (
                    <Tooltip label={t("suspendBuyerAction", { name: buyer.business })}>
                      <PermissionGate permission="buyers.manage">
                        <button
                          type="button"
                          className="size-11 rounded-xl bg-red-50 text-red-700 hover:bg-red-100 border border-red-200 grid place-items-center cursor-pointer transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
                          disabled={actionId !== null || statusBlocked}
                          onClick={() =>
                            onBuyerStatus(buyer.id, "suspended", buyer.business, buyer.status)
                          }
                          aria-label={t("suspendBuyerAction", { name: buyer.business })}
                          title={t("suspendBuyerAction", { name: buyer.business })}
                        >
                          {actionId === buyer.id ? (
                            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                          ) : (
                            <UserX size={14} aria-hidden="true" />
                          )}
                          <span className="sr-only">
                            {actionId === buyer.id ? t("submitting") : t("suspend")}
                          </span>
                        </button>
                      </PermissionGate>
                    </Tooltip>
                  )}
                  {["active", "suspended"].includes(buyer.status) && (
                    <PermissionGate permission="buyers.manage">
                      <button
                        type="button"
                        className="min-h-11 rounded-xl border border-slate-300 px-3 text-xs font-bold text-slate-700 hover:bg-slate-100 cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                        disabled={actionId !== null || statusBlocked}
                        onClick={() =>
                          onBuyerStatus(buyer.id, "disabled", buyer.business, buyer.status)
                        }
                      >
                        {t("disable")}
                      </button>
                    </PermissionGate>
                  )}
                  {["suspended", "disabled", "rejected"].includes(buyer.status) && (
                    <Tooltip label={t("reactivateBuyerAction", { name: buyer.business })}>
                      <PermissionGate permission="buyers.manage">
                        <button
                          type="button"
                          className="size-11 rounded-xl bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200 grid place-items-center cursor-pointer transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                          disabled={actionId !== null || statusBlocked}
                          onClick={() =>
                            onBuyerStatus(buyer.id, "active", buyer.business, buyer.status)
                          }
                          aria-label={t("reactivateBuyerAction", { name: buyer.business })}
                          title={t("reactivateBuyerAction", { name: buyer.business })}
                        >
                          {actionId === buyer.id ? (
                            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                          ) : (
                            <RotateCcw size={14} aria-hidden="true" />
                          )}
                          <span className="sr-only">
                            {actionId === buyer.id ? t("submitting") : t("reactivate")}
                          </span>
                        </button>
                      </PermissionGate>
                    </Tooltip>
                  )}
                </div>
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
      {salesOwnerSaved && <p role="status">{t("salesBuyerOwnerSaved")}</p>}
      {salesBuyer !== null && (
        <BuyerSalesOwnerDialog
          buyerId={salesBuyer}
          onClose={() => setSalesBuyer(null)}
          onSaved={() => setSalesOwnerSaved(true)}
          onDirtyChange={onDirtyChange}
        />
      )}
    </div>
  );
}
