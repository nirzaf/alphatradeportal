import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { BrowserRouter, useInRouterContext, useLocation, useNavigate } from "react-router-dom";
import {
  AsyncButton,
  Dialog,
  IconButton,
  isAbortError,
  localizeErrorCode,
} from "@alphatrade/shared";
import type {
  AdminOrderRow,
  BuyerRow,
  Language,
  PortalData,
  ProductImageAsset,
} from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { getBuyers, updateBuyerStatus } from "@/api/buyers";
import {
  checkSkuAvailability,
  createCategory,
  getImageEnhancements,
  getProductDetail,
  listAdminProducts,
  listCategories,
  patchProduct,
  queueImageEnhancements,
  releaseProductUploads,
  reviewImageEnhancements,
  updateCategory,
  updateProductStatus,
  upsertProduct,
} from "@/api/catalog";
import { uploadMediaFiles } from "@/api/media";
import type {
  AdminProductDetail,
  ProductCategory,
  StagedProductUpload,
} from "@/api/catalog";
import { listAdminOrders } from "@/api/adminOrders";
import ProductFormFields from "./ProductFormFields";
import type {
  ProductFormErrors,
  ProductFormField,
  ProductFormState,
} from "./ProductFormFields";
import { useLanguage } from "@alphatrade/shared";
import {
  BarChart3,
  BookOpen,
  Check,
  ClipboardList,
  Images,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  ShieldCheck,
  Sparkles,
  Store,
  Truck,
  Users,
} from "lucide-react";

const AdminOrderDetailModal = lazy(() => import("./AdminOrderDetailModal"));
const loadBuyersSection = () => import("./BuyersSection");
const loadCatalogSection = () => import("./CatalogSection");
const loadOrdersSection = () => import("./OrdersSection");
const loadOverviewSection = () => import("./OverviewSection");
const loadMediaSection = () => import("./MediaSection");
const loadAdminUserManual = () => import("../manual/AdminUserManual");
const loadBusinessContentSection = () => import("./BusinessContentSection");
const BuyersSection = lazy(loadBuyersSection);
const CatalogSection = lazy(loadCatalogSection);
const CategoryManagerDialog = lazy(() => import("./CategoryManagerDialog"));
const OrdersSection = lazy(loadOrdersSection);
const OverviewSection = lazy(loadOverviewSection);
const ProductDetailModal = lazy(() => import("./ProductDetailModal"));
const MediaSection = lazy(loadMediaSection);
const MediaPickerModal = lazy(() => import("./MediaPickerModal"));
const AdminUserManual = lazy(loadAdminUserManual);
const BusinessContentSection = lazy(loadBusinessContentSection);

type Props = {
  portalData: PortalData;
  isFetching: boolean;
  onPortalRefresh: () => void | Promise<void>;
  navOpen: boolean;
  onCloseNav: () => void;
  navCollapsed: boolean;
  onToggleNavCollapsed: () => void;
};

type AdminSection =
  | "overview"
  | "orders"
  | "buyers"
  | "catalog"
  | "media"
  | "manual"
  | "business-content";
const adminSectionPreload: Record<AdminSection, () => Promise<unknown>> = {
  overview: loadOverviewSection,
  orders: loadOrdersSection,
  buyers: loadBuyersSection,
  catalog: loadCatalogSection,
  media: loadMediaSection,
  manual: loadAdminUserManual,
  "business-content": loadBusinessContentSection,
};
type EditingProduct = Omit<AdminProductDetail, "price" | "stock"> & {
  price: string;
  stock: string;
  show_stock_to_buyers: boolean;
};

function readAdminQuery(params = new URLSearchParams(window.location.search)) {
  const requestedSection = params.get("section");
  const validSections: AdminSection[] = [
    "overview",
    "orders",
    "buyers",
    "catalog",
    "media",
    "manual",
    "business-content",
  ];
  return {
    section: validSections.includes(requestedSection as AdminSection)
      ? (requestedSection as AdminSection)
      : "overview",
    buyerSearch: params.get("buyerSearch") ?? "",
    buyerStatus: params.get("buyerStatus") ?? "",
    buyerPage: Number(params.get("buyerPage") ?? "1") || 1,
    orderSearch: params.get("orderSearch") ?? "",
    orderStatus: params.get("orderStatus") ?? "",
    orderPage: Number(params.get("orderPage") ?? "1") || 1,
    catalogSearch: params.get("catalogSearch") ?? "",
    catalogCategory: params.get("catalogCategory") ?? "",
    catalogStock: params.get("catalogStock") === "in",
    catalogActivity:
      (params.get("catalogActivity") as "active" | "archived" | "all") ||
      "active",
    catalogPage: Number(params.get("catalogPage") ?? "1") || 1,
    productId: Number(params.get("productId") ?? "") || null,
    mediaAssetId: Number(params.get("mediaAssetId") ?? "") || null,
    reviewImageId: Number(params.get("reviewImageId") ?? "") || null,
    reviewIntent: params.get("reviewIntent") === "approve" || params.get("reviewIntent") === "reject"
      ? params.get("reviewIntent") as "approve" | "reject"
      : null,
  };
}

function AdminDashboardContent({
  portalData,
  isFetching,
  onPortalRefresh,
  navOpen,
  onCloseNav,
  navCollapsed,
  onToggleNavCollapsed,
}: Props) {
  const { t, language } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();
  const queryState = useMemo(readAdminQuery, []);
  const [section, setSectionState] = useState<AdminSection>(queryState.section);
  const [buyerSearch, setBuyerSearchState] = useState(queryState.buyerSearch);
  const [buyerStatus, setBuyerStatusState] = useState(queryState.buyerStatus);
  const [catalogSearch, setCatalogSearchState] = useState(
    queryState.catalogSearch,
  );
  const [catalogCategory, setCatalogCategoryState] = useState(
    queryState.catalogCategory,
  );
  const [catalogStock, setCatalogStockState] = useState(
    queryState.catalogStock,
  );
  const [catalogActivity, setCatalogActivityState] = useState(
    queryState.catalogActivity,
  );
  const [catalogPage, setCatalogPageState] = useState(queryState.catalogPage);
  const [selectedProductId, setSelectedProductId] = useState<number | null>(
    queryState.productId,
  );
  const reopenProductIdAfterEdit = useRef<number | null>(null);
  const [catalogProducts, setCatalogProducts] = useState<AdminProductDetail[]>(
    [],
  );
  const [catalogTotalCount, setCatalogTotalCount] = useState(0);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const catalogRequestId = useRef(0);
  const catalogAbortController = useRef<AbortController | null>(null);
  const [showAddProduct, setShowAddProduct] = useState(false);
  const [editingProduct, setEditingProduct] = useState<EditingProduct | null>(
    null,
  );
  const [productDetailLoading, setProductDetailLoading] = useState(false);
  const [productSaving, setProductSaving] = useState(false);
  const [newProduct, setNewProduct] = useState<ProductFormState>({
    sku: "",
    name: "",
    description: "",
    category: "",
    pack: "",
    price: "",
    stock: "",
    show_stock_to_buyers: false,
    image_urls: [],
    localized: {},
  });
  const [productFormErrors, setProductFormErrors] = useState<ProductFormErrors>(
    {},
  );
  const [skuAvailable, setSkuAvailable] = useState<boolean | null>(null);
  const [newProductId, setNewProductId] = useState<number | null>(null);
  const [imageUploading, setImageUploading] = useState(false);
  const [pendingPreviews, setPendingPreviews] = useState<string[]>([]);
  const [stagedUploads, setStagedUploads] = useState<StagedProductUpload[]>([]);
  const uploadController = useRef<AbortController | null>(null);
  const detailController = useRef<AbortController | null>(null);
  const enhancementController = useRef<AbortController | null>(null);
  const enhancementStatusRequestId = useRef(0);
  const dialogGeneration = useRef(0);
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(false);
  const categoriesRequestId = useRef(0);
  const [showCategories, setShowCategories] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newCategoryLocalized, setNewCategoryLocalized] = useState<Record<Language, string>>({ en: "", si: "", ta: "" });
  const [buyers, setBuyers] = useState<BuyerRow[]>([]);
  const [buyersLoading, setBuyersLoading] = useState(false);
  const [buyerPage, setBuyerPageState] = useState(queryState.buyerPage);
  const [buyerTotalCount, setBuyerTotalCount] = useState(0);
  const buyersRequestId = useRef(0);
  const [buyerActionId, setBuyerActionId] = useState<number | null>(null);
  const [actionError, setActionError] = useState("");
  const [catalogError, setCatalogError] = useState("");
  const [categorySaving, setCategorySaving] = useState(false);
  const [categoryActionId, setCategoryActionId] = useState<number | null>(null);
  const [imageEnhancements, setImageEnhancements] = useState<
    ProductImageAsset[]
  >([]);
  const [enhancementLoading, setEnhancementLoading] = useState(false);
  const [enhancementAction, setEnhancementAction] = useState(false);
  const enhancementActionRef = useRef(false);
  const [enhancementReviewAction, setEnhancementReviewAction] = useState(false);
  const [selectedEnhancementIds, setSelectedEnhancementIds] = useState<
    number[]
  >([]);

  const [orders, setOrders] = useState<AdminOrderRow[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const ordersRequestId = useRef(0);
  const [orderStatusFilter, setOrderStatusFilterState] = useState(
    queryState.orderStatus,
  );
  const [orderSearch, setOrderSearchState] = useState(queryState.orderSearch);
  const [orderTotalCount, setOrderTotalCount] = useState(0);
  const [orderPage, setOrderPage] = useState(queryState.orderPage);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [statusRequest, setStatusRequest] = useState<{
    id: number;
    status: "active" | "suspended" | "disabled" | "rejected";
    business: string;
  } | null>(null);
  const [statusReason, setStatusReason] = useState("");
  const [productStatusRequest, setProductStatusRequest] = useState<{
    product: AdminProductDetail;
    active: boolean;
  } | null>(null);
  const [productStatusReason, setProductStatusReason] = useState("");
  const [productStatusSaving, setProductStatusSaving] = useState(false);
  const [categoryToggleRequest, setCategoryToggleRequest] = useState<ProductCategory | null>(null);
  const [productFormDirty, setProductFormDirty] = useState(false);
  const [productCloseRequest, setProductCloseRequest] = useState<"add" | "edit" | null>(null);
  const [pickerTarget, setPickerTarget] = useState<"new" | "edit" | null>(null);

  useEffect(() => {
    if (!navOpen) return;
    document.body.classList.add("is-scroll-locked");
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onCloseNav();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.classList.remove("is-scroll-locked");
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [navOpen, onCloseNav]);

  function handleMediaPickerSelect(urls: string[]) {
    if (!pickerTarget || !urls.length) return;
    if (pickerTarget === "new") {
      setNewProduct((current) => ({
        ...current,
        image_urls: Array.from(new Set([...current.image_urls, ...urls])),
      }));
    } else if (pickerTarget === "edit") {
      setEditingProduct((current) =>
        current
          ? {
              ...current,
              images: Array.from(new Set([...current.images, ...urls])),
            }
          : null,
      );
    }
    setPickerTarget(null);
  }

  function catalogErrorMessage(error: unknown, fallback: string) {
    if (error instanceof RequestError) {
      const localizedByCode: Record<string, string> = {
        SKU_ALREADY_EXISTS: t("skuAlreadyExists"),
        CATEGORY_NOT_FOUND: t("categoryRequired"),
        CATEGORY_INACTIVE: t("categoryRequired"),
        PRODUCT_EDIT_CONFLICT: t("productEditConflict"),
        UPLOAD_SIZE_EXCEEDED: t("imageTooLarge"),
        UPLOAD_DIMENSIONS_REJECTED: t("imageDimensionsRejected"),
        UPLOAD_TYPE_REJECTED: t("invalidImageType"),
        UPLOAD_IMAGE_INVALID: t("invalidImageContent"),
        UPLOAD_COUNT_EXCEEDED: t("tooManyProductImages"),
        UPLOAD_STORAGE_FAILED: t("objectStorageUploadFailed"),
        // Compatibility with responses from deployments predating the
        // standardized upload error contract.
        IMAGE_TOO_LARGE: t("imageTooLarge"),
        IMAGE_UNSUPPORTED_FORMAT: t("invalidImageType"),
        IMAGE_INVALID_CONTENT: t("invalidImageContent"),
        IMAGE_EMPTY: t("invalidImageContent"),
        TOO_MANY_PRODUCT_IMAGES: t("tooManyProductImages"),
        INVALID_OR_EXPIRED_PRODUCT_UPLOAD: t("expiredProductUpload"),
        OBJECT_STORAGE_UPLOAD_FAILED: t("objectStorageUploadFailed"),
      };
      if (error.code && localizedByCode[error.code])
        return localizedByCode[error.code];
      const localizedStableError = localizeErrorCode(language, error.code, error.requestId);
      if (localizedStableError) return localizedStableError;
      return t("errorGeneric", { requestId: error.requestId || "—" });
    }
    return error instanceof Error ? error.message : fallback;
  }

  function updateQuery(
    updates: Record<string, string | number | boolean | undefined>,
  ) {
    const params = new URLSearchParams(window.location.search);
    Object.entries(updates).forEach(([key, value]) => {
      const empty =
        value === undefined ||
        value === "" ||
        value === false ||
        (key === "section" && value === "overview") ||
        (["orderPage", "buyerPage", "catalogPage"].includes(key) &&
          value === 1) ||
        (key === "catalogActivity" && value === "active");
      if (empty) params.delete(key);
      else params.set(key, String(value));
    });
    const query = params.toString();
    navigate(`${location.pathname}${query ? `?${query}` : ""}`, { replace: true });
  }

  function setSection(next: AdminSection) {
    setSectionState(next);
    setSelectedProductId(next === "catalog" ? selectedProductId : null);
    updateQuery({
      section: next,
      productId:
        next === "catalog" ? (selectedProductId ?? undefined) : undefined,
      orderPage: next === "orders" ? 1 : undefined,
    });
  }

  function openProductDetails(product: AdminProductDetail) {
    setSelectedProductId(product.id);
    setSectionState("catalog");
    updateQuery({ section: "catalog", productId: product.id });
  }

  function closeProductDetails() {
    setSelectedProductId(null);
    updateQuery({ productId: undefined });
  }

  function setBuyerSearch(value: string) {
    setBuyerSearchState(value);
    setBuyerPageState(1);
    updateQuery({ buyerSearch: value, buyerPage: 1 });
  }
  function setBuyerStatus(value: string) {
    setBuyerStatusState(value);
    setBuyerPageState(1);
    updateQuery({ buyerStatus: value, buyerPage: 1 });
  }
  function setOrderSearch(value: string) {
    setOrderSearchState(value);
    setOrderPage(1);
    updateQuery({ orderSearch: value, orderPage: 1 });
  }
  function setOrderStatusFilter(value: string) {
    setOrderStatusFilterState(value);
    setOrderPage(1);
    updateQuery({ orderStatus: value, orderPage: 1 });
  }
  function setCatalogSearch(value: string) {
    setCatalogSearchState(value);
    setCatalogPageState(1);
    updateQuery({ catalogSearch: value, catalogPage: 1 });
  }
  function setCatalogCategory(value: string) {
    setCatalogCategoryState(value);
    setCatalogPageState(1);
    updateQuery({ catalogCategory: value, catalogPage: 1 });
  }
  function setCatalogStock(value: boolean) {
    setCatalogStockState(value);
    setCatalogPageState(1);
    updateQuery({ catalogStock: value, catalogPage: 1 });
  }
  function setCatalogActivity(value: "active" | "archived" | "all") {
    setCatalogActivityState(value);
    setCatalogPageState(1);
    updateQuery({ catalogActivity: value, catalogPage: 1 });
  }
  function clearCatalogFilters() {
    setCatalogSearchState("");
    setCatalogCategoryState("");
    setCatalogStockState(false);
    setCatalogActivityState("active");
    setCatalogPageState(1);
    updateQuery({
      catalogSearch: "",
      catalogCategory: "",
      catalogStock: false,
      catalogActivity: "active",
      catalogPage: 1,
    });
  }

  useEffect(() => {
    const handlePopState = () => {
      const next = readAdminQuery();
      setSectionState(next.section);
      setBuyerSearchState(next.buyerSearch);
      setBuyerStatusState(next.buyerStatus);
      setBuyerPageState(next.buyerPage);
      setOrderSearchState(next.orderSearch);
      setOrderStatusFilterState(next.orderStatus);
      setOrderPage(next.orderPage);
      setCatalogSearchState(next.catalogSearch);
      setCatalogCategoryState(next.catalogCategory);
      setCatalogStockState(next.catalogStock);
      setCatalogActivityState(next.catalogActivity);
      setCatalogPageState(next.catalogPage);
      setSelectedProductId(next.productId);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  async function loadBuyers(page = buyerPage) {
    const requestId = ++buyersRequestId.current;
    setBuyersLoading(true);
    setActionError("");
    try {
      const response = await getBuyers({
        page,
        search: buyerSearch.trim() || undefined,
        status: buyerStatus || undefined,
      });
      if (requestId !== buyersRequestId.current) return;
      setBuyers(
        response.buyers.map((b) => ({
          ...b,
          spend: Number(b.spend),
          orders: Number(b.orders),
          lastActive: b.lastActive || "",
        })),
      );
      setBuyerTotalCount(response.totalCount);
      setBuyerPageState(response.page);
    } catch (error) {
      if (requestId === buyersRequestId.current)
        setActionError(
          error instanceof Error ? error.message : t("unableLoadBuyers"),
        );
    } finally {
      if (requestId === buyersRequestId.current) setBuyersLoading(false);
    }
  }

  useEffect(() => {
    if (section !== "buyers") return;
    const timer = window.setTimeout(
      () => void loadBuyers(buyerPage),
      buyerSearch ? 350 : 0,
    );
    return () => {
      window.clearTimeout(timer);
      buyersRequestId.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, buyerSearch, buyerStatus, buyerPage]);

  async function loadCatalog(page = catalogPage) {
    const requestId = ++catalogRequestId.current;
    catalogAbortController.current?.abort();
    const controller = new AbortController();
    catalogAbortController.current = controller;
    setCatalogLoading(true);
    setCatalogError("");
    try {
      const response = await listAdminProducts(
        {
          page,
          search: catalogSearch.trim() || undefined,
          category: catalogCategory || undefined,
          inStock: catalogStock,
          activity: catalogActivity,
        },
        controller.signal,
      );
      if (requestId !== catalogRequestId.current) return;
      setCatalogProducts(response.items);
      setCatalogTotalCount(response.totalCount);
      setCatalogPageState(response.page);
    } catch (error) {
      if (isAbortError(error, controller.signal)) return;
      if (requestId === catalogRequestId.current)
        setCatalogError(catalogErrorMessage(error, t("unableLoad")));
    } finally {
      if (requestId === catalogRequestId.current) setCatalogLoading(false);
      if (catalogAbortController.current === controller)
        catalogAbortController.current = null;
    }
  }

  useEffect(() => {
    if (section !== "catalog") return;
    const timer = window.setTimeout(
      () => void loadCatalog(catalogPage),
      catalogSearch ? 350 : 0,
    );
    return () => {
      window.clearTimeout(timer);
      catalogRequestId.current += 1;
      catalogAbortController.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    section,
    catalogSearch,
    catalogCategory,
    catalogStock,
    catalogActivity,
    catalogPage,
  ]);

  async function loadCategories() {
    const requestId = ++categoriesRequestId.current;
    setCategoriesLoading(true);
    try {
      const rows = await listCategories();
      if (requestId !== categoriesRequestId.current) return;
      setCategories(rows);
      const firstActive = rows.find((category) => category.active)?.name ?? "";
      setNewProduct((product) => ({
        ...product,
        category: product.category || firstActive,
      }));
    } catch (error) {
      if (requestId === categoriesRequestId.current)
        setCatalogError(
          error instanceof Error ? error.message : t("unableLoad"),
        );
    } finally {
      if (requestId === categoriesRequestId.current)
        setCategoriesLoading(false);
    }
  }

  useEffect(() => {
    if (section !== "catalog") return;
    void loadCategories();
    return () => {
      categoriesRequestId.current += 1;
    };
  }, [section]);

  useEffect(() => {
    return () => {
      pendingPreviews.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [pendingPreviews]);

  useEffect(
    () => () => {
      uploadController.current?.abort();
      detailController.current?.abort();
      enhancementController.current?.abort();
      catalogAbortController.current?.abort();
    },
    [],
  );

  useEffect(() => {
    if (!showAddProduct || !newProduct.sku.trim()) {
      setSkuAvailable(null);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await checkSkuAvailability(
          newProduct.sku.trim(),
          controller.signal,
        );
        setSkuAvailable(response.available);
      } catch (error) {
        if (!isAbortError(error, controller.signal)) setSkuAvailable(null);
      }
    }, 350);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [showAddProduct, newProduct.sku]);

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
      setOrders(response.items || (response as any).orders || []);
      setOrderTotalCount(response.totalCount ?? (response as any).total_count ?? 0);
      setOrderPage(response.page || 1);
    } catch (error) {
      if (requestId === ordersRequestId.current)
        setActionError(
          error instanceof Error ? error.message : t("unableLoad"),
        );
    } finally {
      if (requestId === ordersRequestId.current) setOrdersLoading(false);
    }
  }

  useEffect(() => {
    if (section !== "orders") return;
    const timer = setTimeout(
      () => void loadOrders(orderPage),
      orderSearch ? 350 : 0,
    );
    return () => {
      clearTimeout(timer);
      ordersRequestId.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, orderStatusFilter, orderSearch, orderPage]);

  async function applyBuyerStatus(
    id: number,
    status: "active" | "suspended" | "disabled" | "rejected",
    reason?: string,
  ) {
    if (buyerActionId !== null) return;
    setBuyerActionId(id);
    try {
      setActionError("");
      await updateBuyerStatus(id, status, reason);
      await loadBuyers();
      await onPortalRefresh();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : t("unableUpdateBuyer"),
      );
    } finally {
      setBuyerActionId(null);
    }
  }

  function requestBuyerStatus(
    id: number,
    status: "active" | "suspended" | "disabled" | "rejected",
    business: string,
    currentStatus = "",
  ) {
    const reapprovingRejectedBuyer = status === "active" && currentStatus === "rejected";
    if (status === "active" && !reapprovingRejectedBuyer) {
      void applyBuyerStatus(id, status);
      return;
    }
    setStatusReason("");
    setStatusRequest({ id, status, business });
  }

  async function confirmBuyerStatus(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!statusRequest || !statusReason.trim()) return;
    const request = statusRequest;
    setStatusRequest(null);
    await applyBuyerStatus(request.id, request.status, statusReason.trim());
    setStatusReason("");
  }

  async function handleAddProduct(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (newProductId !== null || imageUploading) return;
    const errors = validateProductForm(newProduct);
    setProductFormErrors(errors);
    if (Object.keys(errors).length || skuAvailable === false) return;
    setProductSaving(true);
    try {
      setCatalogError("");
      const response = await upsertProduct({
        ...newProduct,
        price: Number(newProduct.price),
        stock: newProduct.stock.trim() ? Number(newProduct.stock) : 0,
        image_urls: newProduct.image_urls,
        staged_upload_ids: stagedUploads.map((upload) => upload.id),
        localized: newProduct.localized ?? undefined,
      });
      setStagedUploads([]);
      setNewProductId(response.product.id);
      setImageEnhancements(response.product.imageAssets);
      setSelectedEnhancementIds(
        response.product.imageAssets.map((image) => image.imageId),
      );
      await onPortalRefresh();
    } catch (error) {
      setCatalogError(catalogErrorMessage(error, t("unableSaveProduct")));
    } finally {
      setProductSaving(false);
    }
  }

  function validateProductForm(
    form: Pick<
      ProductFormState,
      "sku" | "name" | "category" | "pack" | "price" | "stock"
    >,
  ): ProductFormErrors {
    const errors: ProductFormErrors = {};
    if (!form.sku.trim()) errors.sku = t("skuRequired");
    if (!form.name.trim()) errors.name = t("productNameRequired");
    if (!form.category.trim()) errors.category = t("categoryRequired");
    if (
      !form.price.trim() ||
      !Number.isFinite(Number(form.price)) ||
      Number(form.price) <= 0
    )
      errors.price = t("positivePriceRequired");
    if (
      form.stock.trim() &&
      (!Number.isInteger(Number(form.stock)) || Number(form.stock) < 0)
    )
      errors.stock = t("validStockRequired");
    return errors;
  }

  function clearPendingPreviews() {
    pendingPreviews.forEach((url) => URL.revokeObjectURL(url));
    setPendingPreviews([]);
  }

  async function releaseStaged(ids = stagedUploads.map((upload) => upload.id)) {
    if (!ids.length) return;
    try {
      await releaseProductUploads(ids);
    } catch {
      /* Expiry cleanup remains the durable fallback. */
    }
    setStagedUploads((current) =>
      current.filter((upload) => !ids.includes(upload.id)),
    );
  }

  function removeStagedImage(url: string) {
    const upload = stagedUploads.find((item) => item.url === url);
    if (upload) void releaseStaged([upload.id]);
  }

  function closeEditProduct() {
    if (productSaving) return;
    reopenProductIdAfterEdit.current = null;
    uploadController.current?.abort();
    detailController.current?.abort();
    enhancementController.current?.abort();
    dialogGeneration.current += 1;
    setImageUploading(false);
    setProductDetailLoading(false);
    void releaseStaged();
    setEditingProduct(null);
    clearPendingPreviews();
    setImageEnhancements([]);
    setSelectedEnhancementIds([]);
    setEnhancementAction(false);
    setProductFormErrors({});
    setProductFormDirty(false);
  }

  function closeAddProduct() {
    if (productSaving) return;
    const shouldRefreshCatalog = newProductId !== null;
    uploadController.current?.abort();
    enhancementController.current?.abort();
    dialogGeneration.current += 1;
    setImageUploading(false);
    void releaseStaged();
    setShowAddProduct(false);
    setNewProductId(null);
    setImageEnhancements([]);
    setSelectedEnhancementIds([]);
    setEnhancementAction(false);
    clearPendingPreviews();
    setProductFormErrors({});
    setSkuAvailable(null);
    setProductFormDirty(false);
    setNewProduct({
      sku: "",
      name: "",
      description: "",
      category: categories.find((category) => category.active)?.name ?? "",
      pack: "",
      price: "",
      stock: "",
      show_stock_to_buyers: false,
      image_urls: [],
      localized: {},
    });
    if (shouldRefreshCatalog) void loadCatalog(1);
  }

  function requestCloseProduct(kind: "add" | "edit") {
    if (productSaving || imageUploading) return;
    if (productFormDirty) {
      setProductCloseRequest(kind);
      return;
    }
    if (kind === "add") closeAddProduct();
    else closeEditProduct();
  }

  async function handleImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;
    if (
      newProduct.image_urls.length + pendingPreviews.length + files.length >
      12
    ) {
      setProductFormErrors((errors) => ({
        ...errors,
        images: t("tooManyProductImages"),
      }));
      return;
    }
    if (files.some((file) => file.size > 5 * 1024 * 1024)) {
      setProductFormErrors((errors) => ({
        ...errors,
        images: t("imageTooLarge"),
      }));
      return;
    }
    if (
      files.some((file) => !file.type.match(/^image\/(jpeg|png|webp|avif)$/))
    ) {
      setProductFormErrors((errors) => ({
        ...errors,
        images: t("invalidImageType"),
      }));
      return;
    }
    const blobs = files.map((file) => URL.createObjectURL(file));
    const generation = dialogGeneration.current;
    const controller = new AbortController();
    setPendingPreviews((prev) => [...prev, ...blobs]);
    try {
      setCatalogError("");
      setProductFormErrors((errors) => ({ ...errors, images: undefined }));
      setImageUploading(true);
      uploadController.current = controller;
      const response = await uploadMediaFiles(files, controller.signal);
      if (generation !== dialogGeneration.current) {
        return;
      }
      setPendingPreviews((prev) =>
        prev.filter((blob) => !blobs.includes(blob)),
      );
      blobs.forEach((url) => URL.revokeObjectURL(url));
      setNewProduct((product) => ({
        ...product,
        image_urls: [
          ...product.image_urls,
          ...response.items.map((item) => item.publicUrl),
        ],
      }));
    } catch (error) {
      setPendingPreviews((prev) =>
        prev.filter((blob) => !blobs.includes(blob)),
      );
      blobs.forEach((url) => URL.revokeObjectURL(url));
      if (!isAbortError(error, controller.signal))
        setProductFormErrors((errors) => ({
          ...errors,
          images: catalogErrorMessage(error, t("unableSaveProduct")),
        }));
    } finally {
      if (generation === dialogGeneration.current) {
        setImageUploading(false);
        if (uploadController.current === controller)
          uploadController.current = null;
      }
      e.target.value = "";
    }
  }

  async function handleCreateCategory(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = newCategoryName.trim();
    if (!name) return;
    if (categorySaving) return;
    setCategorySaving(true);
    try {
      await createCategory(name, Object.fromEntries(Object.entries(newCategoryLocalized).filter(([, value]) => value.trim())) as Record<Language, string>);
      setNewCategoryName("");
      setNewCategoryLocalized({ en: "", si: "", ta: "" });
      await loadCategories();
    } catch (error) {
      setCatalogError(
        error instanceof Error ? error.message : t("unableSaveCategory"),
      );
    } finally {
      setCategorySaving(false);
    }
  }

  async function loadImageEnhancements(
    productId: number,
    signal?: AbortSignal,
    generation = dialogGeneration.current,
  ) {
    if (generation !== dialogGeneration.current) return;
    const requestId = ++enhancementStatusRequestId.current;
    const controller = signal ? null : new AbortController();
    if (controller) {
      enhancementController.current?.abort();
      enhancementController.current = controller;
    }
    /* Only show the loading indicator on the first load (no existing data).
       Background polling refreshes update silently so the trigger button
       stays clickable — fixes the "first click ignored" race. */
    const isFirstLoad = imageEnhancements.length === 0;
    if (isFirstLoad) setEnhancementLoading(true);
    try {
      const response = await getImageEnhancements(
        productId,
        signal ?? controller?.signal,
      );
      if (
        generation !== dialogGeneration.current ||
        requestId !== enhancementStatusRequestId.current
      )
        return;
      setImageEnhancements(response.items);
    } catch (error) {
      if (
        !isAbortError(error) &&
        generation === dialogGeneration.current &&
        requestId === enhancementStatusRequestId.current
      )
        setCatalogError(
          error instanceof Error
            ? error.message
            : t("unableLoadImageEnhancements"),
        );
    } finally {
      if (
        generation === dialogGeneration.current &&
        requestId === enhancementStatusRequestId.current
      )
        setEnhancementLoading(false);
      if (controller && enhancementController.current === controller)
        enhancementController.current = null;
    }
  }

  async function requestImageEnhancements(
    force = false,
    imageIds = selectedEnhancementIds,
  ) {
    const productId = newProductId ?? editingProduct?.id;
    if (!productId || enhancementActionRef.current || imageIds.length === 0)
      return;
    const generation = dialogGeneration.current;
    enhancementStatusRequestId.current += 1;
    enhancementController.current?.abort();
    setEnhancementLoading(false);
    enhancementActionRef.current = true;
    setEnhancementAction(true);
    try {
      setCatalogError("");
      const response = await queueImageEnhancements(productId, {
        force,
        image_ids: imageIds,
      });
      if (generation === dialogGeneration.current)
        setImageEnhancements(response.items);
    } catch (error) {
      if (generation === dialogGeneration.current)
        setCatalogError(
          error instanceof Error
            ? error.message
            : t("unableQueueImageEnhancements"),
        );
    } finally {
      enhancementActionRef.current = false;
      if (generation === dialogGeneration.current) setEnhancementAction(false);
    }
  }

  async function reviewEnhancements(
    decision: "approve" | "reject",
    imageIds: number[],
  ) {
    const productId = newProductId ?? editingProduct?.id;
    if (!productId || enhancementReviewAction || imageIds.length === 0) return;
    const generation = dialogGeneration.current;
    setEnhancementReviewAction(true);
    try {
      setCatalogError("");
      const assetsById = new Map(
        imageEnhancements.map((item) => [item.imageId, item]),
      );
      const selectedAssets = imageIds
        .map((imageId) => assetsById.get(imageId))
        .filter((item): item is ProductImageAsset => Boolean(item));
      const hasStableReviewIdentity =
        selectedAssets.length === imageIds.length &&
        selectedAssets.every(
          (item) =>
            Number.isInteger(item.generation) &&
            Number.isInteger(item.jobId) &&
            (item.jobId ?? 0) > 0,
        );
      const expected = hasStableReviewIdentity
        ? {
            generation_by_image_id: Object.fromEntries(
              selectedAssets.map((item) => [item.imageId, item.generation as number]),
            ),
            job_id_by_image_id: Object.fromEntries(
              selectedAssets.map((item) => [item.imageId, item.jobId as number]),
            ),
          }
        : undefined;
      const response = await reviewImageEnhancements(
        productId,
        imageIds,
        decision,
        expected,
      );
      if (generation === dialogGeneration.current)
        setImageEnhancements(response.items);
      await onPortalRefresh();
    } catch (error) {
      if (generation === dialogGeneration.current)
        setCatalogError(
          error instanceof Error
            ? error.message
            : t("unableReviewImageEnhancements"),
        );
    } finally {
      if (generation === dialogGeneration.current)
        setEnhancementReviewAction(false);
    }
  }

  function normalizeProductImages(
    product: { image?: string | null; images?: string[] },
    detail?: { image?: string | null; images?: string[] },
  ) {
    return Array.from(
      new Set(
        [
          ...(detail?.images ?? []),
          detail?.image,
          ...(product.images ?? []),
          product.image,
        ].filter((url): url is string => Boolean(url)),
      ),
    );
  }

  async function openEditProduct(product: AdminProductDetail) {
    detailController.current?.abort();
    const generation = ++dialogGeneration.current;
    const controller = new AbortController();
    detailController.current = controller;
    setCatalogError("");
    setProductFormDirty(false);
    setProductDetailLoading(true);
    setEditingProduct({
      ...product,
      description: product.description ?? "",
      price: String(product.price),
      stock: String(product.stock),
      show_stock_to_buyers: product.show_stock_to_buyers ?? product.showStockToBuyers ?? false,
      active: product.active ?? true,
      images:
        product.imageAssets?.map((image) => image.originalUrl) ??
        normalizeProductImages(product),
    });
    setImageEnhancements(product.imageAssets ?? []);
    setSelectedEnhancementIds(
      (product.imageAssets ?? []).map((image) => image.imageId),
    );
    try {
      const detail = await getProductDetail(product.id, controller.signal);
      if (generation !== dialogGeneration.current) return;
      setEditingProduct((current) =>
        current?.id === product.id
          ? {
              ...current,
              ...detail,
              description: detail.description ?? current.description ?? "",
              sku: detail.sku ?? current.sku,
              price: String(detail.price),
              stock: String(detail.stock),
              show_stock_to_buyers: detail.show_stock_to_buyers ?? detail.showStockToBuyers ?? current.show_stock_to_buyers ?? false,
              images:
                detail.imageAssets?.map((image) => image.originalUrl) ??
                normalizeProductImages(current, detail),
            }
          : current,
      );
      if (detail.imageAssets) {
        setImageEnhancements(detail.imageAssets);
        setSelectedEnhancementIds(
          detail.imageAssets.map((image) => image.imageId),
        );
      }
    } catch (error) {
      if (!isAbortError(error) && generation === dialogGeneration.current)
        setCatalogError(
          error instanceof Error ? error.message : t("unableLoadProductImages"),
        );
    } finally {
      if (generation === dialogGeneration.current)
        setProductDetailLoading(false);
    }
    await loadImageEnhancements(product.id, controller.signal, generation);
    if (detailController.current === controller)
      detailController.current = null;
  }

  const hasSelectedActiveEnhancements = imageEnhancements.some(
    (item) =>
      selectedEnhancementIds.includes(item.imageId) &&
      (item.status === "queued" ||
        (item.status === "processing" && !item.stale)),
  );

  useEffect(() => {
    const productId = newProductId ?? editingProduct?.id;
    if (!productId || !hasSelectedActiveEnhancements) return;
    const generation = dialogGeneration.current;
    const timer = window.setInterval(() => {
      void loadImageEnhancements(productId, undefined, generation);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [newProductId, editingProduct?.id, hasSelectedActiveEnhancements]);

  function enhancementStatusLabel(
    status: ProductImageAsset["status"],
    stale = false,
  ) {
    if (stale) return t("enhancementStalled");
    const labels: Record<ProductImageAsset["status"], string> = {
      not_started: t("enhancementNotStarted"),
      queued: t("enhancementQueued"),
      processing: t("enhancementProcessing"),
      pending_approval: t("enhancementPendingApproval"),
      approved: t("enhancementApproved"),
      rejected: t("enhancementRejected"),
      failed: t("enhancementFailed"),
      paused: t("enhancementPaused"),
    };
    return labels[status];
  }

  function enhancementProgressState(item: ProductImageAsset) {
    if (item.stale) return null;
    if (item.status === "queued")
      return { step: 1, label: t("enhancementPreparing") };
    if (item.status === "processing")
      return { step: 2, label: t("enhancementGenerating") };
    return null;
  }

  function renderEnhancementProgress(item: ProductImageAsset) {
    const progress = enhancementProgressState(item);
    if (!progress) return null;
    const stepLabel = t("enhancementStep", { step: progress.step });
    return (
      <div
        className="relative grid content-center gap-3.5 w-full min-h-full p-5 py-3.5 border border-border rounded-xl bg-gradient-to-br from-white via-surface-subtle to-slate-100 text-ink overflow-hidden"
        role="status"
        aria-live="polite"
        data-step={progress.step}
      >
        <div className="grid gap-1.5 text-center relative z-10">
          <strong className="text-[11px] leading-[1.35] tracking-[0.2px] animate-enhancement-text-fade">
            {progress.label}
          </strong>
          <span className="text-ink-muted text-[9px] font-bold tracking-[0.4px] uppercase">
            {stepLabel}
          </span>
        </div>
        <div
          className="relative h-1.5 overflow-hidden rounded-full bg-slate-200/70 z-10 shadow-inner"
          role="progressbar"
          aria-label={t("enhancementLiveProgress")}
          aria-valuetext={`${progress.label}. ${stepLabel}`}
        >
          <span
            className={`block size-full rounded-inherit bg-[linear-gradient(90deg,var(--color-brand),#ff6a64,#e03860,var(--color-brand))] bg-[length:300%_100%] ${
              progress.step === 1
                ? "animate-[enhancementWave_2.8s_ease-in-out_infinite]"
                : "animate-[enhancementWave_1.8s_ease-in-out_infinite]"
            }`}
          />
        </div>
        <div className="flex justify-center gap-1.5 z-10" aria-hidden="true">
          {[1, 2, 3].map((step) => (
            <span
              key={step}
              className={`size-2 rounded-full transition-[transform,box-shadow,opacity] duration-350 ${
                step <= progress.step
                  ? "bg-brand scale-130 shadow-[0_0_8px_rgba(237,28,36,0.4)] animate-enhancement-step-pulse"
                  : "bg-border-dark"
              }`}
            />
          ))}
        </div>
      </div>
    );
  }

  function renderEnhancementPanel() {
    const pendingItems = imageEnhancements.filter(
      (item) => item.status === "pending_approval" && item.candidateUrl,
    );
    const failedItems = imageEnhancements.filter(
      (item) =>
        item.status === "failed" || item.status === "paused" || item.stale,
    );
    const runnableItems = imageEnhancements.filter(
      (item) =>
        selectedEnhancementIds.includes(item.imageId) &&
        !["queued", "processing", "pending_approval"].includes(item.status),
    );
    const requiresForce = runnableItems.some(
      (item) => item.status !== "not_started" && item.status !== "rejected",
    );
    const toggleImage = (imageId: number, checked: boolean) =>
      setSelectedEnhancementIds((current) =>
        checked
          ? Array.from(new Set([...current, imageId]))
          : current.filter((id) => id !== imageId),
      );

    return (
      <section
        className="p-4 rounded-2xl border border-purple-200 bg-purple-50/50 space-y-4"
        aria-live="polite"
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <b className="block text-xs font-bold text-purple-950">
              {t("imageEnhancement")}
            </b>
            <small className="block text-[11px] text-purple-700 leading-tight">
              {t("manualImageEnhancementDesc")}
            </small>
            <small className="mt-1 block text-[11px] font-semibold text-purple-800">
              {t("enhancementQueueNotificationMessage")}
            </small>
          </div>
          <IconButton
            className="size-11 rounded-xl bg-purple-600 hover:bg-purple-700 text-white grid place-items-center cursor-pointer transition-colors disabled:opacity-50"
            type="button"
            label={t("enhanceSelectedImages")}
            tooltip={t("enhanceTriggerTooltip")}
            icon={<Sparkles size={17} strokeWidth={2.2} />}
            pending={enhancementAction}
            pendingLabel={t("queueingEnhancement")}
            disabled={
              enhancementLoading ||
              enhancementAction ||
              runnableItems.length === 0
            }
            data-processing={enhancementAction ? "true" : undefined}
            onClick={() =>
              void requestImageEnhancements(
                requiresForce,
                runnableItems.map((item) => item.imageId),
              )
            }
          />
        </div>
        {enhancementLoading ? (
          <div className="text-xs text-purple-700 italic">
            {t("loadingImageEnhancements")}
          </div>
        ) : imageEnhancements.length === 0 ? (
          <div className="text-xs text-purple-700">
            {t("enhancementNotStarted")}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {imageEnhancements.map((item) => {
              const selectionDisabled =
                ["queued", "pending_approval"].includes(item.status) ||
                (item.status === "processing" && !item.stale);
              return (
                <article
                  key={item.imageId}
                  className="p-3 rounded-xl border border-purple-100 bg-white shadow-2xs space-y-2.5"
                >
                  <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedEnhancementIds.includes(item.imageId)}
                      disabled={selectionDisabled}
                      onChange={(event) =>
                        toggleImage(item.imageId, event.target.checked)
                      }
                      className="rounded text-purple-600 focus:ring-purple-500"
                    />
                    {t("productImageNumber", { number: item.position + 1 })}
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <figure className="space-y-1">
                      <img
                        src={item.originalUrl}
                        alt={t("originalImage")}
                        className="aspect-square rounded-lg object-cover bg-slate-50 w-full border border-slate-200"
                        width={800}
                        height={800}
                      />
                      <figcaption className="text-[10px] font-bold text-center text-slate-400 uppercase">
                        {t("originalImage")}
                      </figcaption>
                    </figure>
                    <figure className="space-y-1">
                      {item.status === "pending_approval" &&
                      item.candidateUrl ? (
                        <img
                          src={item.candidateUrl}
                          alt={t("enhancedCandidate")}
                          className="aspect-square rounded-lg object-cover bg-slate-50 w-full border border-purple-200"
                          width={800}
                          height={800}
                        />
                      ) : item.status === "approved" && item.optimizedUrl ? (
                        <img
                          src={item.optimizedUrl}
                          alt={t("enhancedCandidate")}
                          className="aspect-square rounded-lg object-cover bg-slate-50 w-full border border-purple-200"
                          width={800}
                          height={800}
                        />
                      ) : (
                        (renderEnhancementProgress(item) ?? (
                          <div className="aspect-square rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center p-2 text-center text-[11px] font-semibold text-slate-500">
                            {enhancementStatusLabel(item.status, item.stale)}
                          </div>
                        ))
                      )}
                      <figcaption className="text-[10px] font-bold text-center text-purple-700 uppercase">
                        {t("enhancedCandidate")}
                      </figcaption>
                    </figure>
                  </div>
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                    {enhancementStatusLabel(item.status, item.stale)}
                  </span>
                  {item.lastError && (
                    <small className="block text-[11px] font-semibold text-red-600">
                      {item.lastError}
                    </small>
                  )}
                  {item.status === "pending_approval" && (
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        className="flex-1 min-h-11 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-600"
                        disabled={enhancementReviewAction}
                        onClick={() =>
                          void reviewEnhancements("approve", [item.imageId])
                        }
                      >
                        {t("approveEnhancedImage")}
                      </button>
                      <button
                        type="button"
                        className="flex-1 min-h-11 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                        disabled={enhancementReviewAction}
                        onClick={() =>
                          void reviewEnhancements("reject", [item.imageId])
                        }
                      >
                        {t("rejectEnhancedImage")}
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
        {pendingItems.length > 0 && (
          <div className="flex items-center gap-2.5 pt-1">
            <button
              type="button"
              className="min-h-11 px-3.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-600"
              disabled={enhancementReviewAction}
              onClick={() =>
                void reviewEnhancements(
                  "approve",
                  pendingItems.map((item) => item.imageId),
                )
              }
            >
              {t("approveAllEnhancedImages")}
            </button>
            <button
              type="button"
              className="min-h-11 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              disabled={enhancementReviewAction}
              onClick={() =>
                void reviewEnhancements(
                  "reject",
                  pendingItems.map((item) => item.imageId),
                )
              }
            >
              {t("rejectAllEnhancedImages")}
            </button>
          </div>
        )}
        {failedItems.length > 0 && (
          <button
            onMouseEnter={() => void adminSectionPreload.overview()}
            onFocus={() => void adminSectionPreload.overview()}
            type="button"
            className="text-xs font-bold text-purple-700 hover:underline border-0 bg-transparent cursor-pointer"
            onClick={() =>
              void requestImageEnhancements(
                true,
                failedItems.map((item) => item.imageId),
              )
            }
            disabled={enhancementAction}
          >
            {t("retryEnhancements")}
          </button>
        )}
      </section>
    );
  }

  async function handleSaveEditProduct(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editingProduct || imageUploading || productDetailLoading) return;
    const errors = validateProductForm(editingProduct);
    setProductFormErrors(errors);
    if (Object.keys(errors).length) return;
    setProductSaving(true);
    try {
      setCatalogError("");
      const stagedUrls = new Set(stagedUploads.map((upload) => upload.url));
      await patchProduct(editingProduct.id, {
        name: editingProduct.name,
        description: editingProduct.description ?? "",
        category: editingProduct.category,
        pack: editingProduct.pack,
        price: Number(editingProduct.price),
        stock: editingProduct.stock.trim() ? Number(editingProduct.stock) : 0,
        show_stock_to_buyers: editingProduct.show_stock_to_buyers,
        image_urls: editingProduct.images.filter((url) => !stagedUrls.has(url)),
        staged_upload_ids: stagedUploads.map((upload) => upload.id),
        expected_updated_at: editingProduct.updatedAt,
        localized: editingProduct.localized ?? undefined,
      });
      setStagedUploads([]);
      setEditingProduct(null);
      await loadCatalog(catalogPage);
      await onPortalRefresh();
      const productIdToReopen = reopenProductIdAfterEdit.current;
      reopenProductIdAfterEdit.current = null;
      if (productIdToReopen !== null) {
        setSelectedProductId(productIdToReopen);
        updateQuery({ productId: productIdToReopen });
      }
    } catch (error) {
      setCatalogError(catalogErrorMessage(error, t("unableSaveProduct")));
    } finally {
      setProductSaving(false);
    }
  }

  async function handleEditImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    if (!editingProduct) return;
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;
    if (editingProduct.images.length + files.length > 12) {
      setProductFormErrors((errors) => ({
        ...errors,
        images: t("tooManyProductImages"),
      }));
      return;
    }
    if (files.some((file) => file.size > 5 * 1024 * 1024)) {
      setProductFormErrors((errors) => ({
        ...errors,
        images: t("imageTooLarge"),
      }));
      return;
    }
    if (
      files.some((file) => !file.type.match(/^image\/(jpeg|png|webp|avif)$/))
    ) {
      setProductFormErrors((errors) => ({
        ...errors,
        images: t("invalidImageType"),
      }));
      return;
    }
    const blobs = files.map((file) => URL.createObjectURL(file));
    const generation = dialogGeneration.current;
    const controller = new AbortController();
    setPendingPreviews((prev) => [...prev, ...blobs]);
    try {
      setCatalogError("");
      setProductFormErrors((errors) => ({ ...errors, images: undefined }));
      setImageUploading(true);
      uploadController.current = controller;
      const response = await uploadMediaFiles(files, controller.signal);
      if (generation !== dialogGeneration.current) {
        return;
      }
      setPendingPreviews((prev) =>
        prev.filter((blob) => !blobs.includes(blob)),
      );
      blobs.forEach((url) => URL.revokeObjectURL(url));
      setEditingProduct((product) =>
        product
          ? {
              ...product,
              images: [
                ...product.images,
                ...response.items.map((item) => item.publicUrl),
              ],
            }
          : null,
      );
    } catch (error) {
      setPendingPreviews((prev) =>
        prev.filter((blob) => !blobs.includes(blob)),
      );
      blobs.forEach((url) => URL.revokeObjectURL(url));
      if (!isAbortError(error, controller.signal))
        setProductFormErrors((errors) => ({
          ...errors,
          images: catalogErrorMessage(error, t("unableSaveProduct")),
        }));
    } finally {
      if (generation === dialogGeneration.current) {
        setImageUploading(false);
        if (uploadController.current === controller)
          uploadController.current = null;
      }
      e.target.value = "";
    }
  }

  async function confirmProductStatus(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !productStatusRequest ||
      (!productStatusRequest.active && !productStatusReason.trim())
    )
      return;
    setProductStatusSaving(true);
    setCatalogError("");
    try {
      await updateProductStatus(
        productStatusRequest.product.id,
        productStatusRequest.active,
        productStatusReason.trim() || undefined,
      );
      setProductStatusRequest(null);
      setProductStatusReason("");
      await loadCatalog(catalogPage);
      await onPortalRefresh();
    } catch (error) {
      setCatalogError(catalogErrorMessage(error, t("unableSaveProduct")));
    } finally {
      setProductStatusSaving(false);
    }
  }

  async function toggleCategory(category: ProductCategory) {
    if (categoryActionId !== null) return;
    setCategoryToggleRequest(category);
  }

  async function confirmCategoryToggle() {
    const category = categoryToggleRequest;
    if (!category || categoryActionId !== null) return;
    setCategoryActionId(category.id);
    try {
      await updateCategory(category.id, { active: !category.active });
      await loadCategories();
      setCategoryToggleRequest(null);
    } catch (error) {
      setCatalogError(
        error instanceof Error ? error.message : t("unableSaveCategory"),
      );
    } finally {
      setCategoryActionId(null);
    }
  }

  async function handleRenameCategory(
    category: ProductCategory,
    newName: string,
    localized: Partial<Record<Language, string>>,
  ) {
    const trimmed = newName.trim();
    if (!trimmed || trimmed === category.name || categoryActionId !== null)
      return;
    setCategoryActionId(category.id);
    try {
      await updateCategory(category.id, { name: trimmed, localized });
      await loadCategories();
      await loadCatalog(catalogPage);
    } catch (error) {
      setCatalogError(
        error instanceof Error ? error.message : t("unableSaveCategory"),
      );
      throw error;
    } finally {
      setCategoryActionId(null);
    }
  }

  const catalogCategories = categories.map((category) => category.name);

  return (
    <div className="flex min-h-dvh bg-slate-50/50">
      {navOpen && (
        <button
          type="button"
          className="fixed inset-0 bg-black/40 z-40 lg:hidden cursor-pointer backdrop-blur-xs border-0"
          onClick={onCloseNav}
          aria-label={t("closeMenu")}
        />
      )}

      {/* Sidebar Navigation */}
      <aside
        id="admin-dashboard-navigation"
                        className={`fixed lg:sticky top-0 left-0 h-dvh lg:h-[calc(100dvh-73px)] lg:top-[73px] z-40 bg-white border-r border-slate-200 flex flex-col justify-between transition-transform duration-300 overflow-hidden ${navCollapsed ? "w-16" : "w-64"} ${navOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}`}
        aria-label={t("adminConsole")}
      >
        <div
          className={`space-y-1.5 overflow-x-hidden ${navCollapsed ? "p-2" : "p-3"}`}
        >
          <div
            className={`flex items-center mb-2 border-b border-slate-100 ${navCollapsed ? "justify-center py-2" : "justify-between px-3 py-3"}`}
          >
            {!navCollapsed && (
              <span className="text-xs font-extrabold tracking-[0.14em] uppercase text-brand-dark">
                {t("adminConsole")}
              </span>
            )}
            <IconButton
              className="size-11 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-900 grid place-items-center cursor-pointer transition-colors"
              label={navCollapsed ? t("expandSidebar") : t("collapseSidebar")}
              aria-controls="admin-dashboard-navigation"
              aria-expanded={!navCollapsed}
              icon={
                navCollapsed ? (
                  <PanelLeftOpen size={18} />
                ) : (
                  <PanelLeftClose size={18} />
                )
              }
              onClick={onToggleNavCollapsed}
            />
          </div>

          <button
            onMouseEnter={() => void adminSectionPreload.orders()}
            onFocus={() => void adminSectionPreload.orders()}
            className={`flex items-center rounded-xl text-xs font-bold transition-[background-color,color,box-shadow] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
              navCollapsed
                ? "size-11 mx-auto justify-center"
                : "w-full min-h-11 gap-3 px-3 py-2.5"
            } ${section === "overview" ? "bg-brand text-white shadow-xs font-extrabold" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}
            aria-current={section === "overview" ? "page" : undefined}
            aria-label={navCollapsed ? t("overview") : undefined}
            onClick={() => {
              setSection("overview");
              onCloseNav();
            }}
            title={navCollapsed ? t("overview") : undefined}
          >
            <BarChart3 size={17} aria-hidden="true" className="shrink-0" />
            {!navCollapsed && <span>{t("overview")}</span>}
          </button>

          <button
            onMouseEnter={() => void adminSectionPreload.buyers()}
            onFocus={() => void adminSectionPreload.buyers()}
            className={`flex items-center rounded-xl text-xs font-bold transition-[background-color,color,box-shadow] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
              navCollapsed
                ? "size-11 mx-auto justify-center"
                : "w-full min-h-11 gap-3 px-3 py-2.5"
            } ${section === "orders" ? "bg-brand text-white shadow-xs font-extrabold" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}
            aria-current={section === "orders" ? "page" : undefined}
            aria-label={navCollapsed ? t("orderManagement") : undefined}
            onClick={() => {
              setSection("orders");
              onCloseNav();
            }}
            title={navCollapsed ? t("orderManagement") : undefined}
          >
            <ClipboardList size={17} aria-hidden="true" className="shrink-0" />
            {!navCollapsed && <span>{t("orderManagement")}</span>}
          </button>

          <button
            onMouseEnter={() => void adminSectionPreload.catalog()}
            onFocus={() => void adminSectionPreload.catalog()}
            className={`flex items-center rounded-xl text-xs font-bold transition-[background-color,color,box-shadow] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
              navCollapsed
                ? "size-11 mx-auto justify-center"
                : "w-full min-h-11 gap-3 px-3 py-2.5"
            } ${section === "buyers" ? "bg-brand text-white shadow-xs font-extrabold" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}
            aria-current={section === "buyers" ? "page" : undefined}
            aria-label={navCollapsed ? t("buyerManagement") : undefined}
            onClick={() => {
              setSection("buyers");
              onCloseNav();
            }}
            title={navCollapsed ? t("buyerManagement") : undefined}
          >
            <Users size={17} aria-hidden="true" className="shrink-0" />
            {!navCollapsed && <span>{t("buyerManagement")}</span>}
          </button>

          <button
            onMouseEnter={() => void adminSectionPreload.media()}
            onFocus={() => void adminSectionPreload.media()}
            className={`flex items-center rounded-xl text-xs font-bold transition-[background-color,color,box-shadow] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
              navCollapsed
                ? "size-11 mx-auto justify-center"
                : "w-full min-h-11 gap-3 px-3 py-2.5"
            } ${section === "catalog" ? "bg-brand text-white shadow-xs font-extrabold" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}
            aria-current={section === "catalog" ? "page" : undefined}
            aria-label={navCollapsed ? t("catalog") : undefined}
            onClick={() => {
              setSection("catalog");
              onCloseNav();
            }}
            title={navCollapsed ? t("catalog") : undefined}
          >
            <Store size={17} aria-hidden="true" className="shrink-0" />
            {!navCollapsed && <span>{t("catalog")}</span>}
          </button>

          <button
            onMouseEnter={() => void adminSectionPreload["business-content"]()}
            onFocus={() => void adminSectionPreload["business-content"]()}
            className={`flex items-center rounded-xl text-xs font-bold transition-[background-color,color,box-shadow] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
              navCollapsed
                ? "size-11 mx-auto justify-center"
                : "w-full min-h-11 gap-3 px-3 py-2.5"
            } ${section === "media" ? "bg-brand text-white shadow-xs font-extrabold" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}
            aria-current={section === "media" ? "page" : undefined}
            aria-label={navCollapsed ? t("mediaGallery") : undefined}
            onClick={() => {
              setSection("media");
              onCloseNav();
            }}
            title={navCollapsed ? t("mediaGallery") : undefined}
          >
            <Images size={17} aria-hidden="true" className="shrink-0" />
            {!navCollapsed && <span>{t("mediaGallery")}</span>}
          </button>

          <button
            onMouseEnter={() => void adminSectionPreload.manual()}
            onFocus={() => void adminSectionPreload.manual()}
            className={`flex items-center rounded-xl text-xs font-bold transition-[background-color,color,box-shadow] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
              navCollapsed
                ? "size-11 mx-auto justify-center"
                : "w-full min-h-11 gap-3 px-3 py-2.5"
            } ${section === "business-content" ? "bg-brand text-white shadow-xs font-extrabold" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}
            aria-current={section === "business-content" ? "page" : undefined}
            aria-label={navCollapsed ? t("businessContent") : undefined}
            onClick={() => {
              setSection("business-content");
              onCloseNav();
            }}
            title={navCollapsed ? t("businessContent") : undefined}
          >
            <Truck size={17} aria-hidden="true" className="shrink-0" />
            {!navCollapsed && <span>{t("businessContent")}</span>}
          </button>

          <button
            data-testid="admin-manual-nav"
            className={`flex items-center rounded-xl text-xs font-bold transition-[background-color,color,box-shadow] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
              navCollapsed
                ? "size-11 mx-auto justify-center"
                : "w-full min-h-11 gap-3 px-3 py-2.5"
            } ${section === "manual" ? "bg-brand text-white shadow-xs font-extrabold" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}
            aria-current={section === "manual" ? "page" : undefined}
            aria-label={navCollapsed ? t("adminUserManual") : undefined}
            onClick={() => {
              setSection("manual");
              onCloseNav();
            }}
            title={navCollapsed ? t("adminUserManual") : undefined}
          >
            <BookOpen size={17} aria-hidden="true" className="shrink-0" />
            {!navCollapsed && <span>{t("adminUserManual")}</span>}
          </button>
        </div>

        <div
          className={`border-t border-slate-100 flex items-center bg-slate-50/50 ${navCollapsed ? "p-2 justify-center" : "p-3 gap-2.5"}`}
        >
          <span className="size-8 rounded-full bg-brand-soft text-brand font-bold text-xs grid place-items-center shrink-0">
            SA
          </span>
          {!navCollapsed && (
            <div className="flex-1 min-w-0">
              <b className="block text-xs font-bold text-ink truncate">
                {t("systemAdmin")}
              </b>
              <small className="block text-[10px] text-slate-500 truncate">
                {t("administrator")}
              </small>
            </div>
          )}
          {!navCollapsed && (
            <ShieldCheck
              size={16}
              className="text-brand shrink-0"
              aria-hidden="true"
            />
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto w-full">
        <Suspense fallback={<div className="min-h-48 grid place-items-center text-sm font-semibold text-slate-500" aria-live="polite">{t("loadingPortal")}</div>}>
        {section === "overview" && (
          <OverviewSection
            portalData={portalData}
            isFetching={isFetching}
            buyerActionPending={buyerActionId !== null}
            onRefresh={onPortalRefresh}
            onBuyerStatus={requestBuyerStatus}
            onOpenBuyers={() => setSection("buyers")}
          />
        )}

        {section === "orders" && (
          <OrdersSection
            orders={orders}
            loading={ordersLoading}
            error={actionError}
            page={orderPage}
            totalCount={orderTotalCount}
            search={orderSearch}
            status={orderStatusFilter}
            onSearch={setOrderSearch}
            onStatus={setOrderStatusFilter}
            onOpenOrder={setSelectedOrderId}
            onPage={(page) => {
              setOrderPage(page);
              updateQuery({ orderPage: page });
            }}
          />
        )}

        {section === "buyers" && (
          <BuyersSection
            buyers={buyers}
            portalData={portalData}
            loading={buyersLoading}
            error={actionError}
            page={buyerPage}
            totalCount={buyerTotalCount}
            search={buyerSearch}
            status={buyerStatus}
            actionId={buyerActionId}
            onSearch={setBuyerSearch}
            onStatus={setBuyerStatus}
            onPage={(page) => {
              setBuyerPageState(page);
              updateQuery({ buyerPage: page });
            }}
            onBuyerStatus={requestBuyerStatus}
          />
        )}

        {section === "media" && <MediaSection initialAssetId={queryState.mediaAssetId} />}

        {section === "manual" && <AdminUserManual onNavigate={setSection} />}

        {section === "business-content" && <BusinessContentSection onSaved={onPortalRefresh} />}

        {section === "catalog" && (
          <>
            <CatalogSection
              products={catalogProducts}
              categories={catalogCategories}
              loading={catalogLoading}
              error={catalogError}
              page={catalogPage}
              totalCount={catalogTotalCount}
              search={catalogSearch}
              category={catalogCategory}
              inStock={catalogStock}
              activity={catalogActivity}
              onSearch={setCatalogSearch}
              onCategory={setCatalogCategory}
              onStock={setCatalogStock}
              onActivity={setCatalogActivity}
              onClearFilters={clearCatalogFilters}
              onPage={(page) => {
                setCatalogPageState(page);
                updateQuery({ catalogPage: page });
              }}
              onManageCategories={() => setShowCategories(true)}
              onAddProduct={() => {
                dialogGeneration.current += 1;
                setCatalogError("");
                setProductFormErrors({});
                setStagedUploads([]);
                setProductFormDirty(false);
                setShowAddProduct(true);
              }}
              onOpenProduct={openProductDetails}
              onEditProduct={(product) => void openEditProduct(product)}
              onStatus={(product, active) => {
                setProductStatusReason("");
                setProductStatusRequest({ product, active });
              }}
            />

            {selectedProductId !== null && (
              <ProductDetailModal
                productId={selectedProductId}
                openForReview={Boolean(queryState.reviewImageId && queryState.reviewIntent)}
                onClose={closeProductDetails}
                onEdit={(product) => {
                  reopenProductIdAfterEdit.current = product.id;
                  closeProductDetails();
                  void openEditProduct(product);
                }}
              />
            )}

            {showAddProduct && (
              <Dialog
                kicker={t("newProduct")}
                title={
                  newProductId
                    ? t("reviewImageEnhancements")
                    : t("addToCatalog")
                }
                closeLabel={imageUploading ? t("uploadInProgress") : t("close")}
                onClose={() => requestCloseProduct("add")}
              >
                <form onSubmit={handleAddProduct} className="space-y-6">
                  {catalogError && (
                    <div
                      className="p-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs"
                      role="alert"
                    >
                      {catalogError}
                    </div>
                  )}
                  <ProductFormFields
                    value={newProduct}
                    categories={categories}
                    errors={productFormErrors}
                    skuEditable
                    skuAvailable={skuAvailable}
                    disabled={newProductId !== null || productSaving}
                    imageUploading={imageUploading}
                    pendingPreviews={pendingPreviews}
                    onFieldChange={(field, value) => {
                      setProductFormDirty(true);
                      setNewProduct((product) => ({
                        ...product,
                        [field]: value,
                      }));
                      setProductFormErrors((errors) => ({
                        ...errors,
                        [field]: undefined,
                      }));
                    }}
                    onLocalizedFieldChange={(language: Language, field, value) => {
                      setProductFormDirty(true);
                      setNewProduct(product => ({
                        ...product,
                        localized: {
                          ...product.localized,
                          [language]: { ...product.localized?.[language], [field]: value },
                        },
                      }));
                    }}
                    onToggleShowStock={(show) => {
                      setProductFormDirty(true);
                      setNewProduct((product) => ({
                        ...product,
                        show_stock_to_buyers: show,
                      }));
                    }}
                    onImageUpload={(event) => {
                      setProductFormDirty(true);
                      handleImageUpload(event);
                    }}
                    onRemoveImage={(url) => {
                      setProductFormDirty(true);
                      removeStagedImage(url);
                      setNewProduct((product) => ({
                        ...product,
                        image_urls: product.image_urls.filter(
                          (image) => image !== url,
                        ),
                      }));
                    }}
                    onOpenMediaPicker={() => setPickerTarget("new")}
                  />
                  {newProductId !== null && renderEnhancementPanel()}
                  <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      className="min-h-[40px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors"
                      disabled={imageUploading || productSaving}
                      onClick={() => requestCloseProduct("add")}
                    >
                      {newProductId ? t("close") : t("cancel")}
                    </button>
                    {newProductId === null && (
                      <AsyncButton
                        type="submit"
                        className="min-h-[40px] px-5 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors flex items-center gap-1.5"
                        pending={productSaving}
                        disabled={imageUploading || skuAvailable === false}
                        pendingLabel={t("saving")}
                      >
                        <Plus size={14} aria-hidden="true" /> {t("saveProduct")}
                      </AsyncButton>
                    )}
                  </div>
                </form>
              </Dialog>
            )}
            {editingProduct && (
              <Dialog
                kicker={t("editProduct")}
                title={editingProduct.name}
                closeLabel={imageUploading ? t("uploadInProgress") : t("close")}
                onClose={() => requestCloseProduct("edit")}
              >
                <form onSubmit={handleSaveEditProduct} className="space-y-6">
                  {catalogError && (
                    <div
                      className="p-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs"
                      role="alert"
                    >
                      {catalogError}
                    </div>
                  )}
                  <ProductFormFields
                    value={{
                      ...editingProduct,
                      description: editingProduct.description ?? "",
                      image_urls: editingProduct.images,
                    }}
                    categories={categories}
                    errors={productFormErrors}
                    skuEditable={false}
                    imagesLoading={productDetailLoading}
                    imageUploading={imageUploading}
                    imageAssets={imageEnhancements}
                    pendingPreviews={pendingPreviews}
                    onFieldChange={(field: ProductFormField, value) => {
                      setProductFormDirty(true);
                      setEditingProduct((product) =>
                        product ? { ...product, [field]: value } : null,
                      );
                      setProductFormErrors((errors) => ({
                        ...errors,
                        [field]: undefined,
                      }));
                    }}
                    onLocalizedFieldChange={(language: Language, field, value) => {
                      setProductFormDirty(true);
                      setEditingProduct(product => product ? {
                        ...product,
                        localized: {
                          ...product.localized,
                          [language]: { ...product.localized?.[language], [field]: value },
                        },
                      } : null);
                    }}
                    onToggleShowStock={(show) => {
                      setProductFormDirty(true);
                      setEditingProduct((product) =>
                        product
                          ? { ...product, show_stock_to_buyers: show }
                          : null,
                      );
                    }}
                    onImageUpload={(event) => {
                      setProductFormDirty(true);
                      handleEditImageUpload(event);
                    }}
                    onRemoveImage={(url) => {
                      setProductFormDirty(true);
                      removeStagedImage(url);
                      setEditingProduct((product) =>
                        product
                          ? {
                              ...product,
                              images: product.images.filter(
                                (image) => image !== url,
                              ),
                            }
                          : null,
                      );
                    }}
                    onOpenMediaPicker={() => setPickerTarget("edit")}
                  />
                  {renderEnhancementPanel()}
                  <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
                    <button
                      type="button"
                      className="min-h-[40px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors"
                      disabled={imageUploading || productSaving}
                      onClick={() => requestCloseProduct("edit")}
                    >
                      {t("cancel")}
                    </button>
                    <AsyncButton
                      type="submit"
                      className="min-h-[40px] px-5 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors flex items-center gap-1.5"
                      pending={productSaving}
                      disabled={productDetailLoading || imageUploading}
                      pendingLabel={t("saving")}
                    >
                      <Check size={14} aria-hidden="true" /> {t("saveChanges")}
                    </AsyncButton>
                  </div>
                </form>
              </Dialog>
            )}
            {showCategories && (
              <CategoryManagerDialog
                categories={categories}
                loading={categoriesLoading}
                saving={categorySaving}
                actionId={categoryActionId}
                newCategoryName={newCategoryName}
                onNameChange={setNewCategoryName}
                localized={newCategoryLocalized}
                onLocalizedChange={(language, value) => setNewCategoryLocalized(current => ({ ...current, [language]: value }))}
                onCreate={handleCreateCategory}
                onToggle={(category) => void toggleCategory(category)}
                onRename={handleRenameCategory}
                onClose={() => setShowCategories(false)}
              />
            )}
          </>
        )}

        {selectedOrderId !== null && (
          <AdminOrderDetailModal
            orderId={selectedOrderId}
            onClose={() => setSelectedOrderId(null)}
            onMutated={() => {
              void loadOrders(orderPage);
              onPortalRefresh();
            }}
          />
        )}
        </Suspense>
        {statusRequest && (
          <Dialog
            kicker={t("confirmStatusChange")}
            title={`${
              statusRequest.status === "rejected"
                ? t("reject")
                : statusRequest.status === "suspended"
                  ? t("suspend")
                  : statusRequest.status === "disabled"
                    ? t("disable")
                    : t("reactivate")
            }: ${statusRequest.business}`}
            closeLabel={t("close")}
            onClose={() => setStatusRequest(null)}
          >
            <form onSubmit={confirmBuyerStatus} className="space-y-4">
              <p className="text-xs text-slate-600">
                {t("statusChangeWarning")}
              </p>
              <label className="block space-y-1 text-xs font-bold text-slate-700">
                {t("rejectReason")}
                <textarea
                  name="status-reason"
                  value={statusReason}
                  onChange={(event) => setStatusReason(event.target.value)}
                  required
                  maxLength={500}
                  rows={4}
                  placeholder={t("reasonPlaceholder")}
                  className="w-full rounded-xl border border-slate-300 p-3 text-xs focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                />
              </label>
              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  className="min-h-11 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  onClick={() => setStatusRequest(null)}
                >
                  {t("cancel")}
                </button>
                <button
                  type="submit"
                  className="min-h-11 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
                  disabled={!statusReason.trim()}
                >
                  {t("confirm")}
                </button>
              </div>
            </form>
          </Dialog>
        )}
        {categoryToggleRequest && (
          <Dialog
            kicker={t("catalogManagement")}
            title={`${categoryToggleRequest.active ? t("disable") : t("reactivate")}: ${categoryToggleRequest.name}`}
            closeLabel={t("close")}
            onClose={() => {
              if (categoryActionId === null) setCategoryToggleRequest(null);
            }}
          >
            <div className="space-y-4">
              <p className="text-xs text-slate-600">{t("statusChangeWarning")}</p>
              <div className="flex items-center justify-end gap-2.5">
                <button type="button" className="min-h-11 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand" disabled={categoryActionId !== null} onClick={() => setCategoryToggleRequest(null)}>{t("cancel")}</button>
                <AsyncButton type="button" className={`min-h-11 px-4 rounded-xl font-bold text-xs text-white ${categoryToggleRequest.active ? "bg-red-600 hover:bg-red-700" : "bg-emerald-600 hover:bg-emerald-700"}`} pending={categoryActionId !== null} pendingLabel={t("saving")} onClick={() => void confirmCategoryToggle()}>{categoryToggleRequest.active ? t("disable") : t("reactivate")}</AsyncButton>
              </div>
            </div>
          </Dialog>
        )}
        {productCloseRequest && (
          <Dialog
            kicker={t("catalogManagement")}
            title={t("unsavedChanges")}
            closeLabel={t("close")}
            onClose={() => setProductCloseRequest(null)}
          >
            <div className="space-y-4">
              <p className="text-xs text-slate-600">{t("unsavedChanges")}</p>
              <div className="flex items-center justify-end gap-2.5">
                <button type="button" className="min-h-11 px-4 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-bold hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand" onClick={() => setProductCloseRequest(null)}>{t("cancel")}</button>
                <button type="button" className="min-h-11 px-4 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600" onClick={() => { const target = productCloseRequest; setProductCloseRequest(null); if (target === "add") closeAddProduct(); else closeEditProduct(); }}>{t("discardChanges")}</button>
              </div>
            </div>
          </Dialog>
        )}
        {productStatusRequest && (
          <Dialog
            kicker={t("catalogManagement")}
            title={`${productStatusRequest.active ? t("restore") : t("archive")}: ${productStatusRequest.product.name}`}
            closeLabel={t("close")}
            onClose={() => {
              if (!productStatusSaving) setProductStatusRequest(null);
            }}
          >
            <form onSubmit={confirmProductStatus} className="space-y-4">
              <p className="text-xs text-slate-600">
                {productStatusRequest.active
                  ? t("restoreProductNotice")
                  : t("archiveProductNotice")}
              </p>
              {!productStatusRequest.active && (
                <label className="block space-y-1 text-xs font-bold text-slate-700">
                  {t("archiveReason")}
                  <textarea
                    value={productStatusReason}
                    onChange={(event) =>
                      setProductStatusReason(event.target.value)
                    }
                    required
                    maxLength={500}
                    rows={4}
                    placeholder={t("reasonPlaceholder")}
                    className="w-full rounded-xl border border-slate-300 p-3 text-xs focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  />
                </label>
              )}
              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  className="min-h-11 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  disabled={productStatusSaving}
                  onClick={() => setProductStatusRequest(null)}
                >
                  {t("cancel")}
                </button>
                <AsyncButton
                  type="submit"
                  className={`min-h-11 px-4 rounded-xl font-bold text-xs cursor-pointer text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${productStatusRequest.active ? "bg-emerald-600 hover:bg-emerald-700" : "bg-red-600 hover:bg-red-700"}`}
                  pending={productStatusSaving}
                  disabled={
                    !productStatusRequest.active && !productStatusReason.trim()
                  }
                  pendingLabel={t("saving")}
                >
                  {productStatusRequest.active ? t("restore") : t("archive")}
                </AsyncButton>
              </div>
            </form>
          </Dialog>
        )}
      </main>

      <Suspense fallback={null}>
        {pickerTarget !== null && (
          <MediaPickerModal
            onClose={() => setPickerTarget(null)}
            onSelect={handleMediaPickerSelect}
            multiple={true}
            selectedUrls={
              pickerTarget === "new"
                ? newProduct.image_urls
                : (editingProduct?.images ?? [])
            }
          />
        )}
      </Suspense>
    </div>
  );
}

export default function AdminDashboard(props: Props) {
  const inRouter = useInRouterContext();
  if (inRouter) return <AdminDashboardContent {...props} />;
  return <BrowserRouter><AdminDashboardContent {...props} /></BrowserRouter>;
}
