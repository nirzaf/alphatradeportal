import { useEffectiveAccess } from "@alphatrade/shared";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AsyncButton,
  Pagination,
  ResponsiveTable,
  localizeStatus,
  useLanguage,
} from "@alphatrade/shared";
import type { AdminOrderRow } from "@alphatrade/shared";
import { Eye, Search } from "lucide-react";
import {
  downloadAdminClaimAttachment,
  listAdminClaims,
  getAdminClaim,
  updateAdminClaim,
  type AdminClaim,
} from "@/api/adminClaims";

type Props = {
  orders: AdminOrderRow[];
  loading: boolean;
  error: string;
  page: number;
  totalCount: number;
  submittedOrders: number | null;
  search: string;
  status: string;
  onSearch: (value: string) => void;
  onStatus: (value: string) => void;
  onOpenOrder: (id: number) => void;
  onPage: (page: number) => void;
  selectedClaimId?: number | null;
  onClearSelectedClaim?: () => void;
};

export default function OrdersSection({
  orders,
  loading,
  error,
  page,
  totalCount,
  submittedOrders,
  search,
  status,
  onSearch,
  onStatus,
  onOpenOrder,
  onPage,
  selectedClaimId,
  onClearSelectedClaim,
}: Props) {
  const access = useEffectiveAccess();
  const { t, language, formatCurrency, formatDate, formatNumber } = useLanguage();
  const safeOrders = orders || [];
  const [claims, setClaims] = useState<AdminClaim[]>([]);
  const [claimsLoading, setClaimsLoading] = useState(true);
  const [claimsError, setClaimsError] = useState("");
  const [claimsRefreshVersion, setClaimsRefreshVersion] = useState(0);
  const [claimAction, setClaimAction] = useState<string | null>(null);
  const [attachmentAction, setAttachmentAction] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  const claimFilters = new URLSearchParams();
  for (const key of ["beforeId", "status", "orderNumber"]) {
    const value = params.get(`claim_${key}`);
    if (value) claimFilters.set(key, value);
  }
  const claimFilterQuery = claimFilters.toString();
  useEffect(() => {
    const refreshClaims = () => setClaimsRefreshVersion((version) => version + 1);
    window.addEventListener("alpha:notification-claims-changed", refreshClaims);
    return () => window.removeEventListener("alpha:notification-claims-changed", refreshClaims);
  }, []);
  function updateClaimFilter(key: string, value: string) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (key !== "beforeId") next.delete("claim_beforeId");
        if (value) next.set(`claim_${key}`, value);
        else next.delete(`claim_${key}`);
        return next;
      },
      { replace: key !== "beforeId" },
    );
  }

  useEffect(() => {
    const controller = new AbortController();
    setClaimsLoading(true);
    const result = selectedClaimId
      ? getAdminClaim(selectedClaimId, controller.signal).then((claim) => [claim])
      : listAdminClaims(controller.signal, claimFilterQuery);
    void result
      .then((rows) => {
        if (!controller.signal.aborted) {
          setClaims(rows);
          setClaimsError("");
        }
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setClaimsError(cause instanceof Error ? cause.message : t("unableLoad"));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setClaimsLoading(false);
      });
    return () => controller.abort();
  }, [t, claimFilterQuery, selectedClaimId, claimsRefreshVersion]);

  async function transitionClaim(
    claimId: number,
    nextStatus: "under_review" | "approved" | "rejected" | "cancelled",
  ) {
    if (!access.can("orders.manage")) return;
    const action = `${claimId}:${nextStatus}`;
    if (claimAction) return;
    setClaimAction(action);
    setClaimsError("");
    try {
      const updated = await updateAdminClaim(claimId, nextStatus);
      setClaims((current) => current.map((claim) => (claim.id === claimId ? updated : claim)));
    } catch (cause) {
      setClaimsError(cause instanceof Error ? cause.message : t("unableLoad"));
    } finally {
      setClaimAction(null);
    }
  }

  async function openAttachment(claimId: number, attachmentId: number) {
    const action = `${claimId}:${attachmentId}`;
    if (attachmentAction) return;
    setAttachmentAction(action);
    setClaimsError("");
    // Open the tab while the click still counts as user activation, and keep
    // its handle: with "noopener" window.open always returns null.
    let preview: Window | null;
    try {
      preview = window.open("about:blank", "_blank");
    } catch {
      setClaimsError(t("claimAttachmentOpenFailed"));
      setAttachmentAction(null);
      return;
    }
    let blob: Blob;
    try {
      ({ blob } = await downloadAdminClaimAttachment(claimId, attachmentId));
    } catch {
      preview?.close();
      setClaimsError(t("claimAttachmentUnavailable"));
      setAttachmentAction(null);
      return;
    }
    let url: string | undefined;
    try {
      const createdUrl = URL.createObjectURL(blob);
      url = createdUrl;
      if (preview) {
        preview.opener = null;
        preview.location.href = createdUrl;
      } else {
        window.location.assign(createdUrl);
      }
      window.setTimeout(() => URL.revokeObjectURL(createdUrl), 60_000);
    } catch {
      if (url) URL.revokeObjectURL(url);
      preview?.close();
      setClaimsError(t("claimAttachmentOpenFailed"));
    } finally {
      setAttachmentAction(null);
    }
  }

  function claimReasonLabel(reason: string) {
    return (
      {
        damaged: t("claimDamaged"),
        missing: t("claimMissing"),
        wrong_item: t("claimWrongItem"),
        quality_issue: t("claimQualityIssue"),
        other: t("claimOther"),
      }[reason] ?? reason
    );
  }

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
          <small className="text-xs font-semibold text-slate-500">{t("matchingOrders")}</small>
        </div>
        <div className="p-4 rounded-2xl border border-amber-200 bg-amber-50/40 shadow-xs">
          <b className="font-display font-extrabold text-2xl text-amber-800 block tabular-nums">
            {submittedOrders === null ? "—" : formatNumber(submittedOrders)}
          </b>
          <small className="text-xs font-semibold text-amber-700">
            {t("submittedOrdersAwaitingReview")}
          </small>
          <small className="mt-1 block text-[11px] text-amber-700">
            {t("globalCountIndependentOfFilters")}
          </small>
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

      <section
        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5"
        aria-labelledby="admin-claims-title"
      >
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <span className="block text-[10px] font-black uppercase tracking-wider text-brand">
              {t("claims")}
            </span>
            <h2 id="admin-claims-title" className="font-display text-lg font-extrabold text-ink">
              {t("claims")}
            </h2>
            <p className="mt-1 text-xs text-slate-600">{t("claimsDesc")}</p>
            {selectedClaimId && (
              <p className="mt-2 text-xs font-semibold text-brand">
                {t("notificationSelectedClaim", { id: selectedClaimId })}
              </p>
            )}
          </div>
          {selectedClaimId && onClearSelectedClaim && (
            <button
              type="button"
              onClick={onClearSelectedClaim}
              className="min-h-11 rounded-lg px-3 text-xs font-bold text-slate-700 underline"
            >
              {t("notificationClearSelection")}
            </button>
          )}
        </div>
        {claimsError && (
          <p
            className="mb-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700"
            role="alert"
          >
            {claimsError}
          </p>
        )}
        {!selectedClaimId && (
          <label>
            {t("claimStatus")}
            <select
              className="min-h-11 px-3"
              value={claimFilters.get("status") ?? ""}
              onChange={(event) => updateClaimFilter("status", event.target.value)}
            >
              <option value="">{t("allStatuses")}</option>
              {["submitted", "under_review", "approved", "rejected", "cancelled"].map((status) => (
                <option key={status} value={status}>
                  {localizeStatus(status, language)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {t("searchOrders")}
          <input
            className="min-h-11 px-3"
            value={claimFilters.get("orderNumber") ?? ""}
            onChange={(event) => updateClaimFilter("orderNumber", event.target.value)}
          />
        </label>
        <button
          className="min-h-11 px-3"
          disabled={claimsLoading || !claimFilters.has("beforeId")}
          onClick={() => updateClaimFilter("beforeId", "")}
        >
          {t("reset")}
        </button>
        <button
          className="min-h-11 px-3"
          disabled={claimsLoading || claims.length < 20}
          onClick={() => updateClaimFilter("beforeId", String(claims.at(-1)?.id))}
        >
          {t("paginationNext")}
        </button>
        {claimsLoading ? (
          <p className="text-xs font-semibold text-slate-500" role="status">
            {t("loadingPortal")}
          </p>
        ) : claims.length === 0 ? (
          <p className="text-xs font-semibold text-slate-500">{t("noClaims")}</p>
        ) : (
          <ul className="space-y-3">
            {claims.map((claim) => {
              const actions =
                claim.status === "submitted"
                  ? ([
                      ["under_review", t("markUnderReview")],
                      ["cancelled", t("cancel")],
                    ] as const)
                  : claim.status === "under_review"
                    ? ([
                        ["approved", t("approve")],
                        ["rejected", t("reject")],
                        ["cancelled", t("cancel")],
                      ] as const)
                    : [];
              return (
                <li key={claim.id} className="rounded-xl border border-slate-200 p-3 sm:p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-ink">
                        #{claim.order_number} · {t("claimStatus")}:{" "}
                        {localizeStatus(claim.status, language)}
                      </p>
                      <p className="mt-1 text-xs text-slate-600">
                        {t("claimReason")}: {claimReasonLabel(claim.reason)} ·{" "}
                        {formatNumber(claim.items.length)} {t("items")}
                      </p>
                      {claim.notes && <p className="mt-2 text-xs text-slate-700">{claim.notes}</p>}
                    </div>
                    {access.can("orders.manage") && actions.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {actions.map(([status, label]) => (
                          <AsyncButton
                            key={status}
                            type="button"
                            pending={claimAction === `${claim.id}:${status}`}
                            pendingLabel={t("submitting")}
                            disabled={claimAction !== null}
                            onClick={() => void transitionClaim(claim.id, status)}
                            className="min-h-11 px-3 text-xs"
                          >
                            {label}
                          </AsyncButton>
                        ))}
                      </div>
                    )}
                  </div>
                  {claim.attachments.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                      {claim.attachments.map((attachment) => (
                        <button
                          key={attachment.id}
                          type="button"
                          className="min-h-11 rounded-xl border border-slate-200 px-3 text-xs font-bold text-slate-700 hover:border-brand/40 hover:bg-brand-soft/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-wait disabled:opacity-60"
                          disabled={attachmentAction !== null}
                          onClick={() => void openAttachment(claim.id, attachment.id)}
                        >
                          {attachmentAction === `${claim.id}:${attachment.id}`
                            ? t("loadingPortal")
                            : attachment.filename}
                        </button>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
