import { useEffect, useMemo, useState } from "react";
import type { PortalData, Product } from "@alphatrade/shared";
import { localizeStatus, ResponsiveTable, useLanguage } from "@alphatrade/shared";
import {
  Check, CircleDollarSign, Clock3,
  ChevronRight, Heart, LayoutDashboard, PackageCheck, Plus,
  RefreshCw, Search, ShoppingBag, Truck, UserCheck,
} from "lucide-react";

function Metric({ icon, label, value, foot }: { icon: React.ReactNode; label: string; value: string; foot: React.ReactNode }) {
  return (
    <div className="metricCard">
      <div className="metricTop"><span aria-hidden="true">{icon}</span><small>{label.toUpperCase()}</small></div>
      <p>{label}</p><h3>{value}</h3>
      <div className="metricFoot"><span className="metricStatusDot" aria-hidden="true" />{foot}</div>
    </div>
  );
}

function PanelHead({ kicker, title, action }: { kicker: string; title: string; action?: string }) {
  return (
    <div className="panelHead">
      <div><span>{kicker}</span><h2>{title}</h2></div>
      {action && <span className="panelMeta">{action}</span>}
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
  type BuyerSection = "overview" | "orders" | "saved" | "reorders";
  const queryState = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedSection = params.get("buyerSection") as BuyerSection | null;
    const validSections: BuyerSection[] = ["overview", "orders", "saved", "reorders"];
    return { section: validSections.includes(requestedSection as BuyerSection) ? requestedSection as BuyerSection : "overview", orderSearch: params.get("buyerOrderSearch") ?? "" };
  }, []);
  const [section, setSectionState] = useState<BuyerSection>(queryState.section);
  const [orderSearch, setOrderSearchState] = useState(queryState.orderSearch);

  function updateQuery(updates: Record<string, string | undefined>) {
    const params = new URLSearchParams(window.location.search);
    Object.entries(updates).forEach(([key, value]) => value ? params.set(key, value) : params.delete(key));
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }
  function setSection(next: BuyerSection) { setSectionState(next); updateQuery({ buyerSection: next === "overview" ? undefined : next }); }
  function setOrderSearch(next: string) { setOrderSearchState(next); updateQuery({ buyerOrderSearch: next }); }
  useEffect(() => {
    const handlePopState = () => {
      const params = new URLSearchParams(window.location.search);
      const requestedSection = params.get("buyerSection") as BuyerSection | null;
      const validSections: BuyerSection[] = ["overview", "orders", "saved", "reorders"];
      setSectionState(validSections.includes(requestedSection as BuyerSection) ? requestedSection as BuyerSection : "overview");
      setOrderSearchState(params.get("buyerOrderSearch") ?? "");
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const liveOrders = portalData.orders.map(o => ({
    id: o.id, date: formatDate(o.date), items: Number(o.items),
    amount: formatCurrency(Number(o.amount)),
    status: localizeStatus(o.status, language),
  }));
  const filteredOrders = liveOrders.filter(order => order.id.toString().toLowerCase().includes(orderSearch.trim().toLowerCase()));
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
  const chartSummary = t("monthlySpendChartSummary", { total: formatCurrency(totalSpend) });
  const chartTicks = [maxMonthlySpend, maxMonthlySpend / 2, 0];

  return (
    <div className="dashboardShell">
      <aside className="dashNav">
        <div>
          <span className="navLabel">{t("buyerPortal")}</span>
          <button type="button" className={section === "overview" ? "active" : ""} aria-current={section === "overview" ? "page" : undefined} onClick={() => setSection("overview")}><LayoutDashboard size={17} aria-hidden="true" /> {t("overview")}</button>
          <button type="button" className={section === "orders" ? "active" : ""} aria-current={section === "orders" ? "page" : undefined} onClick={() => setSection("orders")}><ShoppingBag size={17} aria-hidden="true" /> {t("myOrders")} <em>{formatNumber(liveOrders.filter(o => o.status.toLowerCase() === "processing").length)}</em></button>
          <button type="button" className={section === "saved" ? "active" : ""} aria-current={section === "saved" ? "page" : undefined} onClick={() => setSection("saved")}><Heart size={17} aria-hidden="true" /> {t("savedProducts")}</button>
          <button type="button" className={section === "reorders" ? "active" : ""} aria-current={section === "reorders" ? "page" : undefined} onClick={() => setSection("reorders")}><RefreshCw size={17} aria-hidden="true" /> {t("reorderLists")}</button>
        </div>
        <div className="accountHealth"><UserCheck size={21} aria-hidden="true" /><span><b>{t("verifiedBuyer")}</b><small>{t("activeTradeAccount")}</small></span></div>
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
              <button type="button" onClick={() => setView("catalog")}><Plus size={17} aria-hidden="true" /> {t("createNewOrder")}</button>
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
                <div className="buyerSpendChart" role="img" aria-label={chartSummary}>
                  <div className="buyerSpendAxis" aria-hidden="true">{chartTicks.map(tick => <span key={tick}>{formatCurrency(tick)}</span>)}</div>
                  <div className="barChart">
                  {monthlySpend.map((month, i) => (
                    <div key={month.label}><span title={`${month.label}: ${formatCurrency(month.total)}`} style={{ height: `${month.height}%` }} className={i === monthlySpend.length - 1 ? "current" : ""} /><small>{month.label}</small></div>
                  ))}
                  </div>
                </div>
                <table className="srOnly"><caption>{t("monthlySpendTable")}</caption><thead><tr><th>{t("date")}</th><th>{t("amount")}</th></tr></thead><tbody>{monthlySpend.map(month => <tr key={month.label}><th scope="row">{month.label}</th><td>{formatCurrency(month.total)}</td></tr>)}</tbody></table>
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
                <button type="button" className="outlineButton" onClick={() => setTrackingOrder(liveOrders[0])}>{t("tracking")}</button>
                </> : <div className="empty"><PackageCheck /><h3>{t("noDeliveries")}</h3><p>{t("ordersWillAppear")}</p></div>}
              </section>
            </div>
            <section className="panel tablePanel">
              <PanelHead kicker={t("orderHistory")} title={t("recentOrders")} action={t("viewAllOrders")} />
              <ResponsiveTable
                caption={t("recentOrders")}
                rows={liveOrders.slice(0, 5)}
                getRowKey={order => order.id}
                empty={<><h3>{t("noOrders")}</h3><p>{t("ordersWillAppear")}</p></>}
                columns={[
                  { key: "order", label: t("order"), render: order => <b>#{order.id}</b> },
                  { key: "date", label: t("date"), render: order => order.date },
                  { key: "items", label: t("items"), render: order => `${formatNumber(order.items)} ${t("cases")}` },
                  { key: "amount", label: t("amount"), render: order => <b>{order.amount}</b> },
                  { key: "status", label: t("status"), render: order => <span><i className={`status ${order.status.toLowerCase()}`} />{order.status}</span> },
                  { key: "action", label: t("actions"), className: "actionsCell", render: order => <button type="button" className="tableIconButton" aria-label={`${t("tracking")} ${order.id}`} onClick={() => setTrackingOrder(order)}><ChevronRight size={16} aria-hidden="true" /></button> },
                ]}
              />
            </section>
          </>
        ) : (
          <div className="listPage">
            <div className="dashWelcome"><div><span className="dashEyebrow">{section === "orders" ? t("myOrders") : section === "saved" ? t("savedProducts") : t("reorderLists")}</span><h1>{section === "orders" ? t("myOrders") : section === "saved" ? t("savedProducts") : t("reorderLists")}</h1></div></div>
            {section === "orders" && (
              <section className="panel listPanel">
                <div className="listToolbar">
                  <label className="listSearch"><Search size={16} aria-hidden="true" /><span className="srOnly">{t("searchOrders")}</span><input name="order-search" value={orderSearch} onChange={event => setOrderSearch(event.target.value)} placeholder={t("searchOrders")} aria-label={t("searchOrders")} autoComplete="off" spellCheck={false} /></label>
                </div>
                <ResponsiveTable
                  caption={t("myOrders")}
                  rows={filteredOrders}
                  getRowKey={order => order.id}
                  empty={<><h3>{t("noOrders")}</h3><p>{t("ordersWillAppear")}</p></>}
                  columns={[
                    { key: "order", label: t("order"), render: order => <span className="primaryCell">#{order.id}</span> },
                    { key: "date", label: t("date"), render: order => order.date },
                    { key: "items", label: t("items"), render: order => `${formatNumber(order.items)} ${t("cases")}` },
                    { key: "amount", label: t("totalSpend"), render: order => <b>{order.amount}</b> },
                    { key: "status", label: t("status"), render: order => <span className={`dataStatus ${order.status.toLowerCase()}`}>{order.status}</span> },
                  ]}
                />
              </section>
            )}
            {section === "saved" && (
              <div className="savedGrid">
                <div className="empty buyerActionEmpty"><Heart /><h3>{t("noSavedProducts")}</h3><p>{t("saveProductsDesc")}</p><button type="button" onClick={() => setView("catalog")}>{t("browseCatalog")}</button></div>
              </div>
            )}
            {section === "reorders" && (
              <div className="reorderGrid">
                <div className="empty buyerActionEmpty"><RefreshCw /><h3>{t("noReorderLists")}</h3><p>{t("reorderListsDesc")}</p><button type="button" onClick={() => setView("catalog")}>{t("browseCatalog")}</button></div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
