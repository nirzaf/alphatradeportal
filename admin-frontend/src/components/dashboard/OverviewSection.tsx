import { IconButton } from "@alphatrade/shared";
import type { PortalData } from "@alphatrade/shared";
import { localizeStatus, useLanguage } from "@alphatrade/shared";
import { Boxes, Check, Clock3, PackageCheck, RefreshCw, Users, X } from "lucide-react";

const isPendingApproval = (status: string) => status === "pending" || status === "pending_approval";

function Metric({ icon, label, value, foot, highlight }: { icon: React.ReactNode; label: string; value: string; foot: React.ReactNode; highlight?: boolean }) {
  return <div className={`metricCard${highlight ? " highlight" : ""}`}><div className="metricTop"><span aria-hidden="true">{icon}</span><small>{label.toUpperCase()}</small></div><p>{label}</p><h3>{value}</h3><div className="metricFoot">{foot}</div></div>;
}

function PanelHead({ kicker, title, action }: { kicker: string; title: string; action?: string }) {
  return <div className="panelHead"><div><span>{kicker}</span><h2>{title}</h2></div>{action && <span className="panelMeta">{action}</span>}</div>;
}

type Props = {
  portalData: PortalData;
  isFetching: boolean;
  buyerActionPending: boolean;
  onRefresh: () => void | Promise<void>;
  onBuyerStatus: (id: number, status: "active" | "rejected", business: string) => void;
  onOpenBuyers: () => void;
};

export default function OverviewSection({ portalData, isFetching, buyerActionPending, onRefresh, onBuyerStatus, onOpenBuyers }: Props) {
  const { t, language, formatCurrency, formatDate, formatNumber } = useLanguage();
  const stats = portalData.stats;
  return <>
    <div className="dashWelcome"><div><span className="dashEyebrow">{t("adminDashboard")}</span><h1>{t("platformOverview")}</h1><p>{t("platformOverviewDesc")}</p></div><div className="overviewHeaderActions"><IconButton className="overviewRefreshButton" type="button" pending={isFetching} pendingLabel={t("refreshing")} label={t("refresh")} tooltip={t("refresh")} icon={<RefreshCw size={16} aria-hidden="true" />} onClick={() => void onRefresh()} /><div className="datePill"><span>{t("lastUpdated")}</span><b>{formatDate(new Date())}</b></div></div></div>
    {isFetching ? <div className="skeletonGrid" aria-label={t("loadingPortal")} aria-busy="true">{Array(4).fill(0).map((_, index) => <div key={index} className="skeletonCard" />)}</div> : <div className="metricGrid"><Metric icon={<Users />} label={t("activeBuyers")} value={formatNumber(stats?.activeBuyers ?? 0)} foot={t("currentActiveAccounts")} /><Metric icon={<Clock3 />} label={t("pendingApprovals")} value={formatNumber(stats?.pendingBuyers ?? 0)} foot={t("awaitingReview")} highlight /><Metric icon={<PackageCheck />} label={t("totalOrders")} value={formatNumber(stats?.totalOrders ?? 0)} foot={t("grossValue", { amount: formatCurrency(stats?.grossOrderValue ?? 0) })} /><Metric icon={<Boxes />} label={t("products")} value={formatNumber(stats?.totalProducts ?? 0)} foot={t("inStockCount", { count: formatNumber(stats?.inStockProducts ?? 0) })} /></div>}
    <div className="dashTwoCol adminCols">
      <section className="panel"><PanelHead kicker={t("retention")} title={t("buyerRetention")} action={t("sixMonths")} /><p className="panelDescription">{t("retentionDescription")}</p><div className="retentionSummary"><div><b>{(() => { const latest = portalData.retention.filter(item => item.periodDays === 30).at(-1); return latest ? `${Number(latest.rate).toFixed(1)}%` : "—"; })()}</b><span>{t("retention30Day")}</span></div><span className="goodPill"><Check size={13} aria-hidden="true" /> {t("healthy")}</span></div><div className="retentionBands">{[7, 30, 90].map(periodDays => { const latest = portalData.retention.filter(item => item.periodDays === periodDays).at(-1); const value = latest ? Number(latest.rate) : 0; return <div key={periodDays}><span>{t("retentionDays", { count: periodDays })}</span><b>{value.toFixed(1)}%</b><i><em style={{ width: `${value}%` }} /></i></div>; })}</div></section>
      <section className="panel"><PanelHead kicker={t("approvals")} title={t("newApprovalRequests")} /><div className="approvalCount"><span><b>{formatNumber(stats?.pendingBuyers ?? 0)}</b> {t("pendingApprovals").toLowerCase()}</span><small>{t("updatedNow")}</small></div>{portalData.userRetention.filter(buyer => isPendingApproval(buyer.status)).slice(0, 3).map(buyer => <div className="approval" key={buyer.id}><span className="avatar">{buyer.contact.split(" ").map(word => word[0]).join("").slice(0, 2)}</span><div><b>{buyer.business}</b><small>{buyer.contact} - {buyer.lastActive}</small></div><button className="approve" disabled={buyerActionPending} onClick={() => onBuyerStatus(buyer.id, "active", buyer.business)} aria-label={`${t("approve")} ${buyer.business}`}><Check size={14} aria-hidden="true" /></button><button className="reject" disabled={buyerActionPending} onClick={() => onBuyerStatus(buyer.id, "rejected", buyer.business)} aria-label={`${t("reject")} ${buyer.business}`}><X size={14} aria-hidden="true" /></button></div>)}<button className="outlineButton" onClick={onOpenBuyers}>{t("buyerManagement")}</button></section>
    </div>
    <section className="panel"><PanelHead kicker={t("userRetention")} title={t("buyerActivityMatrix")} /><div className="retentionUserTable"><div className="retentionUserRow retentionUserHead">{[t("buyer"), t("order"), t("retentionDays", { count: 7 }), t("retentionDays", { count: 30 }), t("retentionDays", { count: 90 }), t("status"), t("lastActive")].map(label => <span key={label}>{label}</span>)}</div>{portalData.userRetention.slice(0, 5).map(buyer => <div className="retentionUserRow" key={buyer.id}><span data-label={t("buyer")}><b>{buyer.business}</b><small>{buyer.contact}</small></span><span data-label={t("orders")}>{formatNumber(buyer.orders)}</span><span data-label={t("retentionDays", { count: 7 })} className="retentionValue">{buyer.retention7}%</span><span data-label={t("retentionDays", { count: 30 })} className="retentionValue">{buyer.retention30}%</span><span data-label={t("retentionDays", { count: 90 })} className="retentionValue">{buyer.retention90}%</span><span data-label={t("status")}>{buyer.status === "active" ? <span className="statusCheckIcon" title={localizeStatus(buyer.status, language)}><Check size={14} strokeWidth={2.5} aria-hidden="true" /><span className="srOnly">{localizeStatus(buyer.status, language)}</span></span> : <span className={`userHealth ${isPendingApproval(buyer.status) ? "new-approval" : "at-risk"}`}>{localizeStatus(buyer.status, language)}</span>}</span><span data-label={t("lastActive")} className="mutedCell">{buyer.lastActive}</span></div>)}</div></section>
  </>;
}
