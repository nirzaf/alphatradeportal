import { useEffect, useMemo, useRef, useState } from "react";
import { AsyncButton, Dialog, ResponsiveTable } from "@alphatrade/shared";
import type { AdminOrderRow, BuyerRow, PortalData, Product, ProductImageAsset } from "@alphatrade/shared";
import { getBuyers, updateBuyerStatus } from "@/api/buyers";
import { createCategory, getImageEnhancements, getProductDetail, listCategories, patchProduct, queueImageEnhancements, reviewImageEnhancements, updateCategory, uploadProductImages, upsertProduct } from "@/api/catalog";
import type { ProductCategory } from "@/api/catalog";
import { listAdminOrders } from "@/api/adminOrders";
import AdminOrderDetailModal from "./AdminOrderDetailModal";
import { localizeCategory, localizeStatus, useLanguage } from "@alphatrade/shared";
import {
  BarChart3, Boxes, Check, ChevronRight,
  ClipboardList, Clock3, PackageCheck, Pencil, Plus, Search, ShieldCheck,
  Package, RefreshCw, Store, Upload, Users, X,
} from "lucide-react";

function Metric({ icon, label, value, foot, highlight }: { icon: React.ReactNode; label: string; value: string; foot: React.ReactNode; highlight?: boolean }) {
  return (
    <div className={`metricCard${highlight ? " highlight" : ""}`}>
      <div className="metricTop"><span aria-hidden="true">{icon}</span><small>{label.toUpperCase()}</small></div>
      <p>{label}</p><h3>{value}</h3>
      <div className="metricFoot">{foot}</div>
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
  portalData: PortalData;
  isFetching: boolean;
  onPortalRefresh: () => void | Promise<void>;
  products: Product[];
  navOpen: boolean;
  onCloseNav: () => void;
};

type AdminSection = "overview" | "orders" | "buyers" | "catalog";

const isPendingApproval = (status: string) => status === "pending" || status === "pending_approval";

function readAdminQuery() {
  const params = new URLSearchParams(window.location.search);
  const requestedSection = params.get("section");
  const validSections: AdminSection[] = ["overview", "orders", "buyers", "catalog"];
  return {
    section: validSections.includes(requestedSection as AdminSection) ? requestedSection as AdminSection : "overview",
    buyerSearch: params.get("buyerSearch") ?? "",
    buyerStatus: params.get("buyerStatus") ?? "",
    orderSearch: params.get("orderSearch") ?? "",
    orderStatus: params.get("orderStatus") ?? "",
    orderPage: Number(params.get("orderPage") ?? "1") || 1,
    catalogSearch: params.get("catalogSearch") ?? "",
    catalogCategory: params.get("catalogCategory") ?? "",
    catalogStock: params.get("catalogStock") === "in",
  };
}

export default function AdminDashboard({ portalData, isFetching, onPortalRefresh, products, navOpen, onCloseNav }: Props) {
  const { t, language, formatCurrency, formatNumber, formatDate } = useLanguage();
  const queryState = useMemo(readAdminQuery, []);
  const [section, setSectionState] = useState<AdminSection>(queryState.section);
  const [buyerSearch, setBuyerSearchState] = useState(queryState.buyerSearch);
  const [buyerStatus, setBuyerStatusState] = useState(queryState.buyerStatus);
  const [catalogSearch, setCatalogSearchState] = useState(queryState.catalogSearch);
  const [catalogCategory, setCatalogCategoryState] = useState(queryState.catalogCategory);
  const [catalogStock, setCatalogStockState] = useState(queryState.catalogStock);
  const [showAddProduct, setShowAddProduct] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [productDetailLoading, setProductDetailLoading] = useState(false);
  const [productSaving, setProductSaving] = useState(false);
  const [newProduct, setNewProduct] = useState({ sku: "", name: "", category: "", pack: "", price: 0, stock: 0, image_urls: [] as string[] });
  const [newProductId, setNewProductId] = useState<number | null>(null);
  const [imageUploading, setImageUploading] = useState(false);
  const [pendingPreviews, setPendingPreviews] = useState<string[]>([]);
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(false);
  const categoriesRequestId = useRef(0);
  const [showCategories, setShowCategories] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [buyers, setBuyers] = useState<BuyerRow[]>([]);
  const [buyersLoading, setBuyersLoading] = useState(false);
  const buyersRequestId = useRef(0);
  const [buyerActionId, setBuyerActionId] = useState<number | null>(null);
  const [actionError, setActionError] = useState("");
  const [categorySaving, setCategorySaving] = useState(false);
  const [categoryActionId, setCategoryActionId] = useState<number | null>(null);
  const [imageEnhancements, setImageEnhancements] = useState<ProductImageAsset[]>([]);
  const [enhancementLoading, setEnhancementLoading] = useState(false);
  const [enhancementAction, setEnhancementAction] = useState(false);
  const [enhancementReviewAction, setEnhancementReviewAction] = useState(false);
  const [selectedEnhancementIds, setSelectedEnhancementIds] = useState<number[]>([]);

  const [orders, setOrders] = useState<AdminOrderRow[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const ordersRequestId = useRef(0);
  const [orderStatusFilter, setOrderStatusFilterState] = useState(queryState.orderStatus);
  const [orderSearch, setOrderSearchState] = useState(queryState.orderSearch);
  const [orderTotalCount, setOrderTotalCount] = useState(0);
  const [orderNextPage, setOrderNextPage] = useState<number | null>(null);
  const [orderPage, setOrderPage] = useState(queryState.orderPage);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [statusRequest, setStatusRequest] = useState<{ id: number; status: "suspended" | "rejected"; business: string } | null>(null);
  const [statusReason, setStatusReason] = useState("");

  const stats = portalData.stats;

  function updateQuery(updates: Record<string, string | number | boolean | undefined>) {
    const params = new URLSearchParams(window.location.search);
    Object.entries(updates).forEach(([key, value]) => {
      const empty = value === undefined || value === "" || value === false || (key === "section" && value === "overview") || (key === "orderPage" && value === 1);
      if (empty) params.delete(key);
      else params.set(key, String(value));
    });
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  }

  function setSection(next: AdminSection) {
    setSectionState(next);
    updateQuery({ section: next, orderPage: next === "orders" ? 1 : undefined });
  }

  function setBuyerSearch(value: string) { setBuyerSearchState(value); updateQuery({ buyerSearch: value }); }
  function setBuyerStatus(value: string) { setBuyerStatusState(value); updateQuery({ buyerStatus: value }); }
  function setOrderSearch(value: string) { setOrderSearchState(value); updateQuery({ orderSearch: value, orderPage: 1 }); }
  function setOrderStatusFilter(value: string) { setOrderStatusFilterState(value); updateQuery({ orderStatus: value, orderPage: 1 }); }
  function setCatalogSearch(value: string) { setCatalogSearchState(value); updateQuery({ catalogSearch: value }); }
  function setCatalogCategory(value: string) { setCatalogCategoryState(value); updateQuery({ catalogCategory: value }); }
  function setCatalogStock(value: boolean) { setCatalogStockState(value); updateQuery({ catalogStock: value }); }

  useEffect(() => {
    const handlePopState = () => {
      const next = readAdminQuery();
      setSectionState(next.section);
      setBuyerSearchState(next.buyerSearch);
      setBuyerStatusState(next.buyerStatus);
      setOrderSearchState(next.orderSearch);
      setOrderStatusFilterState(next.orderStatus);
      setOrderPage(next.orderPage);
      setCatalogSearchState(next.catalogSearch);
      setCatalogCategoryState(next.catalogCategory);
      setCatalogStockState(next.catalogStock);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  async function loadBuyers() {
    const requestId = ++buyersRequestId.current;
    setBuyersLoading(true);
    setActionError("");
    try {
      const response = await getBuyers();
      if (requestId !== buyersRequestId.current) return;
      setBuyers(response.buyers.map(b => ({ ...b, spend: Number(b.spend), orders: Number(b.orders), lastActive: b.lastActive || "" })));
    } catch (error) {
      if (requestId === buyersRequestId.current) setActionError(error instanceof Error ? error.message : t("unableLoadBuyers"));
    } finally {
      if (requestId === buyersRequestId.current) setBuyersLoading(false);
    }
  }

  useEffect(() => {
    if (section !== "buyers") return;
    void loadBuyers();
    return () => { buyersRequestId.current += 1; };
  }, [section]);

  async function loadCategories() {
    const requestId = ++categoriesRequestId.current;
    setCategoriesLoading(true);
    try {
      const rows = await listCategories();
      if (requestId !== categoriesRequestId.current) return;
      setCategories(rows);
      const firstActive = rows.find(category => category.active)?.name ?? "";
      setNewProduct(product => ({ ...product, category: product.category || firstActive }));
    } catch (error) {
      if (requestId === categoriesRequestId.current) setActionError(error instanceof Error ? error.message : t("unableLoad"));
    } finally {
      if (requestId === categoriesRequestId.current) setCategoriesLoading(false);
    }
  }

  useEffect(() => {
    if (section !== "catalog") return;
    void loadCategories();
    return () => { categoriesRequestId.current += 1; };
  }, [section]);

  useEffect(() => {
    return () => { pendingPreviews.forEach(url => URL.revokeObjectURL(url)); };
  }, [pendingPreviews]);

  async function loadOrders(page = 1) {
    const requestId = ++ordersRequestId.current;
    setOrdersLoading(true);
    setActionError("");
    try {
      const response = await listAdminOrders({
        page,
        limit: 10,
        status: orderStatusFilter || undefined,
        search: orderSearch.trim() || undefined,
      });
      if (requestId !== ordersRequestId.current) return;
      setOrders(response.items);
      setOrderTotalCount(response.totalCount);
      setOrderNextPage(response.nextPage);
      setOrderPage(response.page);
    } catch (error) {
      if (requestId === ordersRequestId.current) setActionError(error instanceof Error ? error.message : t("unableLoad"));
    } finally {
      if (requestId === ordersRequestId.current) setOrdersLoading(false);
    }
  }

  useEffect(() => {
    if (section !== "orders") return;
    const timer = setTimeout(() => void loadOrders(1), orderSearch ? 350 : 0);
    return () => { clearTimeout(timer); ordersRequestId.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, orderStatusFilter, orderSearch]);

  async function applyBuyerStatus(id: number, status: "active" | "suspended" | "rejected", reason?: string) {
    if (buyerActionId !== null) return;
    setBuyerActionId(id);
    try {
      setActionError("");
      await updateBuyerStatus(id, status, reason);
      await loadBuyers();
      await onPortalRefresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t("unableUpdateBuyer"));
    } finally {
      setBuyerActionId(null);
    }
  }

  function requestBuyerStatus(id: number, status: "active" | "suspended" | "rejected", business: string) {
    if (status === "active") {
      void applyBuyerStatus(id, status);
      return;
    }
    setStatusReason("");
    setStatusRequest({ id, status, business });
  }

  async function confirmBuyerStatus(event: React.FormEvent) {
    event.preventDefault();
    if (!statusRequest || !statusReason.trim()) return;
    const request = statusRequest;
    setStatusRequest(null);
    await applyBuyerStatus(request.id, request.status, statusReason.trim());
    setStatusReason("");
  }

  async function handleAddProduct(e: React.FormEvent) {
    e.preventDefault();
    if (newProductId !== null) return;
    setProductSaving(true);
    try {
      setActionError("");
      const response = await upsertProduct(newProduct);
      setNewProductId(response.product.id);
      setImageEnhancements(response.product.imageAssets);
      setSelectedEnhancementIds(response.product.imageAssets.map(image => image.imageId));
      await onPortalRefresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t("unableSaveProduct"));
    } finally {
      setProductSaving(false);
    }
  }

  function closeAddProduct() {
    setShowAddProduct(false);
    setNewProductId(null);
    setImageEnhancements([]);
    setSelectedEnhancementIds([]);
    setPendingPreviews([]);
    setNewProduct({ sku: "", name: "", category: categories.find(category => category.active)?.name ?? "", pack: "", price: 0, stock: 0, image_urls: [] });
  }

  async function handleImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;
    if (newProduct.image_urls.length + pendingPreviews.length + files.length > 12) {
      setActionError(t("tooManyProductImages"));
      return;
    }
    if (files.some(file => file.size > 5 * 1024 * 1024)) {
      setActionError(t("imageTooLarge"));
      return;
    }
    if (files.some(file => !file.type.match(/^image\/(jpeg|png|webp)$/))) {
      setActionError(t("invalidImageType"));
      return;
    }
    const blobs = files.map(file => URL.createObjectURL(file));
    setPendingPreviews(prev => [...prev, ...blobs]);
    try {
      setActionError("");
      setImageUploading(true);
      const { urls } = await uploadProductImages(files);
      setPendingPreviews(prev => prev.filter(blob => !blobs.includes(blob)));
      blobs.forEach(url => URL.revokeObjectURL(url));
      setNewProduct(product => ({ ...product, image_urls: [...product.image_urls, ...urls] }));
    } catch (error) {
      setPendingPreviews(prev => prev.filter(blob => !blobs.includes(blob)));
      blobs.forEach(url => URL.revokeObjectURL(url));
      setActionError(error instanceof Error ? error.message : t("unableSaveProduct"));
    } finally {
      setImageUploading(false);
      e.target.value = "";
    }
  }

  async function handleCreateCategory(event: React.FormEvent) {
    event.preventDefault();
    const name = newCategoryName.trim();
    if (!name) return;
    if (categorySaving) return;
    setCategorySaving(true);
    try {
      await createCategory(name);
      setNewCategoryName("");
      await loadCategories();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t("unableSaveCategory"));
    } finally {
      setCategorySaving(false);
    }
  }

  async function loadImageEnhancements(productId: number) {
    setEnhancementLoading(true);
    try {
      const response = await getImageEnhancements(productId);
      setImageEnhancements(response.items);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t("unableLoadImageEnhancements"));
    } finally {
      setEnhancementLoading(false);
    }
  }

  async function requestImageEnhancements(force = false, imageIds = selectedEnhancementIds) {
    const productId = newProductId ?? editingProduct?.id;
    if (!productId || enhancementAction || imageIds.length === 0) return;
    setEnhancementAction(true);
    try {
      setActionError("");
      const response = await queueImageEnhancements(productId, { force, image_ids: imageIds });
      setImageEnhancements(response.items);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t("unableQueueImageEnhancements"));
    } finally {
      setEnhancementAction(false);
    }
  }

  async function reviewEnhancements(decision: "approve" | "reject", imageIds: number[]) {
    const productId = newProductId ?? editingProduct?.id;
    if (!productId || enhancementReviewAction || imageIds.length === 0) return;
    setEnhancementReviewAction(true);
    try {
      setActionError("");
      const response = await reviewImageEnhancements(productId, imageIds, decision);
      setImageEnhancements(response.items);
      await onPortalRefresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t("unableReviewImageEnhancements"));
    } finally {
      setEnhancementReviewAction(false);
    }
  }

  function normalizeProductImages(product: Product, detail?: { image?: string | null; images?: string[] }) {
    return Array.from(new Set([
      ...(detail?.images ?? []),
      detail?.image,
      ...(product.images ?? []),
      product.image,
    ].filter((url): url is string => Boolean(url))));
  }

  async function openEditProduct(product: Product) {
    setActionError("");
    setProductDetailLoading(true);
    setEditingProduct({ ...product, images: product.imageAssets?.map(image => image.originalUrl) ?? normalizeProductImages(product) });
    setImageEnhancements(product.imageAssets ?? []);
    setSelectedEnhancementIds((product.imageAssets ?? []).map(image => image.imageId));
    try {
      const detail = await getProductDetail(product.id);
      setEditingProduct(current => current?.id === product.id ? {
        ...current,
        ...detail,
        sku: detail.sku ?? current.sku,
        images: detail.imageAssets?.map(image => image.originalUrl) ?? normalizeProductImages(current, detail),
      } : current);
      if (detail.imageAssets) {
        setImageEnhancements(detail.imageAssets);
        setSelectedEnhancementIds(detail.imageAssets.map(image => image.imageId));
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t("unableLoadProductImages"));
    } finally {
      setProductDetailLoading(false);
    }
    void loadImageEnhancements(product.id);
  }

  const hasSelectedActiveEnhancements = imageEnhancements.some(item =>
    selectedEnhancementIds.includes(item.imageId)
    && (item.status === "queued" || item.status === "processing"),
  );

  useEffect(() => {
    const productId = newProductId ?? editingProduct?.id;
    if (!productId || !hasSelectedActiveEnhancements) return;
    const timer = window.setInterval(() => { void loadImageEnhancements(productId); }, 4000);
    return () => window.clearInterval(timer);
  }, [newProductId, editingProduct?.id, hasSelectedActiveEnhancements]);

  function enhancementStatusLabel(status: ProductImageAsset["status"]) {
    const labels: Record<ProductImageAsset["status"], string> = {
      not_started: t("enhancementNotStarted"), queued: t("enhancementQueued"), processing: t("enhancementProcessing"), pending_approval: t("enhancementPendingApproval"), approved: t("enhancementApproved"), rejected: t("enhancementRejected"), failed: t("enhancementFailed"), paused: t("enhancementPaused"),
    };
    return labels[status];
  }

  function renderEnhancementPanel() {
    const pendingItems = imageEnhancements.filter(item => item.status === "pending_approval" && item.candidateUrl);
    const failedItems = imageEnhancements.filter(item => item.status === "failed" || item.status === "paused");
    const runnableItems = imageEnhancements.filter(item =>
      selectedEnhancementIds.includes(item.imageId)
      && !["queued", "processing", "pending_approval"].includes(item.status),
    );
    const requiresForce = runnableItems.some(item => item.status !== "not_started" && item.status !== "rejected");
    const toggleImage = (imageId: number, checked: boolean) => setSelectedEnhancementIds(current =>
      checked ? Array.from(new Set([...current, imageId])) : current.filter(id => id !== imageId),
    );

    return (
      <section className="imageEnhancementPanel" aria-live="polite">
        <div className="imageEnhancementHeader">
          <div><b>{t("imageEnhancement")}</b><small>{t("manualImageEnhancementDesc")}</small></div>
          <AsyncButton type="button" pending={enhancementAction} pendingLabel={t("queueingEnhancement")} disabled={runnableItems.length === 0} onClick={() => void requestImageEnhancements(requiresForce, runnableItems.map(item => item.imageId))}>{t("enhanceSelectedImages")}</AsyncButton>
        </div>
        {enhancementLoading ? <div className="fieldHint">{t("loadingImageEnhancements")}</div> : imageEnhancements.length === 0 ? <div className="fieldHint">{t("enhancementNotStarted")}</div> : (
          <div className="enhancementReviewGrid">
            {imageEnhancements.map(item => {
              const selectionDisabled = ["queued", "processing", "pending_approval"].includes(item.status);
              return <article key={item.imageId} className="enhancementReviewCard">
                <label className="enhancementSelection"><input type="checkbox" checked={selectedEnhancementIds.includes(item.imageId)} disabled={selectionDisabled} onChange={event => toggleImage(item.imageId, event.target.checked)} /> {t("productImageNumber", { number: item.position + 1 })}</label>
                <div className="enhancementComparison">
                  <figure><img src={item.originalUrl} alt={t("originalImage")} /><figcaption>{t("originalImage")}</figcaption></figure>
                  <figure>{item.status === "pending_approval" && item.candidateUrl ? <img src={item.candidateUrl} alt={t("enhancedCandidate")} /> : <div className="enhancementPlaceholder">{enhancementStatusLabel(item.status)}</div>}<figcaption>{t("enhancedCandidate")}</figcaption></figure>
                </div>
                <span className={`dataStatus enhancement-${item.status}`}>{enhancementStatusLabel(item.status)}</span>
                {item.lastError && <small className="enhancementError">{item.lastError}</small>}
                {item.status === "pending_approval" && <div className="enhancementDecisionActions"><button type="button" className="approve" disabled={enhancementReviewAction} onClick={() => void reviewEnhancements("approve", [item.imageId])}>{t("approveEnhancedImage")}</button><button type="button" className="reject" disabled={enhancementReviewAction} onClick={() => void reviewEnhancements("reject", [item.imageId])}>{t("rejectEnhancedImage")}</button></div>}
              </article>;
            })}
          </div>
        )}
        {pendingItems.length > 0 && <div className="enhancementBulkActions"><button type="button" className="approve" disabled={enhancementReviewAction} onClick={() => void reviewEnhancements("approve", pendingItems.map(item => item.imageId))}>{t("approveAllEnhancedImages")}</button><button type="button" className="reject" disabled={enhancementReviewAction} onClick={() => void reviewEnhancements("reject", pendingItems.map(item => item.imageId))}>{t("rejectAllEnhancedImages")}</button></div>}
        {failedItems.length > 0 && <button type="button" className="textLink" onClick={() => void requestImageEnhancements(true, failedItems.map(item => item.imageId))} disabled={enhancementAction}>{t("retryEnhancements")}</button>}
      </section>
    );
  }

  async function handleSaveEditProduct(e: React.FormEvent) {
    e.preventDefault();
    if (!editingProduct) return;
    setProductSaving(true);
    try {
      setActionError("");
      await patchProduct(editingProduct.id, {
        name: editingProduct.name,
        category: editingProduct.category,
        pack: editingProduct.pack,
        price: editingProduct.price,
        stock: editingProduct.stock,
        image_urls: editingProduct.images,
      });
      setEditingProduct(null);
      await onPortalRefresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t("unableSaveProduct"));
    } finally {
      setProductSaving(false);
    }
  }

  async function handleEditImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    if (!editingProduct) return;
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;
    if (editingProduct.images.length + files.length > 12) {
      setActionError(t("tooManyProductImages"));
      return;
    }
    if (files.some(file => file.size > 5 * 1024 * 1024)) {
      setActionError(t("imageTooLarge"));
      return;
    }
    if (files.some(file => !file.type.match(/^image\/(jpeg|png|webp)$/))) {
      setActionError(t("invalidImageType"));
      return;
    }
    const blobs = files.map(file => URL.createObjectURL(file));
    setPendingPreviews(prev => [...prev, ...blobs]);
    try {
      setActionError("");
      setImageUploading(true);
      const { urls } = await uploadProductImages(files);
      setPendingPreviews(prev => prev.filter(blob => !blobs.includes(blob)));
      blobs.forEach(url => URL.revokeObjectURL(url));
      setEditingProduct(product => product ? { ...product, images: [...product.images, ...urls] } : null);
    } catch (error) {
      setPendingPreviews(prev => prev.filter(blob => !blobs.includes(blob)));
      blobs.forEach(url => URL.revokeObjectURL(url));
      setActionError(error instanceof Error ? error.message : t("unableSaveProduct"));
    } finally {
      setImageUploading(false);
      e.target.value = "";
    }
  }

  async function toggleCategory(category: ProductCategory) {
    if (categoryActionId !== null) return;
    setCategoryActionId(category.id);
    try {
      await updateCategory(category.id, { active: !category.active });
      await loadCategories();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : t("unableSaveCategory"));
    } finally {
      setCategoryActionId(null);
    }
  }

  const filteredBuyers = buyers.filter(b => {
    const matchesSearch = b.business.toLowerCase().includes(buyerSearch.toLowerCase()) || b.contact.toLowerCase().includes(buyerSearch.toLowerCase());
    const matchesStatus = !buyerStatus || b.status === buyerStatus;
    return matchesSearch && matchesStatus;
  });
  const filteredProducts = products.filter(product => {
    const query = catalogSearch.trim().toLowerCase();
    const matchesSearch = !query || [product.name, product.category, product.pack].some(value => value.toLowerCase().includes(query));
    const matchesCategory = !catalogCategory || product.category === catalogCategory;
    const matchesStock = !catalogStock || product.stock > 0;
    return matchesSearch && matchesCategory && matchesStock;
  });
  const catalogCategories = Array.from(new Set(products.map(product => product.category))).sort();

  return (
    <div className="dashboardShell">
      {navOpen && <button type="button" className="adminNavScrim" onClick={onCloseNav} aria-label={t("close")} />}
      <aside className={`dashNav${navOpen ? " show" : ""}`} aria-label={t("adminConsole")}>
        <div>
          <span className="navLabel">{t("adminConsole")}</span>
          <button className={section === "overview" ? "active" : ""} aria-current={section === "overview" ? "page" : undefined} onClick={() => { setSection("overview"); onCloseNav(); }}><BarChart3 size={17} aria-hidden="true" /> {t("overview")}</button>
          <button className={section === "orders" ? "active" : ""} aria-current={section === "orders" ? "page" : undefined} onClick={() => { setSection("orders"); onCloseNav(); }}><ClipboardList size={17} aria-hidden="true" /> {t("orderManagement")}</button>
          <button className={section === "buyers" ? "active" : ""} aria-current={section === "buyers" ? "page" : undefined} onClick={() => { setSection("buyers"); onCloseNav(); }}><Users size={17} aria-hidden="true" /> {t("buyerManagement")}</button>
          <button className={section === "catalog" ? "active" : ""} aria-current={section === "catalog" ? "page" : undefined} onClick={() => { setSection("catalog"); onCloseNav(); }}><Store size={17} aria-hidden="true" /> {t("catalog")}</button>
        </div>
        <div className="adminIdentity">
          <span>SA</span>
          <div><b>{t("systemAdmin")}</b><small>{t("administrator")}</small></div>
          <ShieldCheck size={17} aria-hidden="true" />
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
              <div className="overviewHeaderActions">
                <AsyncButton className="overviewRefreshButton" type="button" pending={isFetching} pendingLabel={t("refreshing")} onClick={() => void onPortalRefresh()}><RefreshCw size={16} aria-hidden="true" />{t("refresh")}</AsyncButton>
                <div className="datePill"><span>{t("lastUpdated")}</span><b>{formatDate(new Date())}</b></div>
              </div>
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
                <PanelHead kicker={t("retention")} title={t("buyerRetention")} action={t("sixMonths")} />
                <p className="panelDescription">{t("retentionDescription")}</p>
                <div className="retentionSummary">
                  <div><b>{(() => { const latest = portalData.retention.filter(r => r.periodDays === 30).at(-1); return latest ? `${Number(latest.rate).toFixed(1)}%` : "—"; })()}</b><span>{t("retention30Day")}</span></div>
                  <span className="goodPill"><Check size={13} /> {t("healthy")}</span>
                </div>
                <div className="retentionBands">
                  {[7, 30, 90].map(periodDays => {
                    const latest = portalData.retention.filter(r => r.periodDays === periodDays).at(-1);
                    const value = latest ? Number(latest.rate) : 0;
                    return (
                    <div key={periodDays}><span>{t("retentionDays", { count: periodDays })}</span><b>{value.toFixed(1)}%</b><i><em style={{ width: `${value}%` }} /></i></div>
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
                    <button className="approve" disabled={buyerActionId !== null} onClick={() => requestBuyerStatus(b.id, "active", b.business)} aria-label={`${t("approve")} ${b.business}`}><Check size={14} aria-hidden="true" /></button>
                    <button className="reject" disabled={buyerActionId !== null} onClick={() => requestBuyerStatus(b.id, "rejected", b.business)} aria-label={`${t("reject")} ${b.business}`}><X size={14} aria-hidden="true" /></button>
                  </div>
                ))}
                <button className="outlineButton" onClick={() => setSection("buyers")}>{t("buyerManagement")}</button>
              </section>
            </div>

            <section className="panel">
              <PanelHead kicker={t("userRetention")} title={t("buyerActivityMatrix")} />
              <div className="retentionUserTable">
                <div className="retentionUserRow retentionUserHead">
                {[t("buyer"), t("order"), t("retentionDays", { count: 7 }), t("retentionDays", { count: 30 }), t("retentionDays", { count: 90 }), t("status"), t("lastActive")].map(h => <span key={h}>{h}</span>)}
                </div>
                {portalData.userRetention.slice(0, 5).map(b => (
                  <div className="retentionUserRow" key={b.id}>
                    <span data-label={t("buyer")}><b>{b.business}</b><small>{b.contact}</small></span>
                    <span data-label={t("orders")}>{formatNumber(b.orders)}</span>
                    <span data-label={t("retentionDays", { count: 7 })} className="retentionValue">{b.retention7}%</span>
                    <span data-label={t("retentionDays", { count: 30 })} className="retentionValue">{b.retention30}%</span>
                    <span data-label={t("retentionDays", { count: 90 })} className="retentionValue">{b.retention90}%</span>
                    <span data-label={t("status")} className={`userHealth ${b.status === "active" ? "" : isPendingApproval(b.status) ? "new-approval" : "at-risk"}`}>{localizeStatus(b.status, language)}</span>
                    <span data-label={t("lastActive")} className="mutedCell">{b.lastActive}</span>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}

        {section === "orders" && (
          <div className="listPage">
            <div className="pageToolbar">
              <div><span className="dashEyebrow">{t("adminConsole")}</span><h1>{t("orderManagement")}</h1><p>{t("orderManagementDesc")}</p></div>
            </div>
            <div className="sectionMetrics">
              <span><b>{formatNumber(orderTotalCount)}</b><small>{t("totalOrders")}</small></span>
              <span><b>{formatNumber(orders.filter(o => o.status === "submitted").length)}</b><small>{t("pending")}</small></span>
            </div>
            <section className="panel listPanel">
              {actionError && <div className="apiError" role="alert">{actionError}</div>}
              <div className="listToolbar">
                <label className="listSearch"><Search size={16} aria-hidden="true" /><span className="srOnly">{t("searchOrders")}</span><input name="order-search" value={orderSearch} onChange={e => setOrderSearch(e.target.value)} placeholder={t("searchOrders")} autoComplete="off" spellCheck={false} /></label>
                <select name="order-status-filter" value={orderStatusFilter} onChange={e => setOrderStatusFilter(e.target.value)} aria-label={t("status")}>
                  <option value="">{t("allStatuses")}</option>
                  {["submitted", "approved", "processing", "dispatched", "delivered", "rejected", "cancelled"].map(s => (
                    <option key={s} value={s}>{localizeStatus(s, language)}</option>
                  ))}
                </select>
              </div>
              <ResponsiveTable<AdminOrderRow>
                caption={t("orderManagement")}
                loading={ordersLoading}
                loadingLabel={t("loadingOrders")}
                rows={orders}
                getRowKey={order => order.id}
                empty={<><h3>{t("noOrders")}</h3><p>{t("tryAnother")}</p></>}
                columns={[
                  { key: "order", label: t("order"), render: o => <button className="tableLink" onClick={() => setSelectedOrderId(o.id)} aria-label={`${t("orderDetail")} ${o.order_number}`}>{o.order_number}</button> },
                  { key: "business", label: t("business"), render: o => o.business ?? "—" },
                  { key: "date", label: t("date"), render: o => formatDate(o.created_at) },
                  { key: "items", label: t("items"), render: o => formatNumber(o.items) },
                  { key: "amount", label: t("amount"), render: o => formatCurrency(Number(o.total)) },
                  { key: "status", label: t("status"), render: o => <span className={`dataStatus ${o.status}`}>{localizeStatus(o.status, language)}</span> },
                ]}
              />
              {orderNextPage !== null && (
                <div className="modalActions">
                  <button type="button" disabled={ordersLoading} onClick={() => { updateQuery({ orderPage: orderNextPage }); void loadOrders(orderNextPage); }}>{ordersLoading ? t("loadingOrders") : t("loadMoreOrders")}</button>
                </div>
              )}
            </section>
          </div>
        )}

        {section === "buyers" && (
          <div className="listPage">
            <div className="pageToolbar">
              <div><span className="dashEyebrow">{t("adminConsole")}</span><h1>{t("buyerManagement")}</h1><p>{t("buyerManagementDesc")}</p></div>
            </div>
            <div className="sectionMetrics">
              <span><b>{formatNumber(portalData.userRetention.length)}</b><small>{t("totalBuyers")}</small></span>
              <span><b>{formatNumber(portalData.userRetention.filter(b => b.status === "active").length)}</b><small>{t("active")}</small></span>
              <span><b>{formatNumber(portalData.userRetention.filter(b => isPendingApproval(b.status)).length)}</b><small>{t("pending")}</small></span>
            </div>
            <section className="panel listPanel">
              {actionError && <div className="apiError" role="alert">{actionError}</div>}
              <div className="listToolbar">
                <label className="listSearch"><Search size={16} aria-hidden="true" /><span className="srOnly">{t("searchBuyers")}</span><input name="buyer-search" value={buyerSearch} onChange={e => setBuyerSearch(e.target.value)} placeholder={t("searchBuyers")} autoComplete="off" spellCheck={false} /></label>
                <select name="buyer-status-filter" value={buyerStatus} onChange={e => setBuyerStatus(e.target.value)} aria-label={t("filterByStatus")}>
                  <option value="">{t("allStatuses")}</option>
                  {[
                    ["active", t("active")], ["pending_approval", t("pending")], ["suspended", t("suspended")], ["rejected", t("rejected")],
                  ].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </div>
              <ResponsiveTable<BuyerRow>
                caption={t("buyerManagement")}
                loading={buyersLoading}
                loadingLabel={t("loadingBuyers")}
                rows={filteredBuyers}
                getRowKey={buyer => buyer.id}
                empty={<><h3>{t("noBuyers")}</h3><p>{t("tryAnother")}</p></>}
                columns={[
                  { key: "business", label: t("business"), render: b => <span className="primaryCell">{b.business}</span> },
                  { key: "contact", label: t("contact"), render: b => b.contact },
                  { key: "orders", label: t("orders"), render: b => formatNumber(b.orders) },
                  { key: "status", label: t("status"), render: b => <span className={`dataStatus ${b.status}`}>{localizeStatus(b.status, language)}</span> },
                  { key: "lastActive", label: t("lastActive"), render: b => b.lastActive || "—" },
                  {
                    key: "actions",
                    label: t("actions"),
                    className: "actionsCell",
                    render: b => <div className="tableActions">
                      {isPendingApproval(b.status) && <>
                        <button className="approve" disabled={buyerActionId !== null} onClick={() => requestBuyerStatus(b.id, "active", b.business)}>{buyerActionId === b.id ? t("submitting") : t("approve")}</button>
                        <button className="reject" disabled={buyerActionId !== null} onClick={() => requestBuyerStatus(b.id, "rejected", b.business)}>{t("reject")}</button>
                      </>}
                      {b.status === "active" && <button className="reject" disabled={buyerActionId !== null} onClick={() => requestBuyerStatus(b.id, "suspended", b.business)}>{buyerActionId === b.id ? t("submitting") : t("suspend")}</button>}
                      {b.status === "suspended" && <button className="approve" disabled={buyerActionId !== null} onClick={() => requestBuyerStatus(b.id, "active", b.business)}>{buyerActionId === b.id ? t("submitting") : t("reactivate")}</button>}
                    </div>,
                  },
                ]}
              />
            </section>
          </div>
        )}

        {section === "catalog" && (
          <div className="listPage">
            <div className="pageToolbar">
              <div><span className="dashEyebrow">{t("adminConsole")}</span><h1>{t("catalogManagement")}</h1><p>{t("catalogManagementDesc")}</p></div>
              <div className="toolbarActions">
                <button className="secondaryAction" type="button" onClick={() => setShowCategories(true)}>{t("manageCategories")}</button>
                <button className="catalogActions" onClick={() => setShowAddProduct(true)}><Plus size={15} aria-hidden="true" /> {t("saveProduct")}</button>
              </div>
            </div>
            <section className="panel listPanel">
              <div className="listToolbar">
                <label className="listSearch"><Search size={16} aria-hidden="true" /><span className="srOnly">{t("searchCatalog")}</span><input name="catalog-search" value={catalogSearch} onChange={e => setCatalogSearch(e.target.value)} placeholder={t("searchCatalog")} autoComplete="off" spellCheck={false} /></label>
                <select name="catalog-category" value={catalogCategory} onChange={e => setCatalogCategory(e.target.value)} aria-label={t("filterByCategory")}>
                  <option value="">{t("allCategories")}</option>
                  {catalogCategories.map(category => <option key={category} value={category}>{localizeCategory(category, language)}</option>)}
                </select>
                <label className="checkFilter"><input type="checkbox" checked={catalogStock} onChange={e => setCatalogStock(e.target.checked)} /> {t("inStockOnly")}</label>
              </div>
              <ResponsiveTable<Product>
                caption={t("catalogManagement")}
                rows={filteredProducts}
                getRowKey={product => product.id}
                empty={<><h3>{t("noCatalogProducts")}</h3><p>{t("tryAnother")}</p></>}
                columns={[
                  { key: "name", label: t("productName"), render: product => <div className="catalogProductCell"><span className="catalogProductThumb">{(product.images?.[0] ?? product.image) ? <img src={product.images?.[0] ?? product.image ?? ""} alt="" width={52} height={52} loading="lazy" decoding="async" /> : <span aria-hidden="true"><Package size={19} /></span>}</span><span className="primaryCell">{product.name}<small className="tableSubtext">{product.pack}</small></span></div> },
                  { key: "category", label: t("category"), render: product => localizeCategory(product.category, language) },
                  { key: "price", label: t("price"), render: product => formatCurrency(product.price) },
                  { key: "stock", label: t("stock"), render: product => formatNumber(product.stock) },
                  { key: "status", label: t("status"), render: product => <span className={`dataStatus ${product.stock > 0 ? "active" : "low-stock"}`}>{product.stock > 0 ? t("active") : t("outOfStock")}</span> },
                  { key: "actions", label: t("actions"), className: "actionsCell", render: product => <div className="tableActions"><button className="approve" onClick={() => openEditProduct(product)}><Pencil size={13} aria-hidden="true" /> {t("edit")}</button></div> },
                ]}
              />
            </section>

            {showAddProduct && (
              <Dialog kicker={t("newProduct")} title={newProductId ? t("reviewImageEnhancements") : t("addToCatalog")} closeLabel={t("close")} onClose={closeAddProduct}>
                  <form onSubmit={handleAddProduct}>
                    <fieldset className="productFormFields" disabled={newProductId !== null}>
                    <label>{t("sku")} <input name="sku" value={newProduct.sku} onChange={e => setNewProduct(p => ({ ...p, sku: e.target.value }))} required /></label>
                    <label>{t("productName")} <input name="product-name" value={newProduct.name} onChange={e => setNewProduct(p => ({ ...p, name: e.target.value }))} required /></label>
                    <div className="formTwo">
                      <label>{t("category")}
                        <select name="category" value={newProduct.category} onChange={e => setNewProduct(p => ({ ...p, category: e.target.value }))} required>
                          <option value="" disabled>{t("selectCategory")}</option>
                          {categories.filter(category => category.active).map(category => <option key={category.id} value={category.name}>{category.name}</option>)}
                        </select>
                      </label>
                      <label>{t("packSize")} <input name="pack" value={newProduct.pack} onChange={e => setNewProduct(p => ({ ...p, pack: e.target.value }))} /></label>
                    </div>
                    <div className="formTwo">
                      <label>{t("price")} <input name="price" type="number" min="0" value={newProduct.price} onChange={e => setNewProduct(p => ({ ...p, price: +e.target.value }))} /></label>
                      <label>{t("stock")} <input name="stock" type="number" min="0" value={newProduct.stock} onChange={e => setNewProduct(p => ({ ...p, stock: +e.target.value }))} /></label>
                    </div>
                    <div className="uploadField">
                      <span className="formLabel">{t("productImages")}</span>
                      <small className="fieldHint">{t("productImagesHint")}</small>
                      <small className="imageCount" aria-live="polite">{t("attachedImageCount", { count: newProduct.image_urls.length })}</small>
                      <div className="uploadRow">
                        <label className="uploadButton">
                          <Upload size={14} aria-hidden="true" />
                          {imageUploading ? t("uploading") : t("uploadImages")}
                          <input type="file" name="product-images" accept="image/jpeg,image/png,image/webp" multiple onChange={handleImageUpload} disabled={imageUploading} />
                        </label>
                        <div className="imagePreviewList">{pendingPreviews.map(url => <div className="imagePreview uploading" key={url}><img src={url} alt={t("uploading")} width={64} height={64} /><span>{t("uploading")}</span></div>)}{newProduct.image_urls.map((url, index) => <div className="imagePreview" key={url}><img src={url} alt={t("productImageNumber", { number: index + 1 })} width={64} height={64} />{index === 0 && <span>{t("primaryImage")}</span>}<button type="button" onClick={() => setNewProduct(product => ({ ...product, image_urls: product.image_urls.filter(image => image !== url) }))} aria-label={`${t("remove")}: ${index + 1}`}><X size={10} aria-hidden="true" /></button></div>)}</div>
                      </div>
                    </div>
                    </fieldset>
                    {newProductId !== null && renderEnhancementPanel()}
                    <div className="modalActions">
                      <button type="button" onClick={closeAddProduct}>{newProductId ? t("close") : t("cancel")}</button>
                      {newProductId === null && <AsyncButton type="submit" pending={productSaving} pendingLabel={t("saving")}><Plus size={14} aria-hidden="true" /> {t("saveProduct")}</AsyncButton>}
                    </div>
                  </form>
              </Dialog>
            )}
            {editingProduct && (
              <Dialog kicker={t("editProduct")} title={editingProduct.name} closeLabel={t("close")} onClose={() => { setEditingProduct(null); setPendingPreviews([]); setImageEnhancements([]); setSelectedEnhancementIds([]); }}>
                  <form onSubmit={handleSaveEditProduct}>
                    <label>{t("sku")} <input value={editingProduct.sku} disabled /></label>
                    <label>{t("productName")} <input value={editingProduct.name} onChange={e => setEditingProduct(p => p ? { ...p, name: e.target.value } : null)} required /></label>
                    <div className="formTwo">
                      <label>{t("category")}
                        <select value={editingProduct.category} onChange={e => setEditingProduct(p => p ? { ...p, category: e.target.value } : null)} required>
                          <option value="" disabled>{t("selectCategory")}</option>
                          {categories.filter(category => category.active).map(category => <option key={category.id} value={category.name}>{category.name}</option>)}
                        </select>
                      </label>
                      <label>{t("packSize")} <input value={editingProduct.pack} onChange={e => setEditingProduct(p => p ? { ...p, pack: e.target.value } : null)} /></label>
                    </div>
                    <div className="formTwo">
                      <label>{t("price")} <input type="number" min="0" value={editingProduct.price} onChange={e => setEditingProduct(p => p ? { ...p, price: +e.target.value } : null)} /></label>
                      <label>{t("stock")} <input type="number" min="0" value={editingProduct.stock} onChange={e => setEditingProduct(p => p ? { ...p, stock: +e.target.value } : null)} /></label>
                    </div>
                    <div className="uploadField">
                      <span className="formLabel">{t("productImages")}</span>
                      <small className="fieldHint">{t("productImagesHint")}</small>
                      <small className="imageCount" aria-live="polite">{productDetailLoading ? t("loadingProductImages") : t("attachedImageCount", { count: editingProduct.images.length })}</small>
                      <div className="uploadRow">
                        <label className="uploadButton">
                          <Upload size={14} aria-hidden="true" />
                          {imageUploading ? t("uploading") : t("uploadImages")}
                          <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={handleEditImageUpload} disabled={imageUploading} />
                        </label>
                        <div className="imagePreviewList" aria-busy={productDetailLoading}>{pendingPreviews.map(url => <div className="imagePreview uploading" key={url}><img src={url} alt={t("uploading")} width={64} height={64} /><span>{t("uploading")}</span></div>)}{editingProduct.images.map((url, index) => <div className="imagePreview" key={url}><img src={url} alt={t("productImageNumber", { number: index + 1 })} width={64} height={64} />{index === 0 && <span>{t("primaryImage")}</span>}<button type="button" onClick={() => setEditingProduct(product => product ? { ...product, images: product.images.filter(image => image !== url) } : null)} aria-label={`${t("removeProductImage", { number: index + 1 })}`}><X size={10} aria-hidden="true" /></button></div>)}</div>
                      </div>
                    </div>
                    {renderEnhancementPanel()}
                    <div className="modalActions">
                      <button type="button" onClick={() => { setEditingProduct(null); setPendingPreviews([]); setSelectedEnhancementIds([]); }}>{t("cancel")}</button>
                      <AsyncButton type="submit" pending={productSaving} disabled={productDetailLoading} pendingLabel={t("saving")}><Check size={14} aria-hidden="true" /> {t("saveChanges")}</AsyncButton>
                    </div>
                  </form>
              </Dialog>
            )}
            {showCategories && <Dialog kicker={t("catalogManagement")} title={t("manageCategories")} closeLabel={t("close")} onClose={() => setShowCategories(false)}><div className="categoryManager"><form className="categoryCreateRow" onSubmit={handleCreateCategory} aria-busy={categorySaving}><label><span>{t("newCategory")}</span><input name="category-name" autoComplete="off" value={newCategoryName} onChange={event => setNewCategoryName(event.target.value)} placeholder={t("categoryNamePlaceholder")} maxLength={100} required /></label><button type="submit" disabled={!newCategoryName.trim() || categorySaving}>{categorySaving ? t("saving") : <><Plus size={14} aria-hidden="true" />{t("addCategory")}</>}</button></form>{categoriesLoading && <div className="asyncRegion" role="status" aria-live="polite">{t("loadingPortal")}</div>}<div className="categoryManageList">{categories.map(category => <div key={category.id}><span><b>{category.name}</b><small>{category.active ? t("active") : t("disabled")}</small></span><button type="button" disabled={categoryActionId !== null} onClick={() => void toggleCategory(category)}>{categoryActionId === category.id ? t("saving") : category.active ? t("disable") : t("reactivate")}</button></div>)}</div></div></Dialog>}
          </div>
        )}

        {selectedOrderId !== null && (
          <AdminOrderDetailModal
            orderId={selectedOrderId}
            onClose={() => setSelectedOrderId(null)}
            onMutated={() => { void loadOrders(orderPage); onPortalRefresh(); }}
          />
        )}
        {statusRequest && (
          <Dialog kicker={t("confirmStatusChange")} title={`${statusRequest.status === "rejected" ? t("reject") : t("suspend")}: ${statusRequest.business}`} closeLabel={t("close")} onClose={() => setStatusRequest(null)}>
            <form onSubmit={confirmBuyerStatus}>
              <p className="dialogNotice">{t("statusChangeWarning")}</p>
              <label>{t("rejectReason")}<textarea name="status-reason" value={statusReason} onChange={event => setStatusReason(event.target.value)} required maxLength={500} rows={4} placeholder={t("reasonPlaceholder")} /></label>
              <div className="modalActions">
                <button type="button" onClick={() => setStatusRequest(null)}>{t("cancel")}</button>
                <button type="submit" className="reject" disabled={!statusReason.trim()}>{t("confirm")}</button>
              </div>
            </form>
          </Dialog>
        )}
      </div>
    </div>
  );
}
