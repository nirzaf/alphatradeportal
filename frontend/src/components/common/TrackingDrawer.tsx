import { ChevronRight, Truck, X } from "lucide-react";

type Props = {
  order: any;
  onClose: () => void;
  showToast: (msg: string) => void;
};

export default function TrackingDrawer({ order, onClose, showToast }: Props) {
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="cartDrawer">
        <div className="drawerHead">
          <div><span>LIVE LOGISTICS</span><h2>Tracking #{order.id || "AT-10482"}</h2></div>
          <button autoFocus onClick={onClose}><X /></button>
        </div>
        <div className="drawerItems">
          <div style={{ background: "#eaf3ff", border: "1px solid #cce0ff", padding: 14, borderRadius: 10, marginBottom: 18 }}>
            <span style={{ fontSize: 10, fontWeight: 700, color: "#1557d6", letterSpacing: "0.1em" }}>CURRENT STATUS</span>
            <h3 style={{ margin: "4px 0 2px", fontSize: 17, color: "#0d3b91" }}>{order.status || "Out for Delivery"}</h3>
            <p style={{ fontSize: 12, color: "#3f5680", margin: 0 }}>Driver expected at your store by 2:30 PM today.</p>
          </div>
          <div style={{ border: "1px solid #e4e8ef", borderRadius: 10, padding: 14, marginBottom: 18 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
              <Truck size={24} style={{ color: "#1557d6" }} />
              <div>
                <b>Alpha Logistics Truck #NC-4829</b>
                <small style={{ display: "block", color: "#7a8698" }}>Driver: K. Bandara (+94 71 892 3456)</small>
              </div>
            </div>
            <div style={{ height: 8, background: "#e9edf4", borderRadius: 4, overflow: "hidden" }}>
              <div style={{ width: "75%", height: "100%", background: "#1557d6", borderRadius: 4 }} />
            </div>
            <small style={{ display: "block", color: "#7a8698", marginTop: 6, fontSize: 10 }}>75% of route completed (En route via Kandy Road)</small>
          </div>
          <h4 style={{ fontSize: 13, margin: "0 0 10px" }}>Order Package Breakdown</h4>
          <p style={{ fontSize: 12, color: "#687589" }}>Total wholesale order ({order.items || "12"} cases) - Inspected by Central Warehouse Officer.</p>
        </div>
        <div className="drawerFoot">
          <button onClick={() => { showToast("Calling driver K. Bandara (+94 71 892 3456)..."); onClose(); }}>
            Call Delivery Driver <ChevronRight size={18} />
          </button>
        </div>
      </aside>
    </>
  );
}
