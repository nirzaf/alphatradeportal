import { useState } from "react";
import type { PortalData, Product } from "@/types";
import { useCart } from "@/contexts/CartContext";
import {
  ArrowUpRight, ArrowDownRight, Check, CircleDollarSign, Clock3,
  ChevronRight, Heart, LayoutDashboard, PackageCheck, Plus,
  RefreshCw, Search, ShoppingBag, SlidersHorizontal, Truck, UserCheck, X,
} from "lucide-react";

const money = (n: number) => `Rs. ${n.toLocaleString("en-LK", { minimumFractionDigits: 2 })}`;

function MiniTrend({ positive = true }: { positive?: boolean }) {
  return (
    <span className={positive ? "trend up" : "trend down"}>
      {positive ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />} {positive ? "8.4%" : "2.1%"}
    </span>
  );
}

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
  portalData: PortalData;
  isFetching: boolean;
  products: Product[];
  setView: (v: "catalog" | "buyer" | "admin") => void;
  setTrackingOrder: (o: any) => void;
  showToast: (msg: string) => void;
};

export default function BuyerDashboard({ portalData, isFetching, products, setView, setTrackingOrder, showToast }: Props) {
  const { add } = useCart();
  const [section, setSection] = useState<"overview" | "orders" | "saved" | "reorders">("overview");

  const liveOrders = portalData.orders.length > 0
    ? portalData.orders.map(o => ({
        id: o.id, date: o.date, items: Number(o.items),
        amount: money(Number(o.amount)),
        status: o.status.charAt(0).toUpperCase() + o.status.slice(1),
      }))
    : [
        { id: "AT-10482", date: "29 Jul 2026", items: 12, amount: "Rs. 86,450.00", status: "Processing" },
        { id: "AT-10431", date: "24 Jul 2026", items: 8, amount: "Rs. 54,900.00", status: "Delivered" },
        { id: "AT-10388", date: "18 Jul 2026", items: 16, amount: "Rs. 112,300.00", status: "Delivered" },
        { id: "AT-10297", date: "08 Jul 2026", items: 5, amount: "Rs. 38,750.00", status: "Delivered" },
      ];

  return (
    <div className="dashboardShell">
      <aside className="dashNav">
        <div>
          <span className="navLabel">BUYER PORTAL</span>
          <button className={section === "overview" ? "active" : ""} onClick={() => setSection("overview")}><LayoutDashboard size={17} /> Overview</button>
          <button className={section === "orders" ? "active" : ""} onClick={() => setSection("orders")}><ShoppingBag size={17} /> My orders <em>{liveOrders.filter(o => o.status.toLowerCase() === "processing").length || 1}</em></button>
          <button className={section === "saved" ? "active" : ""} onClick={() => setSection("saved")}><Heart size={17} /> Saved products</button>
          <button className={section === "reorders" ? "active" : ""} onClick={() => setSection("reorders")}><RefreshCw size={17} /> Reorder lists</button>
        </div>
        <div className="accountHealth"><UserCheck size={21} /><span><b>Verified buyer</b><small>Trade account active</small></span></div>
      </aside>

      <div className="dashContent">
        {section === "overview" ? (
          <>
            <div className="dashWelcome">
              <div>
                <span className="dashEyebrow">BUYER DASHBOARD</span>
                <h1>Good morning, Fazrin</h1>
                <p>Here's what's happening with your trade account.</p>
              </div>
              <button onClick={() => setView("catalog")}><Plus size={17} /> Create new order</button>
            </div>
            {isFetching ? (
              <div className="skeletonGrid">{Array(4).fill(0).map((_, i) => <div key={i} className="skeletonCard" />)}</div>
            ) : (
              <div className="metricGrid buyerMetrics">
                <Metric icon={<CircleDollarSign />} label="Spend this month" value="Rs. 292,400" foot={<><MiniTrend /> vs. last month</>} />
                <Metric icon={<ShoppingBag />} label="Orders this month" value={String(liveOrders.length)} foot={`${liveOrders.length} total orders on record`} />
                <Metric icon={<Truck />} label="In transit" value={String(liveOrders.filter(o => o.status.toLowerCase() === "processing").length)} foot="Est. arrival within 48h" />
                <Metric icon={<Clock3 />} label="Payment terms" value="Net 14" foot="Rs. 180,000 credit available" />
              </div>
            )}
            <div className="dashTwoCol buyerCols">
              <section className="panel spendPanel">
                <PanelHead kicker="PURCHASING" title="Monthly spend" action="Last 6 months" />
                <div className="spendTotal"><div><small>Total spend</small><b>Rs. 1,482,650</b></div><MiniTrend /></div>
                <div className="barChart">
                  {[48, 61, 52, 78, 66, 91].map((h, i) => (
                    <div key={i}><span style={{ height: `${h}%` }} className={i === 5 ? "current" : ""} /><small>{["Feb", "Mar", "Apr", "May", "Jun", "Jul"][i]}</small></div>
                  ))}
                </div>
              </section>
              <section className="panel deliveryPanel">
                <PanelHead kicker="LIVE ORDER" title="Delivery progress" />
                <div className="deliveryOrder"><span>Order #{liveOrders[0]?.id ?? "AT-10482"}</span><b>{liveOrders[0]?.amount ?? "Rs. 86,450.00"}</b></div>
                <div className="deliverySteps">
                  {(() => {
                    const status = (liveOrders[0]?.status || "").toLowerCase();
                    const isPrep = status === "processing" || status === "shipped" || status === "delivered";
                    const isShipped = status === "shipped" || status === "delivered";
                    const isDelivered = status === "delivered";
                    return (
                      <>
                        <div className="done"><i><Check size={13} /></i><span><b>Order confirmed</b><small>{liveOrders[0]?.date ?? "29 Jul"}</small></span></div>
                        <div className={isPrep ? "done" : ""}><i>{isPrep ? <Check size={13} /> : <Truck size={13} />}</i><span><b>Preparing order</b><small>Warehouse is packing your items</small></span></div>
                        <div className={isShipped ? "done" : ""}><i>{isShipped ? <Check size={13} /> : <Truck size={13} />}</i><span><b>Out for delivery</b><small>Expected tomorrow</small></span></div>
                        <div className={isDelivered ? "done" : ""}><i>{isDelivered ? <Check size={13} /> : <PackageCheck size={13} />}</i><span><b>Delivered</b></span></div>
                      </>
                    );
                  })()}
                </div>
                <button className="outlineButton" onClick={() => setTrackingOrder(liveOrders[0] ?? { id: "AT-10482", items: 12, status: "Processing" })}>Track delivery</button>
              </section>
            </div>
            <section className="panel tablePanel">
              <PanelHead kicker="ORDER HISTORY" title="Recent orders" action="View all orders" />
              <div className="dashTable">
                <div className="tableRow tableHeader"><span>Order</span><span>Date</span><span>Items</span><span>Amount</span><span>Status</span><span /></div>
                {liveOrders.map(o => (
                  <div className="tableRow" key={o.id}>
                    <b>#{o.id}</b><span>{o.date}</span><span>{o.items} cases</span><b>{o.amount}</b>
                    <span><i className={`status ${o.status.toLowerCase()}`} />{o.status}</span>
                    <button><ChevronRight size={16} /></button>
                  </div>
                ))}
              </div>
            </section>
          </>
        ) : (
          <div className="adminPage">
            <div className="dashWelcome"><div><span className="dashEyebrow">{section.toUpperCase()}</span><h1>{section === "orders" ? "My orders" : section === "saved" ? "Saved products" : "Reorder lists"}</h1></div></div>
            {section === "orders" && (
              <section className="panel adminDataPanel">
                <div className="adminToolbar">
                  <div className="adminSearch"><Search size={16} /><input placeholder="Search orders..." /></div>
                </div>
                <div className="adminGridRow adminGridHead" style={{ "--columns": 5 } as React.CSSProperties}>
                  {["Order", "Date", "Items", "Total", "Status"].map(h => <span key={h}>{h}</span>)}
                </div>
                {liveOrders.map(o => (
                  <div className="adminGridRow" key={o.id}>
                    <span className="primaryCell">#{o.id}</span><span>{o.date}</span><span>{o.items} cases</span><b>{o.amount}</b>
                    <span className={`dataStatus ${o.status.toLowerCase()}`}>{o.status}</span>
                  </div>
                ))}
              </section>
            )}
            {section === "saved" && (
              <div className="savedGrid">
                {products.slice(0, 4).map(p => (
                  <div className="savedCard" key={p.id}>
                    <div style={{ backgroundImage: `url("${p.image}")` }} />
                    <span>{p.category}</span><h3>{p.name}</h3><p>{p.pack}</p>
                    <button onClick={() => { add(p.id); showToast(`${p.name} added to cart.`); }}><Plus size={14} /> Add to cart</button>
                  </div>
                ))}
              </div>
            )}
            {section === "reorders" && (
              <div className="reorderGrid">
                {[{ name: "Weekly essentials", count: 8 }, { name: "Shop restock", count: 16 }, { name: "Beverage inventory", count: 6 }].map((list, i) => (
                  <div className="reorderCard" key={i}>
                    <div className="reorderIcon"><RefreshCw size={20} /></div>
                    <h3>{list.name}</h3><p>{list.count} items</p>
                    <div><button>Add all to cart</button><button>View list</button></div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
