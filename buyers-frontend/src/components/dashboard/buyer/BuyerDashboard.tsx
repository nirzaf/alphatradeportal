import { useState } from "react";
import type { PortalData, Product } from "@alphatrade/shared";
import { localizeStatus, useLanguage } from "@alphatrade/shared";
import {
  Check, CircleDollarSign, Clock3,
  ChevronRight, Heart, LayoutDashboard, PackageCheck, Plus,
  RefreshCw, Search, ShoppingBag, Truck, UserCheck,
} from "lucide-react";

function Metric({ icon, label, value, foot }: { icon: React.ReactNode; label: string; value: string; foot: React.ReactNode }) {
  return (
    <div className="metricCard">
      <div className="metricTop"><span>{icon}</span><small>{label.toUpperCase()}</small></div>
      <p>{label}</p><h3>{value}</h3>
      <div className="metricFoot">{foot}</div>
    </div>
  );
}

function PanelHead({ kicker, title, action }: { kicker: string; title: string; action?: string }) {
  return (
    <div className="panelHead">
      <div><span>{kicker}</span><h2>{title}</h2></div>
      {action && <button>{action} <ChevronRight size={14} /></button>}
    </div>
  );
}

type Props = {
  user: { name: string };
  portalData: PortalData;
  isFetching: boolean;
  products: Product[];
  setView: (v: "catalog" | "buyer") => void;
  setTrackingOrder: (o: any) => void;
  showToast: (msg: string) => void;
};

export default function BuyerDashboard({ user, portalData, isFetching, products, setView, setTrackingOrder, showToast }: Props) {
  const { t, language, formatCurrency, formatNumber, formatDate } = useLanguage();
  const [section, setSection] = useState<"overview" | "orders" | "saved" | "reorders">("overview");

  const liveOrders = portalData.orders.map(o => ({
    id: o.id, date: formatDate(o.date), items: Number(o.items),
    amount: formatCurrency(Number(o.amount)),
    status: localizeStatus(o.status, language),
  }));
  const totalSpend = portalData.orders.reduce((sum, order) => sum + Number(order.amount), 0);
  const monthBuckets = Array.from({ length: 6 }, (_, index) => {
    const date = new Date();
    date.setDate(1);
    date.setMonth(date.getMonth() - 5 + index);
    return { date, label: new Intl.DateTimeFormat(language === "en" ? "en-LK" : language + "-LK", { month: "short" }).format(date), total: 0 };
  });
  portalData.orders.forEach(order => {
    const date = new Date(order.date);
    const bucket = monthBuckets.find(month => month.date.getFullYear() === date.getFullYear() && month.date.getMonth() === date.getMonth());
    if (bucket) bucket.total += Number(order.amount);
  });
  const maxMonthlySpend = Math.max(...monthBuckets.map(month => month.total), 1);
  const monthlySpend = monthBuckets.map(month => ({ ...month, height: month.total ? Math.max(8, (month.total / maxMonthlySpend) * 100) : 0 }));

  return (
    <div className="dashboardShell">
      <aside className="dashNav">
        <div>
          <span className="navLabel">{t("buyerPortal")}</span>
          <button className={section === "overview" ? "active" : ""} onClick={() => setSection("overview")}><LayoutDashboard size={17} /> {t("overview")}</button>
          <button className={section === "orders" ? "active" : ""} onClick={() => setSection("orders")}><ShoppingBag size={17} /> {t("myOrders")} <em>{formatNumber(liveOrders.filter(o => o.status.toLowerCase() === "processing").length)}</em></button>
          <button className={section === "saved" ? "active" : ""} onClick={() => setSection("saved")}><Heart size={17} /> {t("savedProducts")}</button>
          <button className={section === "reorders" ? "active" : ""} onClick={() => setSection("reorders")}><RefreshCw size={17} /> {t("reorderLists")}</button>
        </div>
        <div className="accountHealth"><UserCheck size={21} /><span><b>{t("verifiedBuyer")}</b><small>{t("activeTradeAccount")}</small></span></div>
      </aside>

      <div className="dashContent">
        {section === "overview" ? (
          <>
            <div className="dashWelcome">
              <div>
                <span className="dashEyebrow">{t("buyerDashboard")}</span>
                <h1>{t("goodMorning", { name: user.name })}</h1>
                <p>{t("buyerDashboardDesc")}</p>
              </div>
              <button onClick={() => setView("catalog")}><Plus size={17} /> {t("createNewOrder")}</button>
            </div>
            {isFetching ? (
              <div className="skeletonGrid">{Array(4).fill(0).map((_, i) => <div key={i} className="skeletonCard" />)}</div>
            ) : (
              <div className="metricGrid buyerMetrics">
                <Metric icon={<CircleDollarSign />} label={t("recordedSpend")} value={formatCurrency(totalSpend)} foot={t("submittedOrders")} />
                <Metric icon={<ShoppingBag />} label={t("ordersOnRecord")} value={formatNumber(liveOrders.length)} foot={t("submittedOrders")} />
                <Metric icon={<Truck />} label={t("inTransit")} value={formatNumber(liveOrders.filter(o => o.status.toLowerCase() === "processing").length)} foot={t("estimatedArrival")} />
                <Metric icon={<Clock3 />} label={t("accountStatus")} value={t("active")} foot={t("contactFinance")} />
              </div>
            )}
            <div className="dashTwoCol buyerCols">
              <section className="panel spendPanel">
                <PanelHead kicker={t("purchasing")} title={t("monthlySpend")} action={t("lastSixMonths")} />
                <div className="spendTotal"><div><small>{t("totalSpend")}</small><b>{formatCurrency(totalSpend)}</b></div></div>
                <div className="barChart">
                  {monthlySpend.map((month, i) => (
                    <div key={month.label}><span style={{ height: `${month.height}%` }} className={i === monthlySpend.length - 1 ? "current" : ""} /><small>{month.label}</small></div>
                  ))}
                </div>
              </section>
              <section className="panel deliveryPanel">
                <PanelHead kicker={t("liveOrder")} title={t("deliveryProgress")} />
                {liveOrders[0] ? <>
                <div className="deliveryOrder"><span>Order #{liveOrders[0].id}</span><b>{liveOrders[0].amount}</b></div>
                <div className="deliverySteps">
                  {(() => {
                    const status = (liveOrders[0]?.status || "").toLowerCase();
                    const isPrep = status === "processing" || status === "dispatched" || status === "delivered";
                    const isShipped = status === "dispatched" || status === "delivered";
                    const isDelivered = status === "delivered";
                    return (
                      <>
                        <div className="done"><i><Check size={13} /></i><span><b>{t("orderConfirmed")}</b><small>{liveOrders[0]?.date}</small></span></div>
                        <div className={isPrep ? "done" : ""}><i>{isPrep ? <Check size={13} /> : <Truck size={13} />}</i><span><b>{t("preparingOrder")}</b><small>{t("packingItems")}</small></span></div>
                        <div className={isShipped ? "done" : ""}><i>{isShipped ? <Check size={13} /> : <Truck size={13} />}</i><span><b>{t("outForDelivery")}</b><small>{t("expectedTomorrow")}</small></span></div>
                        <div className={isDelivered ? "done" : ""}><i>{isDelivered ? <Check size={13} /> : <PackageCheck size={13} />}</i><span><b>{t("delivered")}</b></span></div>
                      </>
                    );
                  })()}
                </div>
                <button className="outlineButton" onClick={() => setTrackingOrder(liveOrders[0])}>{t("tracking")}</button>
                </> : <div className="empty"><PackageCheck /><h3>{t("noDeliveries")}</h3><p>{t("ordersWillAppear")}</p></div>}
              </section>
            </div>
            <section className="panel tablePanel">
              <PanelHead kicker={t("orderHistory")} title={t("recentOrders")} action={t("viewAllOrders")} />
              <div className="dashTable">
                <div className="tableRow tableHeader"><span>{t("order")}</span><span>{t("date")}</span><span>{t("items")}</span><span>{t("amount")}</span><span>{t("status")}</span><span /></div>
                {liveOrders.length ? liveOrders.map(o => (
                  <div className="tableRow" key={o.id}>
                    <b>#{o.id}</b><span>{o.date}</span><span>{formatNumber(o.items)} {t("cases")}</span><b>{o.amount}</b>
                    <span><i className={`status ${o.status.toLowerCase()}`} />{o.status}</span>
                    <button aria-label={t("tracking")} onClick={() => setTrackingOrder(o)}><ChevronRight size={16} /></button>
                  </div>
                )) : <div className="empty">{t("noOrders")}</div>}
              </div>
            </section>
          </>
        ) : (
          <div className="adminPage">
            <div className="dashWelcome"><div><span className="dashEyebrow">{section === "orders" ? t("myOrders") : section === "saved" ? t("savedProducts") : t("reorderLists")}</span><h1>{section === "orders" ? t("myOrders") : section === "saved" ? t("savedProducts") : t("reorderLists")}</h1></div></div>
            {section === "orders" && (
              <section className="panel adminDataPanel">
                <div className="adminToolbar">
                  <div className="adminSearch"><Search size={16} /><input name="order-search" placeholder={t("searchOrders")} aria-label={t("searchOrders")} /></div>
                </div>
                <div className="adminGridRow adminGridHead" style={{ "--columns": 5 } as React.CSSProperties}>
                  {[t("order"), t("date"), t("items"), t("totalSpend"), t("status")].map(h => <span key={h}>{h}</span>)}
                </div>
                {liveOrders.length ? liveOrders.map(o => (
                  <div className="adminGridRow" key={o.id}>
                    <span className="primaryCell">#{o.id}</span><span>{o.date}</span><span>{formatNumber(o.items)} {t("cases")}</span><b>{o.amount}</b>
                    <span className={`dataStatus ${o.status.toLowerCase()}`}>{o.status}</span>
                  </div>
                )) : <div className="empty">{t("noOrders")}</div>}
              </section>
            )}
            {section === "saved" && (
              <div className="savedGrid">
                <div className="empty"><Heart /><h3>{t("noSavedProducts")}</h3><p>{t("saveProductsDesc")}</p></div>
              </div>
            )}
            {section === "reorders" && (
              <div className="reorderGrid">
                <div className="empty"><RefreshCw /><h3>{t("noReorderLists")}</h3><p>{t("reorderListsDesc")}</p></div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
