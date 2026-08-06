import { useEffect, useState } from "react";
import type { AdminOrderRow, BuyerRow, PortalData, Product } from "@alphatrade/shared";
import { getBuyers, updateBuyerStatus } from "@/api/buyers";
import { upsertProduct, uploadProductImage } from "@/api/catalog";
import { listAdminOrders } from "@/api/adminOrders";
import AdminOrderDetailModal from "./AdminOrderDetailModal";
import { localizeCategory, localizeStatus, useLanguage } from "@alphatrade/shared";
import {
  Activity, ArrowUpRight, BarChart3, Boxes, Check, ChevronRight,
  ClipboardList, Clock3, ImageIcon, PackageCheck, Plus, RefreshCw, Search, ShieldCheck,
  SlidersHorizontal, Store, Upload, Users, X,
} from "lucide-react";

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
  products: Product[];
};

const isPendingApproval = (status: string) => status === "pending" || status === "pending_approval";

export default function AdminDashboard({ portalData, isFetching, onPortalRefresh, products }: Props) {
  const { t, language, formatCurrency, formatNumber, formatDate } = useLanguage();
  const [section, setSection] = useState<"overview" | "orders" | "buyers" | "catalog">("overview");
  const [buyerSearch, setBuyerSearch] = useState("");
  const [showAddProduct, setShowAddProduct] = useState(false);
  const [newProduct, setNewProduct] = useState({ sku: "", name: "", category: "Beverages", pack: "", price: 0, stock: 0, image_url: "" });
  const [imageUploading, setImageUploading] = useState(false);
  const [buyers, setBuyers] = useState<BuyerRow[]>([]);
  const [buyersLoading, setBuyersLoading] = useState(false);
  const [actionError, setActionError] = useState("");

  const [orders, setOrders] = useState<AdminOrderRow[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [orderStatusFilter, setOrderStatusFilter] = useState("");
  const [orderSearch, setOrderSearch] = useState("");
  const [orderTotalCount, setOrderTotalCount] = useState(0);
  const [orderNextPage, setOrderNextPage] = useState<number | null>(null);
  const [orderPage, setOrderPage] = useState(1);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);

  const stats = portalData.stats;

  async function loadBuyers() {
    setBuyersLoading(true);
    setActionError("");
    try {
      const response = await getBuyers();
      setBuyers(response.buyers.map(b => ({ ...b, spend: Number(b.spend), orders: Number(b.orders), lastActive: b.lastActive || "" })));
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t("unableLoadBuyers"));
    } finally {
      setBuyersLoading(false);
    }
  }

  useEffect(() => {
    if (section === "buyers") void loadBuyers();
  }, [section]);

  async function loadOrders(page = 1) {
    setOrdersLoading(true);
    setActionError("");
    try {
      const response = await listAdminOrders({
        page,
        limit: 25,
        status: orderStatusFilter || undefined,
        search: orderSearch.trim() || undefined,
      });
      setOrders(response.items);
      setOrderTotalCount(response.totalCount);
      setOrderNextPage(response.nextPage);
      setOrderPage(response.page);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t("unableLoad"));
    } finally {
      setOrdersLoading(false);
    }
  }

  useEffect(() => {
    if (section !== "orders") return;
    const timer = setTimeout(() => void loadOrders(1), orderSearch ? 350 : 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, orderStatusFilter, orderSearch]);

  async function handleBuyerStatus(id: number, status: "active" | "suspended" | "rejected") {
    try {
      setActionError("");
      let reason: string | undefined;
      if (status === "suspended" || status === "rejected") {
        // Backend mandates a reason for rejections and suspensions (spec §6.2).
        const entered = window.prompt(t("rejectReason"));
        if (!entered || !entered.trim()) return;
        reason = entered.trim();
      }
      await updateBuyerStatus(id, status, reason);
      await loadBuyers();
      onPortalRefresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t("unableUpdateBuyer"));
    }
  }

  async function handleAddProduct(e: React.FormEvent) {
    e.preventDefault();
    try {
      setActionError("");
      await upsertProduct(newProduct);
      setShowAddProduct(false);
      setNewProduct({ sku: "", name: "", category: "Beverages", pack: "", price: 0, stock: 0, image_url: "" });
      onPortalRefresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t("unableSaveProduct"));
    }
  }

  async function handleImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setActionError(t("imageTooLarge"));
      return;
    }
    if (!file.type.match(/^image\/(jpeg|png|webp)$/)) {
      setActionError(t("invalidImageType"));
      return;
    }
    try {
      setActionError("");
      setImageUploading(true);
      const { url } = await uploadProductImage(file);
      setNewProduct(p => ({ ...p, image_url: url }));
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t("unableSaveProduct"));
    } finally {
      setImageUploading(false);
    }
  }

  const filteredBuyers = buyers.filter(b =>
    b.business.toLowerCase().includes(buyerSearch.toLowerCase()) ||
    b.contact.toLowerCase().includes(buyerSearch.toLowerCase())
  );

  return (
    <div className="dashboardShell">
      <aside className="dashNav">
        <div>
          <span className="navLabel">{t("adminConsole")}</span>
          <button className={section === "overview" ? "active" : ""} onClick={() => setSection("overview")}><BarChart3 size={17} /> {t("overview")}</button>
          <button className={section === "orders" ? "active" : ""} onClick={() => setSection("orders")}><ClipboardList size={17} /> {t("orderManagement")}</button>
          <button className={section === "buyers" ? "active" : ""} onClick={() => setSection("buyers")}><Users size={17} /> {t("buyerManagement")}</button>
          <button className={section === "catalog" ? "active" : ""} onClick={() => setSection("catalog")}><Store size={17} /> {t("catalog")}</button>
        </div>
        <div className="adminIdentity">
          <span>SA</span>
          <div><b>{t("systemAdmin")}</b><small>{t("administrator")}</small></div>
          <ShieldCheck size={17} />
        </div>
      </aside>

      <div className="dashContent">
        {section === "overview" && (
          <>
            <div className="dashWelcome">
              <div>
                <span className="dashEyebrow">{t("adminDashboard")}</span>
                <h1>{t("platformOverview")}</h1>
                <p>{t("platformOverviewDesc")}</p>
              </div>
              <div className="datePill"><span>{t("lastUpdated")}</span><b>{formatDate(new Date())}</b></div>
            </div>

            {isFetching ? (
              <div className="skeletonGrid">{Array(4).fill(0).map((_, i) => <div key={i} className="skeletonCard" />)}</div>
            ) : (
              <div className="metricGrid">
                <Metric icon={<Users />} label={t("activeBuyers")} value={formatNumber(stats?.activeBuyers ?? 0)} foot={t("currentActiveAccounts")} />
                <Metric icon={<Clock3 />} label={t("pendingApprovals")} value={formatNumber(stats?.pendingBuyers ?? 0)} foot={t("awaitingReview")} highlight />
                <Metric icon={<PackageCheck />} label={t("totalOrders")} value={formatNumber(stats?.totalOrders ?? 0)} foot={t("grossValue", { amount: formatCurrency(stats?.grossOrderValue ?? 0) })} />
                <Metric icon={<Boxes />} label={t("products")} value={formatNumber(stats?.totalProducts ?? 0)} foot={t("inStockCount", { count: formatNumber(stats?.inStockProducts ?? 0) })} />
              </div>
            )}

            <div className="dashTwoCol adminCols">
              <section className="panel">
                <PanelHead kicker={t("retention")} title={t("buyerRetention")} action="6 months" />
                <p className="panelDescription">{t("retentionDescription")}</p>
                <div className="retentionSummary">
                  <div><b>{(() => { const latest = portalData.retention.filter(r => r.periodDays === 30).at(-1); return latest ? `${Number(latest.rate).toFixed(1)}%` : "—"; })()}</b><span>30-day retention</span></div>
                  <span className="goodPill"><Check size={13} /> {t("healthy")}</span>
                </div>
                <div className="retentionBands">
                  {[7, 30, 90].map(periodDays => {
                    const latest = portalData.retention.filter(r => r.periodDays === periodDays).at(-1);
                    const value = latest ? Number(latest.rate) : 0;
                    return (
                    <div key={periodDays}><span>{periodDays}-day</span><b>{value.toFixed(1)}%</b><i><em style={{ width: `${value}%` }} /></i></div>
                  ); })}
                </div>
              </section>
              <section className="panel">
                <PanelHead kicker={t("approvals")} title={t("newApprovalRequests")} />
                <div className="approvalCount"><span><b>{formatNumber(stats?.pendingBuyers ?? 0)}</b> {t("pendingApprovals").toLowerCase()}</span><small>{t("updatedNow")}</small></div>
                {portalData.userRetention.filter(b => isPendingApproval(b.status)).slice(0, 3).map(b => (
                  <div className="approval" key={b.id}>
                    <span className="avatar">{b.contact.split(" ").map(w => w[0]).join("").slice(0, 2)}</span>
                    <div><b>{b.business}</b><small>{b.contact} - {b.lastActive}</small></div>
                    <button className="approve" onClick={() => handleBuyerStatus(b.id, "active")}><Check size={14} /></button>
                    <button className="reject" onClick={() => handleBuyerStatus(b.id, "rejected")}><X size={14} /></button>
                  </div>
                ))}
                <button className="outlineButton" onClick={() => setSection("buyers")}>{t("buyerManagement")}</button>
              </section>
            </div>

            <section className="panel">
              <PanelHead kicker={t("userRetention")} title={t("buyerActivityMatrix")} />
              <div className="retentionUserTable">
                <div className="retentionUserRow retentionUserHead">
                {[t("buyer"), t("order"), "7-day", "30-day", "90-day", t("status"), t("lastActive")].map(h => <span key={h}>{h}</span>)}
                </div>
                {portalData.userRetention.slice(0, 5).map(b => (
                  <div className="retentionUserRow" key={b.id}>
                    <span><b>{b.business}</b><small>{b.contact}</small></span>
                    <span>{formatNumber(b.orders)}</span>
                    <span className="retentionValue">{b.retention7}%</span>
                    <span className="retentionValue">{b.retention30}%</span>
                    <span className="retentionValue">{b.retention90}%</span>
                    <span className={`userHealth ${b.status === "active" ? "" : isPendingApproval(b.status) ? "new-approval" : "at-risk"}`}>{localizeStatus(b.status, language)}</span>
                    <span className="mutedCell">{b.lastActive}</span>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}

        {section === "orders" && (
          <div className="listPage">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 14 }}>
              <div><span className="dashEyebrow">{t("adminConsole")}</span><h1 style={{ font: "800 27px Manrope", margin: "5px 0" }}>{t("orderManagement")}</h1></div>
            </div>
            <div className="sectionMetrics">
              <span><b>{formatNumber(orderTotalCount)}</b><small>{t("totalOrders")}</small></span>
              <span><b>{formatNumber(orders.filter(o => o.status === "submitted").length)}</b><small>{t("pending")}</small></span>
            </div>
            <section className="panel listPanel">
              {actionError && <div className="apiError" role="alert">{actionError}</div>}
              <div className="listToolbar">
                <div className="listSearch"><Search size={16} /><input name="order-search" value={orderSearch} onChange={e => setOrderSearch(e.target.value)} placeholder={t("searchOrders")} aria-label={t("searchOrders")} /></div>
                <select name="order-status-filter" value={orderStatusFilter} onChange={e => setOrderStatusFilter(e.target.value)} aria-label={t("status")}>
                  <option value="">{t("allStatuses")}</option>
                  {["submitted", "approved", "processing", "dispatched", "delivered", "rejected", "cancelled"].map(s => (
                    <option key={s} value={s}>{localizeStatus(s, language)}</option>
                  ))}
                </select>
              </div>
              <div className="listGridRow listGridHead" style={{ "--columns": 6 } as React.CSSProperties}>
                {[t("order"), t("business"), t("date"), t("items"), t("amount"), t("status")].map(h => <span key={h}>{h}</span>)}
              </div>
              {ordersLoading ? <div className="empty" role="status">{t("loadingOrders")}</div> : orders.map(o => (
                <div className="listGridRow" key={o.id} style={{ cursor: "pointer" }} onClick={() => setSelectedOrderId(o.id)}>
                  <span className="primaryCell">{o.order_number}</span>
                  <span>{o.business ?? "—"}</span>
                  <span>{formatDate(o.created_at)}</span>
                  <span>{formatNumber(o.items)}</span>
                  <span>{formatCurrency(Number(o.total))}</span>
                  <span className={`dataStatus ${o.status}`}>{localizeStatus(o.status, language)}</span>
                </div>
              ))}
              {!ordersLoading && !orders.length && <div className="empty">{t("noOrders")}</div>}
              {orderNextPage !== null && (
                <div className="modalActions">
                  <button type="button" disabled={ordersLoading} onClick={() => void loadOrders(orderNextPage)}>{t("loadMoreOrders")}</button>
                </div>
              )}
            </section>
          </div>
        )}

        {section === "buyers" && (
          <div className="listPage">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 14 }}>
              <div><span className="dashEyebrow">{t("adminConsole")}</span><h1 style={{ font: "800 27px Manrope", margin: "5px 0" }}>{t("buyerManagement")}</h1></div>
            </div>
            <div className="sectionMetrics">
              <span><b>{formatNumber(portalData.userRetention.length)}</b><small>{t("totalBuyers")}</small></span>
              <span><b>{formatNumber(portalData.userRetention.filter(b => b.status === "active").length)}</b><small>{t("active")}</small></span>
              <span><b>{formatNumber(portalData.userRetention.filter(b => isPendingApproval(b.status)).length)}</b><small>{t("pending")}</small></span>
            </div>
            <section className="panel listPanel">
              {actionError && <div className="apiError" role="alert">{actionError}</div>}
              <div className="listToolbar">
                <div className="listSearch"><Search size={16} /><input name="buyer-search" value={buyerSearch} onChange={e => setBuyerSearch(e.target.value)} placeholder={t("searchBuyers")} aria-label={t("searchBuyers")} /></div>
              </div>
              <div className="listGridRow listGridHead" style={{ "--columns": 6 } as React.CSSProperties}>
                {[t("business"), t("contact"), t("orders"), t("status"), t("lastActive"), t("actions")].map(h => <span key={h}>{h}</span>)}
              </div>
              {buyersLoading ? <div className="empty" role="status">{t("loadingBuyers")}</div> : filteredBuyers.map(b => (
                <div className="listGridRow" key={b.id}>
                  <span className="primaryCell">{b.business}</span>
                  <span>{b.contact}</span>
                  <span>{formatNumber(b.orders)}</span>
                  <span className={`dataStatus ${b.status}`}>{localizeStatus(b.status, language)}</span>
                  <span>{b.lastActive}</span>
                  <span>
                    {isPendingApproval(b.status) && (
                      <>
                        <button className="approve" style={{ width: "auto", padding: "4px 10px", fontSize: 9 }} onClick={() => handleBuyerStatus(b.id, "active")}>{t("approve")}</button>
                        <button className="reject" style={{ width: "auto", padding: "4px 10px", fontSize: 9, marginLeft: 6 }} onClick={() => handleBuyerStatus(b.id, "rejected")}>{t("reject")}</button>
                      </>
                    )}
                  </span>
                </div>
              ))}
            </section>
          </div>
        )}

        {section === "catalog" && (
          <div className="listPage">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginBottom: 14 }}>
              <div><span className="dashEyebrow">{t("adminConsole")}</span><h1 style={{ font: "800 27px Manrope", margin: "5px 0" }}>{t("catalogManagement")}</h1></div>
              <div className="catalogActions">
                <button onClick={() => setShowAddProduct(true)}><Plus size={15} /> {t("saveProduct")}</button>
              </div>
            </div>
            <section className="panel listPanel">
              <div className="listGridRow listGridHead" style={{ "--columns": 5 } as React.CSSProperties}>
                {[t("productName"), t("category"), t("price"), t("stock"), t("status")].map(h => <span key={h}>{h}</span>)}
              </div>
              {products.length ? products.map(product => (
                  <div className="listGridRow" key={product.id}>
                    <span className="primaryCell">{product.name}</span>
                    <span>{localizeCategory(product.category, language)}</span>
                    <span>{formatCurrency(product.price)}</span>
                    <span>{formatNumber(product.stock)}</span>
                    <span className={`dataStatus ${product.stock > 0 ? "active" : "low-stock"}`}>{product.stock > 0 ? t("active") : t("outOfStock")}</span>
                  </div>
                )) : <div className="empty">{t("noCatalogProducts")}</div>}
            </section>

            {showAddProduct && (
              <>
                <div className="scrim" onClick={() => setShowAddProduct(false)} />
                <div className="productModal">
                  <div className="drawerHead">
                    <div><span>{t("newProduct")}</span><h2>{t("addToCatalog")}</h2></div>
                    <button onClick={() => setShowAddProduct(false)} aria-label={t("close")}><X /></button>
                  </div>
                  <form onSubmit={handleAddProduct}>
                    <label>{t("sku")} <input name="sku" value={newProduct.sku} onChange={e => setNewProduct(p => ({ ...p, sku: e.target.value }))} required /></label>
                    <label>{t("productName")} <input name="product-name" value={newProduct.name} onChange={e => setNewProduct(p => ({ ...p, name: e.target.value }))} required /></label>
                    <div className="formTwo">
                      <label>{t("category")}
                        <select name="category" value={newProduct.category} onChange={e => setNewProduct(p => ({ ...p, category: e.target.value }))}>
                          <option>Beverages</option><option>Cooking Essentials</option><option>Dairy</option><option>Pantry</option><option>Rice & Grains</option><option>Snacks</option>
                        </select>
                      </label>
                      <label>{t("packSize")} <input name="pack" value={newProduct.pack} onChange={e => setNewProduct(p => ({ ...p, pack: e.target.value }))} /></label>
                    </div>
                    <div className="formTwo">
                      <label>{t("price")} <input name="price" type="number" min="0" value={newProduct.price} onChange={e => setNewProduct(p => ({ ...p, price: +e.target.value }))} /></label>
                      <label>{t("stock")} <input name="stock" type="number" min="0" value={newProduct.stock} onChange={e => setNewProduct(p => ({ ...p, stock: +e.target.value }))} /></label>
                    </div>
                    <label style={{ display: "block", marginTop: 12 }}>
                      {t("productImage")}
                      <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 6 }}>
                        <label style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 14px", background: "#f0f2f5", borderRadius: 6, cursor: "pointer", fontSize: 13 }}>
                          <Upload size={14} />
                          {imageUploading ? t("uploading") : t("uploadImage")}
                          <input type="file" accept="image/jpeg,image/png,image/webp" onChange={handleImageUpload} disabled={imageUploading} style={{ display: "none" }} />
                        </label>
                        {newProduct.image_url && (
                          <div style={{ position: "relative" }}>
                            <img src={newProduct.image_url} alt="Preview" style={{ width: 48, height: 48, objectFit: "cover", borderRadius: 6, border: "1px solid #e0e3e8" }} />
                            <button type="button" onClick={() => setNewProduct(p => ({ ...p, image_url: "" }))} style={{ position: "absolute", top: -6, right: -6, width: 18, height: 18, borderRadius: "50%", background: "#ff4444", color: "#fff", border: "none", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", padding: 0, fontSize: 10 }} aria-label={t("remove")}><X size={10} /></button>
                          </div>
                        )}
                      </div>
                    </label>
                    <div className="modalActions">
                      <button type="button" onClick={() => setShowAddProduct(false)}>{t("cancel")}</button>
                      <button type="submit"><Plus size={14} /> {t("saveProduct")}</button>
                    </div>
                  </form>
                </div>
              </>
            )}
          </div>
        )}

        {selectedOrderId !== null && (
          <AdminOrderDetailModal
            orderId={selectedOrderId}
            onClose={() => setSelectedOrderId(null)}
            onMutated={() => { void loadOrders(orderPage); onPortalRefresh(); }}
          />
        )}
      </div>
    </div>
  );
}
