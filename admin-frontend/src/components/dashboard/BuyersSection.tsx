import { Pagination, ResponsiveTable, Tooltip, localizeStatus, useLanguage } from "@alphatrade/shared";
import type { BuyerRow, PortalData } from "@alphatrade/shared";
import { Check, Loader2, RotateCcw, Search, UserX, X } from "lucide-react";

const isPendingApproval = (status: string) => status === "pending" || status === "pending_approval";

type Props = {
  buyers: BuyerRow[];
  portalData: PortalData;
  loading: boolean;
  error: string;
  page: number;
  totalCount: number;
  search: string;
  status: string;
  actionId: number | null;
  onSearch: (value: string) => void;
  onStatus: (value: string) => void;
  onPage: (page: number) => void;
  onBuyerStatus: (id: number, status: "active" | "suspended" | "rejected", business: string) => void;
};

export default function BuyersSection({
  buyers,
  portalData,
  loading,
  error,
  page,
  totalCount,
  search,
  status,
  actionId,
  onSearch,
  onStatus,
  onPage,
  onBuyerStatus,
}: Props) {
  const { t, language, formatNumber } = useLanguage();

  return (
    <div className="listPage">
      <div className="pageToolbar">
        <div>
          <span className="dashEyebrow">{t("adminConsole")}</span>
          <h1>{t("buyerManagement")}</h1>
          <p>{t("buyerManagementDesc")}</p>
        </div>
      </div>
      <div className="sectionMetrics">
        <span>
          <b>{formatNumber(totalCount)}</b>
          <small>{t("totalBuyers")}</small>
        </span>
        <span>
          <b>{formatNumber(portalData.userRetention.filter((buyer) => buyer.status === "active").length)}</b>
          <small>{t("active")}</small>
        </span>
        <span>
          <b>{formatNumber(portalData.userRetention.filter((buyer) => isPendingApproval(buyer.status)).length)}</b>
          <small>{t("pending")}</small>
        </span>
      </div>
      <section className="panel listPanel">
        {error && (
          <div className="apiError" role="alert">
            {error}
          </div>
        )}
        <div className="listToolbar">
          <label className="listSearch">
            <Search size={16} aria-hidden="true" />
            <span className="srOnly">{t("searchBuyers")}</span>
            <input
              name="buyer-search"
              value={search}
              onChange={(event) => onSearch(event.target.value)}
              placeholder={t("searchBuyers")}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <select
            name="buyer-status-filter"
            value={status}
            onChange={(event) => onStatus(event.target.value)}
            aria-label={t("filterByStatus")}
          >
            <option value="">{t("allStatuses")}</option>
            {[
              ["active", t("active")],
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
            <>
              <h3>{t("noBuyers")}</h3>
              <p>{t("tryAnother")}</p>
            </>
          }
          columns={[
            {
              key: "business",
              label: t("business"),
              render: (buyer) => <span className="primaryCell">{buyer.business}</span>,
            },
            { key: "contact", label: t("contact"), render: (buyer) => buyer.contact },
            { key: "orders", label: t("orders"), render: (buyer) => formatNumber(buyer.orders) },
            {
              key: "status",
              label: t("status"),
              render: (buyer) => (
                buyer.status === "active" ? (
                  <span className="statusCheckIcon" title={localizeStatus(buyer.status, language)}>
                    <Check size={14} strokeWidth={2.5} aria-hidden="true" />
                    <span className="srOnly">{localizeStatus(buyer.status, language)}</span>
                  </span>
                ) : (
                  <span className={`dataStatus ${buyer.status}`}>
                    {localizeStatus(buyer.status, language)}
                  </span>
                )
              ),
            },
            { key: "lastActive", label: t("lastActive"), render: (buyer) => buyer.lastActive || "—" },
            {
              key: "actions",
              label: t("actions"),
              className: "actionsCell",
              render: (buyer) => (
                <div className="tableActions">
                  {isPendingApproval(buyer.status) && (
                    <>
                      <Tooltip label={t("approveBuyerAction", { name: buyer.business })}>
                        <button
                          type="button"
                          className="approve"
                          disabled={actionId !== null}
                          onClick={() => onBuyerStatus(buyer.id, "active", buyer.business)}
                        >
                          {actionId === buyer.id ? (
                            <Loader2 size={14} className="spinning" aria-hidden="true" />
                          ) : (
                            <Check size={14} aria-hidden="true" />
                          )}
                          {actionId === buyer.id ? t("submitting") : t("approve")}
                        </button>
                      </Tooltip>
                      <Tooltip label={t("rejectBuyerAction", { name: buyer.business })}>
                        <button
                          type="button"
                          className="reject"
                          disabled={actionId !== null}
                          onClick={() => onBuyerStatus(buyer.id, "rejected", buyer.business)}
                        >
                          <X size={14} aria-hidden="true" />
                          {t("reject")}
                        </button>
                      </Tooltip>
                    </>
                  )}
                  {buyer.status === "active" && (
                    <Tooltip label={t("suspendBuyerAction", { name: buyer.business })}>
                      <button
                        type="button"
                        className="tableActionButton suspend"
                        disabled={actionId !== null}
                        onClick={() => onBuyerStatus(buyer.id, "suspended", buyer.business)}
                        aria-label={t("suspendBuyerAction", { name: buyer.business })}
                        title={t("suspendBuyerAction", { name: buyer.business })}
                      >
                        {actionId === buyer.id ? (
                          <Loader2 size={15} className="spinning" aria-hidden="true" />
                        ) : (
                          <UserX size={15} aria-hidden="true" />
                        )}
                        <span className="srOnly">
                          {actionId === buyer.id ? t("submitting") : t("suspend")}
                        </span>
                      </button>
                    </Tooltip>
                  )}
                  {["suspended", "disabled"].includes(buyer.status) && (
                    <Tooltip label={t("reactivateBuyerAction", { name: buyer.business })}>
                      <button
                        type="button"
                        className="tableActionButton approve"
                        disabled={actionId !== null}
                        onClick={() => onBuyerStatus(buyer.id, "active", buyer.business)}
                        aria-label={t("reactivateBuyerAction", { name: buyer.business })}
                        title={t("reactivateBuyerAction", { name: buyer.business })}
                      >
                        {actionId === buyer.id ? (
                          <Loader2 size={15} className="spinning" aria-hidden="true" />
                        ) : (
                          <RotateCcw size={15} aria-hidden="true" />
                        )}
                        <span className="srOnly">
                          {actionId === buyer.id ? t("submitting") : t("reactivate")}
                        </span>
                      </button>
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
    </div>
  );
}
