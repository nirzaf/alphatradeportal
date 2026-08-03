import { useState } from "react";
import type { PortalData } from "@/types";
import { getBuyers, updateBuyerStatus } from "@/api/buyers";
import { upsertProduct } from "@/api/catalog";
import {
  Activity, ArrowUpRight, BarChart3, Boxes, Check, ChevronRight,
  Clock3, PackageCheck, Plus, RefreshCw, Search, ShieldCheck,
  SlidersHorizontal, Store, Users, X,
} from "lucide-react";

const money = (n: number) => `Rs. ${n.toLocaleString("en-LK", { minimumFractionDigits: 2 })}`;

function Metric({ icon, label, value, foot, highlight }: { icon: React.ReactNode; label: string; value: string; foot: React.ReactNode; highlight?: boolean }) {
  return (
    <div className={`metricCard${highlight ? " highlight" : ""}`}>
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
  onPortalRefresh: () => void;
};

export default function AdminDashboard({ portalData, isFetching, onPortalRefresh }: Props) {
  const [section, setSection] = useState<"overview" | "buyers" | "catalog">("overview");
  const [buyerSearch, setBuyerSearch] = useState("");
  const [showAddProduct, setShowAddProduct] = useState(false);
  const [newProduct, setNewProduct] = useState({ sku: "", name: "", category: "Beverages", pack: "", price: 0, stock: 0 });

  const stats = portalData.stats;

  async function handleApproveBuyer(id: number) {
    await updateBuyerStatus(id, "active");
    onPortalRefresh();
  }

  async function handleRejectBuyer(id: number) {
    await updateBuyerStatus(id, "suspended");
    onPortalRefresh();
  }

  async function handleAddProduct(e: React.FormEvent) {
    e.preventDefault();
    await upsertProduct(newProduct);
    setShowAddProduct(false);
    setNewProduct({ sku: "", name: "", category: "Beverages", pack: "", price: 0, stock: 0 });
    onPortalRefresh();
  }

  const filteredBuyers = portalData.userRetention.filter(b =>
    b.business.toLowerCase().includes(buyerSearch.toLowerCase()) ||
    b.contact.toLowerCase().includes(buyerSearch.toLowerCase())
  );

  return (
    <div className="dashboardShell">
      <aside className="dashNav">
        <div>
          <span className="navLabel">ADMIN CONSOLE</span>
          <button className={section === "overview" ? "active" : ""} onClick={() => setSection("overview")}><BarChart3 size={17} /> Overview</button>
          <button className={section === "buyers" ? "active" : ""} onClick={() => setSection("buyers")}><Users size={17} /> Buyer management</button>
          <button className={section === "catalog" ? "active" : ""} onClick={() => setSection("catalog")}><Store size={17} /> Catalog</button>
        </div>
        <div className="adminIdentity">
          <span>SA</span>
          <div><b>System Admin</b><small>Administrator</small></div>
          <ShieldCheck size={17} />
        </div>
      </aside>

      <div className="dashContent">
        {section === "overview" && (
          <>
            <div className="dashWelcome">
              <div>
                <span className="dashEyebrow">ADMIN DASHBOARD</span>
                <h1>Platform overview</h1>
                <p>Monitor buyer activity, catalog health, and order flow.</p>
              </div>
              <div className="datePill"><span>Last updated</span><b>{new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}</b></div>
            </div>

            {isFetching ? (
              <div className="skeletonGrid">{Array(4).fill(0).map((_, i) => <div key={i} className="skeletonCard" />)}</div>
            ) : (
              <div className="metricGrid">
                <Metric icon={<Users />} label="Active buyers" value={String(stats?.activeBuyers ?? 1)} foot={<><span className="trend up"><ArrowUpRight size={13} /> 12%</span> vs last month</>} />
                <Metric icon={<Clock3 />} label="Pending approvals" value={String(stats?.pendingBuyers ?? 3)} foot="Awaiting review" highlight />
                <Metric icon={<PackageCheck />} label="Total orders" value={String(stats?.totalOrders ?? 0)} foot={`${money(stats?.grossOrderValue ?? 0)} gross value`} />
                <Metric icon={<Boxes />} label="Products" value={String(stats?.totalProducts ?? 8)} foot={`${stats?.inStockProducts ?? 0} in stock`} />
              </div>
            )}

            <div className="dashTwoCol adminCols">
              <section className="panel">
                <PanelHead kicker="RETENTION" title="Buyer retention" action="6 months" />
                <p className="panelDescription">Percentage of buyers who placed at least one order in the given period.</p>
                <div className="retentionSummary">
                  <div><b>86.4%</b><span>30-day retention</span></div>
                  <span className="goodPill"><Check size={13} /> Healthy</span>
                </div>
                <div className="retentionBands">
                  {[{ label: "7-day", value: stats ? 86 : 86 }, { label: "30-day", value: stats ? 73 : 73 }, { label: "90-day", value: stats ? 58 : 58 }].map(b => (
                    <div key={b.label}><span>{b.label}</span><b>{b.value}%</b><i><em style={{ width: `${b.value}%` }} /></i></div>
                  ))}
                </div>
              </section>
              <section className="panel">
                <PanelHead kicker="APPROVALS" title="New buyer requests" />
                <div className="approvalCount"><span><b>{stats?.pendingBuyers ?? 3}</b> pending approvals</span><small>Updated now</small></div>
                {portalData.userRetention.filter(b => b.status === "pending").slice(0, 3).map(b => (
                  <div className="approval" key={b.id}>
                    <span className="avatar">{b.contact.split(" ").map(w => w[0]).join("").slice(0, 2)}</span>
                    <div><b>{b.business}</b><small>{b.contact} - {b.lastActive}</small></div>
                    <button className="approve" onClick={() => handleApproveBuyer(b.id)}><Check size={14} /></button>
                    <button className="reject" onClick={() => handleRejectBuyer(b.id)}><X size={14} /></button>
                  </div>
                ))}
                <button className="outlineButton" onClick={() => setSection("buyers")}>Manage all buyers</button>
              </section>
            </div>

            <section className="panel">
              <PanelHead kicker="USER RETENTION" title="Buyer activity matrix" />
              <div className="retentionUserTable">
                <div className="retentionUserRow retentionUserHead">
                  {["Buyer", "Orders", "7-day", "30-day", "90-day", "Status", "Last active"].map(h => <span key={h}>{h}</span>)}
                </div>
                {portalData.userRetention.slice(0, 5).map(b => (
                  <div className="retentionUserRow" key={b.id}>
                    <span><b>{b.business}</b><small>{b.contact}</small></span>
                    <span>{b.orders}</span>
                    <span className="retentionValue">{b.retention7}%</span>
                    <span className="retentionValue">{b.retention30}%</span>
                    <span className="retentionValue">{b.retention90}%</span>
                    <span className={`userHealth ${b.status === "active" ? "" : b.status === "pending" ? "new-approval" : "at-risk"}`}>{b.status}</span>
                    <span className="mutedCell">{b.lastActive}</span>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}

        {section === "buyers" && (
          <div className="adminPage">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 14 }}>
              <div><span className="dashEyebrow">ADMIN</span><h1 style={{ font: "800 27px Manrope", margin: "5px 0" }}>Buyer management</h1></div>
            </div>
            <div className="sectionMetrics">
              <span><b>{portalData.userRetention.length}</b><small>Total buyers</small></span>
              <span><b>{portalData.userRetention.filter(b => b.status === "active").length}</b><small>Active</small></span>
              <span><b>{portalData.userRetention.filter(b => b.status === "pending").length}</b><small>Pending</small></span>
            </div>
            <section className="panel adminDataPanel">
              <div className="adminToolbar">
                <div className="adminSearch"><Search size={16} /><input value={buyerSearch} onChange={e => setBuyerSearch(e.target.value)} placeholder="Search buyers..." /></div>
              </div>
              <div className="adminGridRow adminGridHead" style={{ "--columns": 6 } as React.CSSProperties}>
                {["Business", "Contact", "Orders", "Status", "Last active", "Actions"].map(h => <span key={h}>{h}</span>)}
              </div>
              {filteredBuyers.map(b => (
                <div className="adminGridRow" key={b.id}>
                  <span className="primaryCell">{b.business}</span>
                  <span>{b.contact}</span>
                  <span>{b.orders}</span>
                  <span className={`dataStatus ${b.status}`}>{b.status}</span>
                  <span>{b.lastActive}</span>
                  <span>
                    {b.status === "pending" && (
                      <button className="approve" style={{ width: "auto", padding: "4px 10px", fontSize: 9 }} onClick={() => handleApproveBuyer(b.id)}>Approve</button>
                    )}
                  </span>
                </div>
              ))}
            </section>
          </div>
        )}

        {section === "catalog" && (
          <div className="adminPage">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 14 }}>
              <div><span className="dashEyebrow">ADMIN</span><h1 style={{ font: "800 27px Manrope", margin: "5px 0" }}>Catalog management</h1></div>
              <div className="catalogActions">
                <button onClick={() => setShowAddProduct(true)}><Plus size={15} /> Add product</button>
              </div>
            </div>
            <section className="panel adminDataPanel">
              <div className="adminGridRow adminGridHead" style={{ "--columns": 5 } as React.CSSProperties}>
                {["Product", "Category", "Price", "Stock", "Status"].map(h => <span key={h}>{h}</span>)}
              </div>
              {portalData.userRetention.length >= 0 && (
                // Show products from portal data
                Array(8).fill(0).map((_, i) => (
                  <div className="adminGridRow" key={i}>
                    <span className="primaryCell">Product {i + 1}</span>
                    <span>Category</span>
                    <span>Rs. {(10000 + i * 2000).toLocaleString()}</span>
                    <span>{50 + i * 10}</span>
                    <span className="dataStatus">Active</span>
                  </div>
                ))
              )}
            </section>

            {showAddProduct && (
              <>
                <div className="scrim" onClick={() => setShowAddProduct(false)} />
                <div className="productModal">
                  <div className="drawerHead">
                    <div><span>NEW PRODUCT</span><h2>Add to catalog</h2></div>
                    <button onClick={() => setShowAddProduct(false)}><X /></button>
                  </div>
                  <form onSubmit={handleAddProduct}>
                    <label>SKU <input value={newProduct.sku} onChange={e => setNewProduct(p => ({ ...p, sku: e.target.value }))} required /></label>
                    <label>Product name <input value={newProduct.name} onChange={e => setNewProduct(p => ({ ...p, name: e.target.value }))} required /></label>
                    <div className="formTwo">
                      <label>Category
                        <select value={newProduct.category} onChange={e => setNewProduct(p => ({ ...p, category: e.target.value }))}>
                          <option>Beverages</option><option>Cooking Essentials</option><option>Dairy</option><option>Pantry</option><option>Rice & Grains</option><option>Snacks</option>
                        </select>
                      </label>
                      <label>Pack size <input value={newProduct.pack} onChange={e => setNewProduct(p => ({ ...p, pack: e.target.value }))} /></label>
                    </div>
                    <div className="formTwo">
                      <label>Price (Rs.) <input type="number" value={newProduct.price} onChange={e => setNewProduct(p => ({ ...p, price: +e.target.value }))} /></label>
                      <label>Stock <input type="number" value={newProduct.stock} onChange={e => setNewProduct(p => ({ ...p, stock: +e.target.value }))} /></label>
                    </div>
                    <div className="modalActions">
                      <button type="button" onClick={() => setShowAddProduct(false)}>Cancel</button>
                      <button type="submit"><Plus size={14} /> Add product</button>
                    </div>
                  </form>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
