import { PermissionGate } from "@alphatrade/shared";
import { useEffectiveAccess, AccessState } from "@alphatrade/shared";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  BrowserRouter,
  Link,
  useInRouterContext,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  AsyncButton,
  Dialog,
  RecoveryGuidance,
  useModalFocus,
  IconButton,
  isAbortError,
  isPriceUnit,
  localizeErrorCode,
  localizeStatus,
  queryKeys,
  resolvePortalUrl,
  sellingUnitLabel,
  useUpdateBlocker,
} from "@alphatrade/shared";
import type {
  Language,
  PortalData,
  ProductImageAsset,
  PriceUnit,
  RecoveryGuidanceAction,
  RecoveryGuidanceStep,
  TranslationKey,
  User,
} from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { getAccessTokenClaims } from "@alphatrade/shared/auth";
import { getBuyers, updateBuyerStatus } from "@/api/buyers";
import {
  checkSkuAvailability,
  createCategory,
  correctSellingUnit,
  deleteCategory,
  patchProduct,
  queueImageEnhancements,
  releaseProductUploads,
  reviewImageEnhancements,
  updateCategory,
  updateProductStatus,
  upsertProduct,
} from "@/api/catalog";
import { uploadMediaFiles } from "@/api/media";
import type { AdminProductDetail, ProductCategory, StagedProductUpload } from "@/api/catalog";
import type { SelectedCatalogProduct } from "@/api/catalogImports";
import {
  useAdminCategories,
  useAdminCatalog,
  useAdminBuyers,
  useAdminImageEnhancements,
  useAdminOrders,
  useAdminProduct,
} from "@/hooks/useAdminData";
import type { ImageReviewContext } from "./ProductDetailModal";
import {
  sellingUnitCorrectionOutcomeMayBeUnknown,
  sellingUnitRecoveryConditionForCode,
} from "./catalog/sellingUnitRecovery";
import type { SellingUnitRecoveryCondition } from "./catalog/sellingUnitRecovery";
import type { ProductFormErrors, ProductFormField, ProductFormState } from "./ProductFormFields";
import {
  readAdminQuery,
  updateAdminQuery,
  type AdminQueryUpdate,
  type AdminSection,
} from "./adminDashboardQuery";
import { useLanguage } from "@alphatrade/shared";
import {
  BarChart3,
  Check,
  ClipboardList,
  ExternalLink,
  Images,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  ShieldCheck,
  Sparkles,
  Store,
  Megaphone,
  Users,
  X,
} from "lucide-react";

const ProductFormFields = lazy(() => import("./ProductFormFields"));
const AdminOrderDetailModal = lazy(() => import("./AdminOrderDetailModal"));
const loadBuyersSection = () => import("./BuyersSection");
const loadCatalogSection = () => import("./CatalogSection");
const loadOrdersSection = () => import("./OrdersSection");
const loadOverviewSection = () => import("./OverviewSection");
const loadMediaSection = () => import("./MediaSection");
const loadBusinessContentSection = () => import("./BusinessContentSection");
const BuyersSection = lazy(loadBuyersSection);

type BuyerStatusRequest = {
  id: number;
  status: "active" | "suspended" | "disabled" | "rejected";
  business: string;
  currentStatus: string;
};

const buyerActionFeedback = {
  approve: "notificationBuyerApprovedTitle",
  reject: "notificationBuyerRejectedTitle",
  suspend: "notificationBuyerSuspendedTitle",
  disable: "notificationBuyerDisabledTitle",
  reactivate: "notificationBuyerReactivatedTitle",
} as const;

function buyerStatusAction({
  status,
  currentStatus,
}: BuyerStatusRequest): keyof typeof buyerActionFeedback {
  if (status === "rejected") return "reject";
  if (status === "suspended") return "suspend";
  if (status === "disabled") return "disable";
  return ["suspended", "disabled", "rejected"].includes(currentStatus) ? "reactivate" : "approve";
}

type BuyerStatusFeedback = { request: BuyerStatusRequest } & (
  | { kind: "confirmed"; queued: boolean; cleanupPending: boolean; refreshFailed?: boolean }
  | {
      kind: "error";
      message: TranslationKey;
      requestId?: string | null;
      review?: boolean;
      reviewFailed?: boolean;
    }
  | { kind: "reviewed"; status: string | null }
);

type SellingUnitRecoveryState = {
  productId: number;
  condition: SellingUnitRecoveryCondition;
  requestId: string | null;
  source: "local" | "server" | "refresh";
};

type SellingUnitCorrectionSnapshot = {
  productId: number;
  updatedAt: string;
  inventoryUnitVersion: number;
  stock: number;
  reservedStock: number;
  nonSellableStock: number;
  price: number;
  oldPrice: number | null;
  offerPrice: number | null;
  offerStartsAt: string | null;
  offerEndsAt: string | null;
  proposedPriceUnit: PriceUnit;
  proposedPiecesPerUnit: number;
  proposedCustomUnitLabel: string | null;
};

function sellingUnitCorrectionSnapshot(
  product: AdminProductDetail,
  draft: Pick<ProductFormState, "price_unit" | "pieces_per_unit" | "custom_unit_label">,
): SellingUnitCorrectionSnapshot {
  return {
    productId: product.id,
    updatedAt: product.updatedAt ?? "",
    inventoryUnitVersion: Number(product.inventoryUnitVersion),
    stock: Number(product.stock),
    reservedStock: Number(product.reservedStock ?? 0),
    nonSellableStock: Number(product.nonSellableStock ?? 0),
    price: Number(product.price),
    oldPrice: product.oldPrice == null ? null : Number(product.oldPrice),
    offerPrice: product.offerPrice == null ? null : Number(product.offerPrice),
    offerStartsAt: product.offerStartsAt ?? null,
    offerEndsAt: product.offerEndsAt ?? null,
    proposedPriceUnit: draft.price_unit,
    proposedPiecesPerUnit: Number(draft.pieces_per_unit),
    proposedCustomUnitLabel:
      draft.price_unit === "custom" ? draft.custom_unit_label.trim() || null : null,
  };
}

function sellingUnitCorrectionSnapshotDifference(
  reviewed: SellingUnitCorrectionSnapshot,
  current: SellingUnitCorrectionSnapshot,
): SellingUnitRecoveryCondition | null {
  if (
    reviewed.productId !== current.productId ||
    reviewed.updatedAt !== current.updatedAt ||
    reviewed.proposedPriceUnit !== current.proposedPriceUnit ||
    reviewed.proposedPiecesPerUnit !== current.proposedPiecesPerUnit ||
    reviewed.proposedCustomUnitLabel !== current.proposedCustomUnitLabel
  ) {
    return "product_review_stale";
  }
  if (
    reviewed.price !== current.price ||
    reviewed.oldPrice !== current.oldPrice ||
    reviewed.offerPrice !== current.offerPrice ||
    reviewed.offerStartsAt !== current.offerStartsAt ||
    reviewed.offerEndsAt !== current.offerEndsAt
  ) {
    return "price_review_stale";
  }
  if (
    reviewed.inventoryUnitVersion !== current.inventoryUnitVersion ||
    reviewed.stock !== current.stock ||
    reviewed.reservedStock !== current.reservedStock ||
    reviewed.nonSellableStock !== current.nonSellableStock
  ) {
    return "inventory_review_stale";
  }
  return null;
}

function sellingUnitMatchesDraft(
  product: AdminProductDetail,
  draft: Pick<ProductFormState, "price_unit" | "pieces_per_unit" | "custom_unit_label">,
): boolean {
  return (
    product.priceUnit === draft.price_unit &&
    Number(product.piecesPerUnit) === Number(draft.pieces_per_unit) &&
    (product.priceUnit === "custom" ? product.customUnitLabel?.trim() || null : null) ===
      (draft.price_unit === "custom" ? draft.custom_unit_label.trim() || null : null)
  );
}

function hasExistingInventory(product: AdminProductDetail | null | undefined): boolean {
  if (!product) return false;
  return [product.stock, product.onHandStock, product.reservedStock, product.nonSellableStock].some(
    (quantity) => Number(quantity ?? 0) > 0,
  );
}
const CatalogSection = lazy(loadCatalogSection);
const CatalogImportDialog = lazy(() => import("./catalog/CatalogImportDialog"));
const CatalogBulkEditDialog = lazy(() => import("./catalog/CatalogBulkEditDialog"));
const CustomerCategoriesPanel = lazy(() => import("./pricing/CustomerCategoriesPanel"));
const CategoryManagerDialog = lazy(() => import("./CategoryManagerDialog"));
const OrdersSection = lazy(loadOrdersSection);
const OverviewSection = lazy(loadOverviewSection);
const ProductDetailModal = lazy(() => import("./ProductDetailModal"));
const MediaSection = lazy(loadMediaSection);
const MediaPickerModal = lazy(() => import("./MediaPickerModal"));
const BusinessContentSection = lazy(loadBusinessContentSection);
const loadStaffSection = () => import("./StaffSection");
const StaffSection = lazy(loadStaffSection);
const loadSalesSection = () => import("./sales/SalesSection");
const SalesSection = lazy(loadSalesSection);
const loadInventorySection = () => import("./inventory/InventorySection");
const InventorySection = lazy(loadInventorySection);
const loadTasksSection = () => import("./tasks/TasksSection");
const TasksSection = lazy(loadTasksSection);
const BannerSection = lazy(() => import("./BannerSection"));

type Props = {
  portalData: PortalData;
  isFetching: boolean;
  portalInitialLoading: boolean;
  portalError: boolean;
  portalAccessDenied?: boolean;
  portalRequestId?: string | null;
  portalLastSuccessfulFetchAt: number | null;
  onPortalRefresh: () => void | Promise<void>;
  navOpen: boolean;
  onCloseNav: () => void;
  navCollapsed: boolean;
  onToggleNavCollapsed: () => void;
  onBusinessContentDirtyChange?: (dirty: boolean) => void;
  user?: Pick<User, "role">;
};

const adminSectionPreload: Record<AdminSection, () => Promise<unknown>> = {
  overview: loadOverviewSection,
  orders: loadOrdersSection,
  buyers: loadBuyersSection,
  catalog: loadCatalogSection,
  media: loadMediaSection,
  "business-content": loadBusinessContentSection,
  staff: loadStaffSection,
  sales: loadSalesSection,
  inventory: loadInventorySection,
  tasks: loadTasksSection,
};
import { colomboInputToUtc, utcToColomboInput } from "./scheduledOfferForm";

const LEGACY_FIXED_PIECES: Partial<Record<PriceUnit, number>> = {
  "10pc": 10,
  "12pc": 12,
  "24pc": 24,
  "40pc": 40,
  "60pc": 60,
};
const PRODUCT_INTEGER_MAX = 2147483647;

const PRODUCT_TEXT_LIMITS = {
  sku: { label: "sku", maximum: 60, trim: true },
  name: { label: "productName", maximum: 180, trim: true },
  description: { label: "productDescription", maximum: 10000, trim: true },
  pack: { label: "packSize", maximum: 120, trim: true },
  badge: { label: "badge", maximum: 40, trim: false },
} as const;

function productTextLength(value: string, trim: boolean) {
  return Array.from(trim ? value.trim() : value).length;
}

function storedPiecesPerUnit(product: Pick<AdminProductDetail, "priceUnit" | "piecesPerUnit">) {
  return product.piecesPerUnit ?? LEGACY_FIXED_PIECES[product.priceUnit] ?? 1;
}

function piecesPerUnitForSelection(priceUnit: PriceUnit, current: string) {
  if (priceUnit === "each") return "1";
  return String(LEGACY_FIXED_PIECES[priceUnit] ?? current);
}

type EditingProduct = Omit<
  AdminProductDetail,
  "price" | "stock" | "badge" | "additionalCategoryIds"
> &
  Pick<
    ProductFormState,
    | "old_price"
    | "badge"
    | "minimum_order"
    | "order_increment"
    | "max_quantity"
    | "featured_rank"
    | "offer_price"
    | "offer_starts_at"
    | "offer_ends_at"
    | "pieces_per_unit"
    | "custom_unit_label"
    | "low_stock_threshold"
  > & {
    description: string;
    price_unit: AdminProductDetail["priceUnit"];
    price: string;
    stock: string;
    show_stock_to_buyers: boolean;
    additional_category_ids: number[];
  };

function commercialForm(product: AdminProductDetail) {
  return {
    price_unit: product.priceUnit,
    pieces_per_unit: String(storedPiecesPerUnit(product)),
    custom_unit_label: product.customUnitLabel ?? "",
    offer_price: product.offerPrice == null ? "" : String(product.offerPrice),
    offer_starts_at: utcToColomboInput(product.offerStartsAt),
    offer_ends_at: utcToColomboInput(product.offerEndsAt),
    old_price: product.oldPrice == null ? "" : String(product.oldPrice),
    badge: product.badge ?? "",
    minimum_order: String(product.min ?? 1),
    order_increment: String(product.increment ?? 1),
    max_quantity: product.maxQuantity == null ? "" : String(product.maxQuantity),
    featured_rank: String(product.featuredRank ?? 100),
  };
}
function commercialPayload(
  form: Pick<
    ProductFormState,
    | "old_price"
    | "badge"
    | "minimum_order"
    | "order_increment"
    | "max_quantity"
    | "featured_rank"
    | "offer_price"
    | "offer_starts_at"
    | "offer_ends_at"
    | "price_unit"
    | "pieces_per_unit"
    | "custom_unit_label"
  >,
  stored?: Pick<
    AdminProductDetail,
    | "offerPrice"
    | "offerStartsAt"
    | "offerEndsAt"
    | "priceUnit"
    | "piecesPerUnit"
    | "customUnitLabel"
  >,
) {
  const unchanged =
    stored &&
    (form.offer_price ?? "") === (stored.offerPrice == null ? "" : String(stored.offerPrice)) &&
    (form.offer_starts_at ?? "") === utcToColomboInput(stored.offerStartsAt) &&
    (form.offer_ends_at ?? "") === utcToColomboInput(stored.offerEndsAt);
  const sellingBasisChanged =
    stored &&
    (form.price_unit !== stored.priceUnit ||
      Number(form.pieces_per_unit) !== storedPiecesPerUnit(stored) ||
      (form.custom_unit_label.trim() || null) !== (stored.customUnitLabel ?? null));
  return {
    ...((!unchanged || sellingBasisChanged) &&
    (form.offer_price !== undefined ||
      form.offer_starts_at !== undefined ||
      form.offer_ends_at !== undefined)
      ? {
          offer_price: form.offer_price?.trim() || null,
          offer_starts_at: form.offer_starts_at ? colomboInputToUtc(form.offer_starts_at) : null,
          offer_ends_at: form.offer_ends_at ? colomboInputToUtc(form.offer_ends_at) : null,
        }
      : {}),
    old_price: form.old_price?.trim() || null,
    badge: form.badge?.trim() || null,
    minimum_order: Number(form.minimum_order?.trim() || 1),
    order_increment: Number(form.order_increment?.trim() || 1),
    max_quantity: form.max_quantity?.trim() ? Number(form.max_quantity) : null,
    featured_rank: Number(form.featured_rank?.trim() || 100),
  };
}

function sellingUnitPayload(
  form: Pick<ProductFormState, "price_unit" | "pieces_per_unit" | "custom_unit_label">,
) {
  return {
    price_unit: form.price_unit,
    pieces_per_unit: Number(form.pieces_per_unit),
    custom_unit_label: form.price_unit === "custom" ? form.custom_unit_label.trim() : undefined,
  };
}

function imageSelectionForReview(
  assets: readonly ProductImageAsset[],
  review: ImageReviewContext | null,
): number[] {
  if (!review) return assets.map((image) => image.imageId);
  return assets.some((image) => image.imageId === review.imageId) ? [review.imageId] : [];
}

function AdminDashboardContent({
  portalData,
  isFetching,
  portalInitialLoading,
  portalError,
  portalAccessDenied,
  portalRequestId,
  portalLastSuccessfulFetchAt,
  onPortalRefresh,
  navOpen,
  onCloseNav,
  navCollapsed: desktopNavCollapsed,
  onToggleNavCollapsed,
  onBusinessContentDirtyChange,
  user,
}: Props) {
  const { t, language, formatCurrency, formatNumber, formatDateTime } = useLanguage();
  const productIntegerRangeMessage = (minimum: number) =>
    t("catalogIntegerRange", {
      minimum: formatNumber(minimum),
      maximum: formatNumber(PRODUCT_INTEGER_MAX),
    });
  const navigate = useNavigate();
  const location = useLocation();
  const queryState = useMemo(
    () => readAdminQuery(new URLSearchParams(location.search)),
    [location.search],
  );
  const queryClient = useQueryClient();
  const {
    section: requestedSection,
    buyerSearch,
    buyerStatus,
    buyerPage,
    buyerId,
    orderSearch,
    orderStatus: orderStatusFilter,
    orderPage,
    orderNumber,
    claimId,
    catalogView,
    catalogSearch,
    catalogCategory,
    catalogStock,
    catalogActivity,
    catalogPage,
    productId: selectedProductId,
    mediaAssetId,
    reviewImageId,
    reviewIntent,
  } = queryState;
  const isCatalogStaff = user?.role === "catalog_staff";
  const access = useEffectiveAccess();
  const canWriteCatalog = access.can("catalog.write");
  const taskScope = JSON.stringify([
    access.principalKey,
    access.data?.portal_role ?? null,
    access.data?.access_version ?? null,
    [...(access.data?.effective_permissions ?? [])].sort(),
    Boolean(getAccessTokenClaims().support_session_id),
  ]);
  const previousTaskScope = useRef(taskScope);
  useEffect(() => {
    const previous = previousTaskScope.current;
    if (previous !== taskScope || access.state === "denied") {
      void queryClient.cancelQueries({ queryKey: ["admin", "tasks", previous] });
      queryClient.removeQueries({ queryKey: ["admin", "tasks", previous] });
      previousTaskScope.current = taskScope;
    }
  }, [access.state, queryClient, taskScope]);
  const allowedSections: Record<AdminSection, boolean> = {
    overview: access.can("reports.read"),
    sales: access.can("reports.read"),
    inventory: access.can("inventory.read"),
    tasks: access.can("tasks.read"),
    orders: access.can("orders.read"),
    buyers: access.can("buyers.read"),
    catalog: access.can("catalog.read") || access.can("buyers.read"),
    media: access.can("media.read"),
    "business-content": access.can("business.settings.manage") || access.can("banners.write"),
    staff: access.can("staff.read"),
  };
  const rawSection = new URLSearchParams(location.search).get("section");
  const hasExplicitSection = rawSection !== null && rawSection === requestedSection;
  const entrySection = (
    [
      "overview",
      "catalog",
      "inventory",
      "tasks",
      "orders",
      "buyers",
      "media",
      "business-content",
      "staff",
    ] as AdminSection[]
  ).find((value) => allowedSections[value]);
  const section = !hasExplicitSection && entrySection ? entrySection : requestedSection;
  const sectionAllowed = allowedSections[section];
  const hasFacebookCallback = /(?:^#|&)(?:facebook_handoff|facebook_error)=/.test(location.hash);
  const pricingView =
    catalogView === "commercialPricing" ||
    (!access.can("catalog.read") && access.can("buyers.read"));
  useEffect(() => {
    if (
      access.state === "ready" &&
      ((!hasExplicitSection && section !== "overview") ||
        (rawSection !== null && rawSection !== section))
    ) {
      const query = updateAdminQuery(location.search, { section });
      navigate(`${location.pathname}?${query}`, { replace: true });
    }
  }, [
    access.state,
    hasExplicitSection,
    rawSection,
    section,
    location.pathname,
    location.search,
    navigate,
  ]);
  useEffect(() => {
    if (access.state !== "ready" || hasFacebookCallback) return;
    const normalized = updateAdminQuery(
      location.search,
      section === "business-content"
        ? {
            marketingTab: queryState.marketingTab,
            marketingProductId: queryState.marketingProductId ?? undefined,
            marketingRevisionId: queryState.marketingRevisionId ?? undefined,
            marketingLanguage: queryState.marketingLanguage,
            marketingHistoryStatus: queryState.marketingHistoryStatus,
            marketingHistoryPageId: queryState.marketingHistoryPageId ?? undefined,
            marketingHistoryProductId: queryState.marketingHistoryProductId ?? undefined,
            marketingHistoryRevisionId: queryState.marketingHistoryRevisionId ?? undefined,
            marketingHistoryLanguage: queryState.marketingHistoryLanguage,
            marketingHistoryFrom: queryState.marketingHistoryFrom,
            marketingHistoryTo: queryState.marketingHistoryTo,
            marketingHistorySearch: queryState.marketingHistorySearch,
          }
        : { section },
    );
    if (normalized !== location.search.replace(/^\?/, "")) {
      navigate(`${location.pathname}${normalized ? `?${normalized}` : ""}`, { replace: true });
    }
  }, [
    access.state,
    hasFacebookCallback,
    location.pathname,
    location.search,
    navigate,
    queryState,
    section,
  ]);
  const reopenProductIdAfterEdit = useRef<number | null>(null);
  const [showAddProduct, setShowAddProduct] = useState(false);
  const [editingProduct, setEditingProduct] = useState<EditingProduct | null>(null);
  const [sellingUnitCorrectionOpen, setSellingUnitCorrectionOpen] = useState(false);
  const [sellingUnitRecovery, setSellingUnitRecovery] = useState<SellingUnitRecoveryState | null>(
    null,
  );
  const [sellingUnitRefreshPending, setSellingUnitRefreshPending] = useState(false);
  const sellingUnitRefreshInFlight = useRef(false);
  const [sellingUnitCorrectionReason, setSellingUnitCorrectionReason] = useState("");
  const [sellingUnitCorrectionConfirmed, setSellingUnitCorrectionConfirmed] = useState(false);
  const [sellingUnitCorrectionReviewSnapshot, setSellingUnitCorrectionReviewSnapshot] =
    useState<SellingUnitCorrectionSnapshot | null>(null);
  const [sellingUnitCorrectionError, setSellingUnitCorrectionError] = useState("");
  const [sellingUnitCorrectionReasonError, setSellingUnitCorrectionReasonError] = useState("");
  const sellingUnitCorrectionReasonRef = useRef<HTMLTextAreaElement>(null);
  const [sellingUnitCorrectionSaving, setSellingUnitCorrectionSaving] = useState(false);
  const sellingUnitCorrectionInFlight = useRef(false);
  const [productSaving, setProductSaving] = useState(false);
  const [newProduct, setNewProduct] = useState<ProductFormState>({
    sku: "",
    name: "",
    description: "",
    category: "",
    additional_category_ids: [],
    pack: "",
    price_unit: "each",
    pieces_per_unit: "1",
    custom_unit_label: "",
    price: "",
    stock: "",
    show_stock_to_buyers: false,
    image_urls: [],
    localized: {},
  });
  const [productFormErrors, setProductFormErrors] = useState<ProductFormErrors>({});
  const [productValidationAttempt, setProductValidationAttempt] = useState(0);
  const [skuAvailable, setSkuAvailable] = useState<boolean | null>(null);
  const [newProductId, setNewProductId] = useState<number | null>(null);
  const [imageUploading, setImageUploading] = useState(false);
  const productCreateInFlight = useRef(false);
  const productEditInFlight = useRef(false);
  const originalSellingUnit = useRef<{
    priceUnit: string;
    piecesPerUnit: number;
    customUnitLabel: string | null;
  } | null>(null);
  const [pendingPreviews, setPendingPreviews] = useState<string[]>([]);
  const [stagedUploads, setStagedUploads] = useState<StagedProductUpload[]>([]);
  const uploadController = useRef<AbortController | null>(null);
  const dialogGeneration = useRef(0);
  const [showCategories, setShowCategories] = useState(false);
  const [showCatalogImport, setShowCatalogImport] = useState(false);
  const [catalogImportMounted, setCatalogImportMounted] = useState(false);
  const [showCatalogBulk, setShowCatalogBulk] = useState(false);
  const [catalogBulkMounted, setCatalogBulkMounted] = useState(false);
  const [bulkSelectionLocked, setBulkSelectionLocked] = useState(false);
  const [selectedCatalogProducts, setSelectedCatalogProducts] = useState<SelectedCatalogProduct[]>(
    [],
  );
  const selectionScope = JSON.stringify([
    access.principalKey,
    user?.role ?? null,
    access.data?.access_version ?? null,
    [...(access.data?.effective_permissions ?? [])].sort(),
    Boolean(getAccessTokenClaims().support_session_id),
  ]);
  const previousSelectionScope = useRef(selectionScope);
  const selectionScopeCurrent = previousSelectionScope.current === selectionScope;
  const visibleSelection = selectionScopeCurrent ? selectedCatalogProducts : [];
  useEffect(() => {
    if (previousSelectionScope.current !== selectionScope) {
      previousSelectionScope.current = selectionScope;
      setSelectedCatalogProducts([]);
      setBulkSelectionLocked(false);
      setShowCatalogBulk(false);
    }
  }, [selectionScope]);
  useEffect(() => {
    if (section !== "catalog" || pricingView) {
      setShowCatalogImport(false);
      setShowCatalogBulk(false);
    }
  }, [section, pricingView]);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newCategoryLocalized, setNewCategoryLocalized] = useState<Record<Language, string>>({
    en: "",
    si: "",
    ta: "",
  });
  const [buyerActionId, setBuyerActionId] = useState<number | null>(null);
  const buyerActionInFlight = useRef(false);
  const [buyerFeedback, setBuyerFeedback] = useState<BuyerStatusFeedback | null>(null);
  const buyerStatusNeedsReview = buyerFeedback?.kind === "error" && buyerFeedback.review === true;
  const [catalogError, setCatalogError] = useState("");
  const [productEditorRequestId, setProductEditorRequestId] = useState<string | null>(null);
  const [productReferenceCopied, setProductReferenceCopied] = useState(false);
  const [productReferenceCopyFailed, setProductReferenceCopyFailed] = useState(false);
  const productReferenceInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (productReferenceCopyFailed) productReferenceInputRef.current?.focus();
  }, [productReferenceCopyFailed]);
  // Success feedback (for example a generated SKU). Kept apart from catalogError
  // so it never renders in the error alert channel.
  const [productNotice, setProductNotice] = useState("");
  const [productConflict, setProductConflict] = useState(false);
  const [productConflictReloadConfirm, setProductConflictReloadConfirm] = useState(false);
  const [productConflictRefreshPending, setProductConflictRefreshPending] = useState(false);
  const [productConflictRefreshError, setProductConflictRefreshError] = useState("");
  const [productConflictGuidanceRequestId, setProductConflictGuidanceRequestId] = useState<
    string | null
  >(null);
  const [categorySaving, setCategorySaving] = useState(false);
  const [categoryActionId, setCategoryActionId] = useState<number | null>(null);
  const [imageEnhancements, setImageEnhancements] = useState<ProductImageAsset[]>([]);
  const [enhancementAction, setEnhancementAction] = useState(false);
  const enhancementActionRef = useRef(false);
  const [enhancementReviewAction, setEnhancementReviewAction] = useState(false);
  const [selectedEnhancementIds, setSelectedEnhancementIds] = useState<number[]>([]);
  const [imageReviewContext, setImageReviewContext] = useState<ImageReviewContext | null>(null);
  const reviewActionRef = useRef<HTMLButtonElement | null>(null);

  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(null);
  const [statusRequest, setStatusRequest] = useState<BuyerStatusRequest | null>(null);
  const [statusReason, setStatusReason] = useState("");
  const [statusReasonError, setStatusReasonError] = useState<TranslationKey | null>(null);
  const statusReasonRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (statusReasonError && buyerActionId === null) statusReasonRef.current?.focus();
  }, [statusReasonError, buyerActionId]);
  const [productStatusRequest, setProductStatusRequest] = useState<{
    product: AdminProductDetail;
    active: boolean;
  } | null>(null);
  const [productStatusReason, setProductStatusReason] = useState("");
  const [productStatusSaving, setProductStatusSaving] = useState(false);
  const [categoryToggleRequest, setCategoryToggleRequest] = useState<ProductCategory | null>(null);
  const [categoryToggleError, setCategoryToggleError] = useState("");
  const [categoryToggleBlocked, setCategoryToggleBlocked] = useState(false);
  const [categoryToggleRequestId, setCategoryToggleRequestId] = useState<string | null>(null);
  const [categoryDeleteRecovery, setCategoryDeleteRecovery] = useState<{
    categoryId: number;
    requestId: string | null;
  } | null>(null);
  const [productFormDirty, setProductFormDirty] = useState(false);
  const productFormDirtyRef = useRef(false);
  const hasUnsavedProductDraft =
    productFormDirty && (editingProduct !== null || (showAddProduct && newProductId === null));
  useUpdateBlocker(hasUnsavedProductDraft, "dirty_form", "catalog");
  useEffect(() => {
    if (!hasUnsavedProductDraft) return;
    function preventProductDraftUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", preventProductDraftUnload);
    return () => window.removeEventListener("beforeunload", preventProductDraftUnload);
  }, [hasUnsavedProductDraft]);
  const [productCloseRequest, setProductCloseRequest] = useState<"add" | "edit" | null>(null);
  const [pickerTarget, setPickerTarget] = useState<"new" | "edit" | null>(null);
  const navigationRef = useRef<HTMLElement>(null);
  const [isMobileViewport, setIsMobileViewport] = useState(
    () =>
      typeof window.matchMedia === "function" && window.matchMedia("(max-width: 1023px)").matches,
  );
  const navCollapsed = !isMobileViewport && desktopNavCollapsed;

  function updateProductFormDirty(value: boolean) {
    productFormDirtyRef.current = value;
    setProductFormDirty(value);
  }

  function clearSellingUnitCorrectionReadinessError() {
    setSellingUnitRecovery((current) => (current?.source === "local" ? null : current));
  }

  const buyerQuery = useAdminBuyers(
    {
      page: buyerId ? 1 : buyerPage,
      search: buyerId ? "" : buyerSearch.trim(),
      status: buyerId ? "" : buyerStatus,
      buyerId,
    },
    sectionAllowed && section === "buyers",
  );
  const orderQuery = useAdminOrders(
    {
      page: orderNumber ? 1 : orderPage,
      limit: 10,
      status: orderNumber ? "" : orderStatusFilter,
      search: orderNumber ? "" : orderSearch.trim(),
      orderNumber: orderNumber || undefined,
    },
    sectionAllowed && section === "orders",
  );
  const catalogQuery = useAdminCatalog(
    {
      page: catalogPage,
      search: catalogSearch,
      category: catalogCategory,
      inStock: catalogStock,
      activity: catalogActivity,
    },
    sectionAllowed && section === "catalog" && !pricingView && access.can("catalog.read"),
  );
  const categoriesQuery = useAdminCategories(
    sectionAllowed && section === "catalog" && !pricingView && access.can("catalog.read"),
  );
  const categoryData = categoriesQuery.data;
  const categories = useMemo(() => categoryData ?? [], [categoryData]);
  const catalogProducts = catalogQuery.data?.items ?? [];
  const catalogLoading = catalogQuery.isFetching;
  const catalogTotalCount = catalogQuery.data?.totalCount ?? 0;
  const buyers = buyerQuery.data?.buyers ?? [];
  const buyersLoading = buyerQuery.isFetching;
  const buyerTotalCount = buyerQuery.data?.totalCount ?? 0;
  const orders = useMemo(() => orderQuery.data?.items ?? [], [orderQuery.data?.items]);
  useEffect(() => {
    if (!orderNumber || orderQuery.isPending || orderQuery.isError) return;
    const exactOrder = orders.find((order) => order.order_number === orderNumber);
    if (exactOrder) setSelectedOrderId(exactOrder.id);
  }, [orderNumber, orderQuery.isError, orderQuery.isPending, orders]);
  const ordersLoading = orderQuery.isFetching;
  const orderTotalCount = orderQuery.data?.totalCount ?? 0;
  const buyerListError = buyerQuery.error
    ? catalogErrorMessage(buyerQuery.error, t("unableLoadBuyers"))
    : "";
  const orderListError = orderQuery.error
    ? catalogErrorMessage(orderQuery.error, t("unableLoad"))
    : "";
  const catalogListError = catalogQuery.error
    ? catalogErrorMessage(catalogQuery.error, t("unableLoad"))
    : categoriesQuery.error
      ? catalogErrorMessage(categoriesQuery.error, t("unableLoad"))
      : catalogError;
  const productEditorError = catalogQuery.error
    ? catalogErrorMessage(catalogQuery.error, t("unableLoad"))
    : catalogError;
  const categoryLoadError = categoriesQuery.error
    ? catalogErrorMessage(categoriesQuery.error, t("unableLoad"))
    : "";
  const categoriesLoading = categoriesQuery.isFetching;
  const enhancementProductId = newProductId ?? editingProduct?.id ?? null;
  const editingProductId = editingProduct?.id ?? null;
  const enhancementQuery = useAdminImageEnhancements(enhancementProductId);
  const enhancementLoading = enhancementQuery.isPending;
  const editProductQuery = useAdminProduct(editingProductId, Boolean(editingProduct));
  const productDetailLoading = editProductQuery.isPending || editProductQuery.isFetching;
  const productDetailError = editProductQuery.error
    ? catalogErrorMessage(editProductQuery.error, t("unableLoadProductImages"))
    : "";
  const hasSellingUnitCorrection = Boolean(
    editingProduct &&
    originalSellingUnit.current &&
    (editingProduct.price_unit !== originalSellingUnit.current.priceUnit ||
      Number(editingProduct.pieces_per_unit) !== originalSellingUnit.current.piecesPerUnit ||
      (editingProduct.price_unit === "custom"
        ? editingProduct.custom_unit_label.trim() || null
        : null) !== originalSellingUnit.current.customUnitLabel),
  );
  const localSellingUnitRecovery: SellingUnitRecoveryState | null = (() => {
    if (
      !editingProduct ||
      editingProductId === null ||
      !hasSellingUnitCorrection ||
      !access.can("catalog.prices.write")
    ) {
      return null;
    }
    const current = editProductQuery.data;
    if (!current || current.id !== editingProductId || editProductQuery.error) {
      return {
        productId: editingProductId,
        condition: "readiness_unknown",
        requestId:
          editProductQuery.error instanceof RequestError ? editProductQuery.error.requestId : null,
        source: "local",
      };
    }
    if (!hasExistingInventory(current)) return null;
    if (current.inventoryInitialized === false) {
      return {
        productId: editingProductId,
        condition: "not_initialized",
        requestId: null,
        source: "local",
      };
    }
    if (current.inventoryInitialized !== true) {
      return {
        productId: editingProductId,
        condition: "readiness_unknown",
        requestId: null,
        source: "local",
      };
    }
    return null;
  })();
  const activeSellingUnitRecovery =
    sellingUnitRecovery?.productId === editingProductId
      ? sellingUnitRecovery
      : localSellingUnitRecovery;

  useEffect(() => {
    if (!sellingUnitCorrectionConfirmed || !sellingUnitCorrectionReviewSnapshot) return;
    if (productDetailLoading || editProductQuery.error) {
      const requestError =
        editProductQuery.error instanceof RequestError ? editProductQuery.error : null;
      setSellingUnitCorrectionConfirmed(false);
      setSellingUnitCorrectionReviewSnapshot(null);
      setSellingUnitCorrectionError("");
      setSellingUnitRecovery(
        editProductQuery.error
          ? {
              productId: sellingUnitCorrectionReviewSnapshot.productId,
              condition: "readiness_unknown",
              requestId: requestError?.requestId ?? null,
              source: "refresh",
            }
          : null,
      );
      return;
    }
    const current = editProductQuery.data;
    const draft = editingProduct;
    if (!current || !draft || current.id !== sellingUnitCorrectionReviewSnapshot.productId) {
      setSellingUnitCorrectionConfirmed(false);
      setSellingUnitCorrectionReviewSnapshot(null);
      setSellingUnitRecovery({
        productId: sellingUnitCorrectionReviewSnapshot.productId,
        condition: "product_review_stale",
        requestId: null,
        source: "refresh",
      });
      return;
    }
    const difference = sellingUnitCorrectionSnapshotDifference(
      sellingUnitCorrectionReviewSnapshot,
      sellingUnitCorrectionSnapshot(current, draft),
    );
    if (!difference) return;
    setSellingUnitCorrectionConfirmed(false);
    setSellingUnitCorrectionReviewSnapshot(null);
    setSellingUnitCorrectionError("");
    setSellingUnitRecovery({
      productId: current.id,
      condition: difference,
      requestId: null,
      source: "refresh",
    });
  }, [
    editProductQuery.data,
    editProductQuery.error,
    editProductQuery.isFetching,
    editProductQuery.isPending,
    editingProduct,
    productDetailLoading,
    sellingUnitCorrectionConfirmed,
    sellingUnitCorrectionReviewSnapshot,
  ]);

  useEffect(() => {
    if (!enhancementQuery.data || enhancementProductId === null) return;
    setImageEnhancements(enhancementQuery.data.items);
  }, [enhancementProductId, enhancementQuery.data]);

  useEffect(() => {
    const detail = editProductQuery.data;
    const productId = editingProduct?.id;
    if (!detail || productId === undefined || detail.id !== productId) return;
    if (productFormDirtyRef.current) {
      if (detail.imageAssets) {
        setImageEnhancements(detail.imageAssets);
        setSelectedEnhancementIds(imageSelectionForReview(detail.imageAssets, imageReviewContext));
      }
      return;
    }
    originalSellingUnit.current = {
      priceUnit: detail.priceUnit,
      piecesPerUnit: storedPiecesPerUnit(detail),
      customUnitLabel:
        detail.priceUnit === "custom" ? detail.customUnitLabel?.trim() || null : null,
    };
    setEditingProduct((current) =>
      current?.id === detail.id
        ? {
            ...current,
            ...detail,
            ...commercialForm(detail),
            description: detail.description ?? current.description ?? "",
            sku: detail.sku ?? current.sku,
            price: String(detail.price),
            stock: String(detail.stock),
            show_stock_to_buyers:
              detail.show_stock_to_buyers ??
              detail.showStockToBuyers ??
              current.show_stock_to_buyers ??
              false,
            images:
              detail.imageAssets?.map((image) => image.originalUrl) ??
              normalizeProductImages(current, detail),
          }
        : current,
    );
    if (detail.imageAssets) {
      setImageEnhancements(detail.imageAssets);
      setSelectedEnhancementIds(imageSelectionForReview(detail.imageAssets, imageReviewContext));
    }
  }, [editProductQuery.data, editingProduct?.id, imageReviewContext, productFormDirty]);

  async function refreshCatalog() {
    await queryClient.invalidateQueries({ queryKey: ["admin", "catalog"] });
  }

  async function refreshCategories() {
    await queryClient.invalidateQueries({ queryKey: ["admin", "categories"] });
  }

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mediaQuery = window.matchMedia("(max-width: 1023px)");
    const updateViewport = () => setIsMobileViewport(mediaQuery.matches);
    updateViewport();
    mediaQuery.addEventListener("change", updateViewport);
    return () => mediaQuery.removeEventListener("change", updateViewport);
  }, []);

  useModalFocus(navigationRef, navOpen && isMobileViewport, onCloseNav);

  function handleMediaPickerSelect(urls: string[]) {
    if (!pickerTarget || !urls.length) return;
    const currentUrls =
      pickerTarget === "new" ? newProduct.image_urls : (editingProduct?.images ?? []);
    const nextUrls = Array.from(new Set([...currentUrls, ...urls]));
    if (nextUrls.length > 12) {
      setProductFormErrors((errors) => ({ ...errors, images: t("tooManyProductImages") }));
      setPickerTarget(null);
      return;
    }
    if (nextUrls.length !== currentUrls.length) updateProductFormDirty(true);
    setProductFormErrors((errors) => ({ ...errors, images: undefined }));
    if (pickerTarget === "new") {
      setNewProduct((current) => ({ ...current, image_urls: nextUrls }));
    } else {
      setEditingProduct((current) => (current ? { ...current, images: nextUrls } : null));
    }
    setPickerTarget(null);
  }

  function catalogErrorMessage(error: unknown, fallback: string, includeRequestReference = true) {
    if (error instanceof RequestError) {
      const localizedByCode: Record<string, string> = {
        CATEGORY_ALREADY_EXISTS: t("categoryAlreadyExists"),
        SKU_ALREADY_EXISTS: t("skuAlreadyExists"),
        CATEGORY_NOT_FOUND: t("categoryRequired"),
        CATEGORY_INACTIVE: t("categoryRequired"),
        CATEGORY_MAX_DEPTH: t("categoryInvalidMove"),
        CATEGORY_CYCLE: t("categoryInvalidMove"),
        CATEGORY_INVALID_MOVE: t("categoryInvalidMove"),
        CATEGORY_PARENT_NOT_FOUND: t("categoryRequired"),
        CATEGORY_HAS_CHILDREN: t("categoryHasChildren"),
        CATEGORY_HAS_PRODUCTS: t("categoryHasProducts"),
        CATEGORY_HAS_ACTIVE_PRODUCTS: t("categoryHasActiveProducts"),
        CATEGORY_NOT_SUBCATEGORY: t("categoryDeleteSubcategoryOnly"),
        PRODUCT_EDIT_CONFLICT: t("productEditConflict"),
        EXPECTED_UPDATED_AT_REQUIRED: t("catalogRefreshRequired"),
        SELLING_UNIT_CORRECTION_NO_CHANGE: t("sellingUnitCorrectionNoChange"),
        SELLING_UNIT_CORRECTION_PRICE_REVIEW_STALE: t("sellingUnitCorrectionPriceStale"),
        SELLING_UNIT_CORRECTION_INVENTORY_STALE: t("sellingUnitCorrectionInventoryStale"),
        SELLING_UNIT_CORRECTION_LEDGER_UNVERIFIED: t("sellingUnitCorrectionLedgerUnverified"),
        SELLING_UNIT_CORRECTION_NOT_INITIALIZED: t("sellingUnitCorrectionNotInitialized"),
        SELLING_UNIT_CORRECTION_STOCK_NOT_FREE: t("sellingUnitCorrectionStockNotFree"),
        SELLING_UNIT_CORRECTION_IN_FLIGHT: t("sellingUnitCorrectionInFlight"),
        INVENTORY_UNIT_CHANGE_NOT_EMPTY: t("sellingUnitCorrectionUseAction"),
        INVENTORY_UNIT_ACTIVE_PRICE_RULE: t("sellingUnitCorrectionActivePriceRule"),
        INVALID_PIECES_PER_UNIT: t("sellingUnitCorrectionInvalidBasis"),
        SELLING_UNIT_COUNT_MISMATCH: t("sellingUnitCorrectionInvalidBasis"),
        CUSTOM_UNIT_LABEL_REQUIRED: t("sellingUnitCorrectionInvalidLabel"),
        INVALID_CUSTOM_UNIT_LABEL: t("sellingUnitCorrectionInvalidLabel"),
        CUSTOM_UNIT_LABEL_NOT_ALLOWED: t("sellingUnitCorrectionInvalidLabel"),
        STOCK_BELOW_RESERVED: t("catalogStockReserved"),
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
        INVALID_PRODUCT_UPLOAD: t("expiredProductUpload"),
        EXPIRED_UPLOAD: t("expiredProductUpload"),
        OBJECT_STORAGE_UPLOAD_FAILED: t("objectStorageUploadFailed"),
      };
      if (error.status === 0) return t("catalogSaveUncertain");
      if (error.code && localizedByCode[error.code])
        return `${localizedByCode[error.code]}${includeRequestReference && error.requestId ? ` (${error.requestId})` : ""}`;
      const localizedStableError = localizeErrorCode(
        language,
        error.code,
        includeRequestReference ? error.requestId : null,
      );
      if (localizedStableError) return localizedStableError;
      return includeRequestReference
        ? t("errorGeneric", { requestId: error.requestId || "—" })
        : fallback;
    }
    return error instanceof Error ? error.message : fallback;
  }

  async function copyProductRequestReference() {
    if (!productEditorRequestId) return;
    setProductReferenceCopied(false);
    setProductReferenceCopyFailed(false);
    try {
      await navigator.clipboard.writeText(productEditorRequestId);
      setProductReferenceCopied(true);
    } catch {
      setProductReferenceCopyFailed(true);
      productReferenceInputRef.current?.focus();
    }
  }

  function updateQuery(updates: Record<string, AdminQueryUpdate>, replace = true) {
    const query = updateAdminQuery(location.search, updates);
    const destination = `${location.pathname}${query ? `?${query}` : ""}`;
    navigate(destination, { replace });
  }

  function categoryProductsHref(
    category: ProductCategory,
    activity: "active" | "all",
  ): string | null {
    if (access.state !== "ready" || !access.can("catalog.read")) return null;
    const query = updateAdminQuery(location.search, {
      section: "catalog",
      catalogView: "products",
      catalogSearch: "",
      catalogCategory: category.name,
      catalogStock: false,
      catalogActivity: activity,
      catalogPage: 1,
      productId: undefined,
      reviewImageId: undefined,
      reviewIntent: undefined,
    });
    return `${location.pathname}?${query}`;
  }

  function setSection(next: AdminSection) {
    updateQuery({
      section: next,
      productId: next === "catalog" ? (selectedProductId ?? undefined) : undefined,
      mediaAssetId: next === "media" ? (mediaAssetId ?? undefined) : undefined,
      orderPage: next === "orders" ? 1 : undefined,
    });
  }

  function openOverviewBuyerReview() {
    const query = updateAdminQuery(location.search, {
      section: "buyers",
      buyerSearch: "",
      buyerStatus: "",
      buyerPage: undefined,
    });
    navigate(`${location.pathname}${query ? `?${query}` : ""}`, { replace: false });
  }

  function openSubmittedOrders() {
    const query = updateAdminQuery(location.search, {
      section: "orders",
      orderSearch: "",
      orderStatus: "submitted",
      orderPage: undefined,
    });
    navigate(`${location.pathname}${query ? `?${query}` : ""}`, { replace: false });
  }

  function openProductDetails(product: AdminProductDetail) {
    updateQuery({
      section: "catalog",
      productId: product.id,
      reviewImageId: undefined,
      reviewIntent: undefined,
    });
  }

  function closeProductDetails() {
    updateQuery({ productId: undefined, reviewImageId: undefined, reviewIntent: undefined });
  }

  function clearMediaAssetSelection() {
    updateQuery({ mediaAssetId: undefined });
  }

  function setBuyerSearch(value: string) {
    updateQuery({ buyerId: undefined, buyerSearch: value, buyerPage: 1 });
  }
  function setBuyerStatus(value: string) {
    updateQuery({ buyerId: undefined, buyerStatus: value, buyerPage: 1 });
  }
  function setOrderSearch(value: string) {
    updateQuery({ orderNumber: undefined, orderSearch: value, orderPage: 1 });
  }
  function setOrderStatus(value: string) {
    updateQuery({ orderNumber: undefined, orderStatus: value, orderPage: 1 });
  }
  function setCatalogSearch(value: string) {
    updateQuery({ catalogSearch: value, catalogPage: 1 });
  }
  function setCatalogCategory(value: string) {
    updateQuery({ catalogCategory: value, catalogPage: 1 });
  }
  function setCatalogStock(value: boolean) {
    updateQuery({ catalogStock: value ? "in" : undefined, catalogPage: 1 });
  }
  function setCatalogActivity(value: "active" | "archived" | "all") {
    updateQuery({ catalogActivity: value, catalogPage: 1 });
  }
  function clearCatalogFilters() {
    updateQuery({
      catalogSearch: "",
      catalogCategory: "",
      catalogStock: false,
      catalogActivity: "active",
      catalogPage: 1,
    });
  }

  useEffect(() => {
    return () => {
      pendingPreviews.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [pendingPreviews]);

  useEffect(
    () => () => {
      uploadController.current?.abort();
    },
    [],
  );

  useEffect(() => {
    const sku = showAddProduct && newProductId === null ? newProduct.sku : editingProduct?.sku;
    const excludeProductId =
      showAddProduct && newProductId === null ? undefined : editingProduct?.id;
    if (!sku?.trim() || (!showAddProduct && !canWriteCatalog)) {
      setSkuAvailable(null);
      return;
    }
    setSkuAvailable(null);
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response =
          excludeProductId === undefined
            ? await checkSkuAvailability(sku.trim(), controller.signal)
            : await checkSkuAvailability(sku.trim(), controller.signal, excludeProductId);
        setSkuAvailable(response.available);
      } catch (error) {
        if (!isAbortError(error, controller.signal)) setSkuAvailable(null);
      }
    }, 350);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    showAddProduct,
    newProductId,
    newProduct.sku,
    editingProduct?.id,
    editingProduct?.sku,
    access.principalKey,
    access.data?.access_version,
    canWriteCatalog,
  ]);

  async function applyBuyerStatus(request: BuyerStatusRequest, reason?: string) {
    if (buyerActionInFlight.current || buyerStatusNeedsReview) return;
    if (!access.can("buyers.manage")) {
      setStatusRequest(null);
      setBuyerFeedback({ request, kind: "error", message: "buyerStatusPermissionChanged" });
      return;
    }
    buyerActionInFlight.current = true;
    setBuyerActionId(request.id);
    setBuyerFeedback(null);
    setStatusReasonError(null);
    try {
      let result: Awaited<ReturnType<typeof updateBuyerStatus>>;
      try {
        result = await updateBuyerStatus(request.id, request.status, reason, request.currentStatus);
      } catch (cause) {
        const error = cause instanceof RequestError ? cause : null;
        const status = error?.status ?? 0;
        if (statusRequest && status === 422) {
          if (error?.code === "BUYER_STATUS_REASON_REQUIRED") {
            setStatusReasonError("buyerStatusReasonRequired");
            return;
          }
          if (
            error?.code === "BUYER_STATUS_REASON_TOO_LONG" ||
            error?.fieldErrors.some(({ field }) => field === "reason")
          ) {
            setStatusReasonError("buyerStatusReasonTooLong");
            return;
          }
        }
        const unknown = status < 400 || status >= 500 || status === 408 || status === 429;
        const stale =
          status === 409 || status === 404 || error?.code === "BUYER_STATUS_REASON_REQUIRED";
        setStatusRequest(null);
        setBuyerFeedback({
          request,
          kind: "error",
          requestId: error?.requestId,
          review: unknown || stale,
          message: unknown
            ? "buyerStatusUnconfirmed"
            : status === 401 || status === 403
              ? "buyerStatusPermissionChanged"
              : stale
                ? "buyerStatusChanged"
                : "unableUpdateBuyer",
        });
        return;
      }
      setStatusRequest(null);
      setStatusReason("");
      const feedback: BuyerStatusFeedback = {
        request,
        kind: "confirmed",
        queued: result.notification_queued === true,
        cleanupPending: result.cleanup_status === "cleanup_pending",
      };
      setBuyerFeedback(feedback);
      const refreshed = await Promise.allSettled([
        buyerQuery.refetch({ throwOnError: true }),
        Promise.resolve().then(onPortalRefresh),
      ]);
      if (refreshed.some(({ status }) => status === "rejected")) {
        setBuyerFeedback({ ...feedback, refreshFailed: true });
      }
    } finally {
      buyerActionInFlight.current = false;
      setBuyerActionId(null);
    }
  }

  async function reviewBuyerStatus() {
    if (buyerActionInFlight.current || buyerFeedback?.kind !== "error" || !buyerFeedback.review)
      return;
    const feedback = buyerFeedback;
    buyerActionInFlight.current = true;
    setBuyerActionId(feedback.request.id);
    try {
      const [result] = await Promise.all([
        getBuyers({ buyerId: feedback.request.id }),
        buyerQuery.refetch({ throwOnError: true }),
      ]);
      const buyer = result.buyers.find(({ id }) => id === feedback.request.id);
      setBuyerFeedback({
        request: feedback.request,
        kind: "reviewed",
        status: buyer?.status ?? null,
      });
    } catch {
      setBuyerFeedback({ ...feedback, reviewFailed: true });
    } finally {
      buyerActionInFlight.current = false;
      setBuyerActionId(null);
    }
  }

  function requestBuyerStatus(
    id: number,
    status: "active" | "suspended" | "disabled" | "rejected",
    business: string,
    currentStatus: string,
  ) {
    const request = { id, status, business, currentStatus };
    if (buyerActionInFlight.current || buyerStatusNeedsReview) return;
    const reapprovingRejectedBuyer = status === "active" && currentStatus === "rejected";
    if (status === "active" && !reapprovingRejectedBuyer) {
      void applyBuyerStatus(request);
      return;
    }
    setBuyerFeedback(null);
    setStatusReason("");
    setStatusReasonError(null);
    setStatusRequest(request);
  }

  async function confirmBuyerStatus(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!statusRequest) return;
    const reason = statusReason.trim();
    if (!reason || reason.length > 500) {
      setStatusReasonError(reason ? "buyerStatusReasonTooLong" : "buyerStatusReasonRequired");
      return;
    }
    await applyBuyerStatus(statusRequest, reason);
  }

  async function handleAddProduct(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!access.canAll("catalog.write", "catalog.prices.write", "inventory.adjust")) return;
    if (newProductId !== null || imageUploading || productSaving || productCreateInFlight.current)
      return;
    const errors = validateProductForm(newProduct);
    reportProductValidation(errors);
    if (Object.keys(errors).length || skuAvailable === false) return;
    productCreateInFlight.current = true;
    setProductEditorRequestId(null);
    setProductReferenceCopied(false);
    setProductSaving(true);
    try {
      setCatalogError("");
      setProductNotice("");
      const response = await upsertProduct({
        ...newProduct,
        sku: newProduct.sku.trim() ? newProduct.sku.trim() : undefined,
        ...sellingUnitPayload(newProduct),
        price: newProduct.price.trim(),
        ...commercialPayload(newProduct),
        stock: newProduct.stock.trim() ? Number(newProduct.stock) : 0,
        image_urls: newProduct.image_urls,
        additional_category_ids: newProduct.additional_category_ids,
        staged_upload_ids: stagedUploads.map((upload) => upload.id),
        localized: newProduct.localized ?? undefined,
      });
      setStagedUploads([]);
      const generatedSku = response.product.sku;
      setNewProductId(response.product.id);
      updateProductFormDirty(false);
      setSkuAvailable(null);
      setProductFormErrors({});
      if (!newProduct.sku.trim() && generatedSku) {
        // Show the server-generated SKU read-only in the open dialog; the form
        // resets to empty when the dialog closes.
        setNewProduct((product) => ({ ...product, sku: generatedSku }));
        setProductNotice(t("skuAutoGenerated", { sku: generatedSku }));
      }
      setImageEnhancements(response.product.imageAssets ?? []);
      setSelectedEnhancementIds((response.product.imageAssets ?? []).map((image) => image.imageId));
      queryClient.setQueryData(queryKeys.adminProduct(response.product.id), response.product);
      await Promise.allSettled([refreshCatalog(), onPortalRefresh()]);
    } catch (error) {
      setProductEditorRequestId(error instanceof RequestError ? error.requestId : null);
      setProductReferenceCopied(false);
      const hasUnmappedFields = reportServerProductErrors(error, newProduct);
      setCatalogError(
        hasUnmappedFields
          ? t("catalogFieldRejectionSummary")
          : catalogErrorMessage(error, t("unableSaveProduct"), false),
      );
    } finally {
      productCreateInFlight.current = false;
      setProductSaving(false);
    }
  }

  function reportServerProductErrors(
    error: unknown,
    form?: Pick<ProductFormState, "price_unit" | "pieces_per_unit" | "custom_unit_label">,
  ): boolean {
    if (!(error instanceof RequestError)) return false;
    const errors: ProductFormErrors = {};
    let hasUnmappedFields = error.code === "VALIDATION_ERROR" && error.fieldErrors.length === 0;
    for (const entry of error.fieldErrors) {
      const field =
        entry.code === "SELLING_UNIT_COUNT_MISMATCH" && form?.price_unit === "each"
          ? "price_unit"
          : /^(image_urls|staged_upload_ids)(?:\.\d+)?$/.test(entry.field)
            ? "images"
            : entry.field;
      if (
        /^(sku|name|description|category|additional_category_ids|pack|price|price_unit|pieces_per_unit|custom_unit_label|stock|low_stock_threshold|old_price|offer_price|offer_starts_at|offer_ends_at|badge|minimum_order|order_increment|max_quantity|featured_rank|images|localized\.(en|ta|si)\.(name|description|pack))$/.test(
          field,
        )
      ) {
        let message = t("catalogInvalidField");
        if (field === "sku" && entry.code === "SKU_ALREADY_EXISTS") {
          message = t("skuAlreadyExists");
        } else if (entry.code === "string_too_long") {
          const textField = field.startsWith("localized.")
            ? field.slice(field.lastIndexOf(".") + 1)
            : field;
          const constraint = PRODUCT_TEXT_LIMITS[textField as keyof typeof PRODUCT_TEXT_LIMITS];
          if (constraint) {
            message = t("catalogTextTooLong", {
              field: t(constraint.label),
              maximum: constraint.maximum,
            });
          }
        } else if (
          ["price", "old_price", "offer_price"].includes(field) &&
          ["decimal_max_digits", "decimal_max_places"].includes(entry.code ?? "")
        ) {
          message = t("moneyFormatInvalid");
        } else if (field === "price" && entry.code === "greater_than") {
          message = t("pricePositiveRequired");
        } else if (field === "old_price" && entry.code === "greater_than_equal") {
          message = t("previousPriceNonNegative");
        } else if (field === "offer_price" && entry.code === "greater_than") {
          message = t("offerPricePositiveRequired");
        } else if (entry.code === "MAX_BELOW_MINIMUM") {
          message = t("catalogOrderingInvalid");
        } else if (
          [
            "stock",
            "minimum_order",
            "order_increment",
            "max_quantity",
            "featured_rank",
            "low_stock_threshold",
            "pieces_per_unit",
          ].includes(field) &&
          [
            "int_parsing",
            "int_type",
            "int_from_float",
            "greater_than",
            "greater_than_equal",
            "less_than",
            "less_than_equal",
          ].includes(entry.code ?? "")
        ) {
          message = productIntegerRangeMessage(
            ["stock", "featured_rank", "low_stock_threshold"].includes(field) ? 0 : 1,
          );
        }
        const countError = [
          "SELLING_UNIT_COUNT_REQUIRED",
          "INVALID_PIECES_PER_UNIT",
          "SELLING_UNIT_COUNT_MISMATCH",
        ].includes(entry.code ?? "");
        const customLabelError = [
          "CUSTOM_UNIT_LABEL_REQUIRED",
          "INVALID_CUSTOM_UNIT_LABEL",
          "CUSTOM_UNIT_LABEL_NOT_ALLOWED",
        ].includes(entry.code ?? "");
        const priceReviewError = [
          "PRICE_UNIT_REQUIRES_PRICE_STOCK",
          "SELLING_UNIT_PRICE_REVIEW_REQUIRED",
          "SELLING_UNIT_OFFER_REVIEW_REQUIRED",
        ].includes(entry.code ?? "");
        if (entry.code === "OFFER_INVALID_PRICE") message = t("offerPricePositiveAndBelowRegular");
        else if (entry.code === "OFFER_FIELDS_INCOMPLETE") message = t("offerFieldsIncomplete");
        else if (entry.code === "OFFER_LEGACY_CONFLICT") message = t("offerLegacyConflict");
        else if (entry.code === "OFFER_INVALID_WINDOW") message = t("offerEndAfterStartColombo");
        else if (entry.code === "OFFER_END_IN_PAST") message = t("offerEndFutureColombo");
        else if (entry.code === "OFFER_TZ_REQUIRED") message = t("offerDateInvalidColombo");
        else if (entry.code?.startsWith("OFFER_")) message = t("scheduledOfferInvalid");
        else if (entry.code === "STOCK_BELOW_RESERVED") message = t("catalogStockReserved");
        else if (entry.code === "PRICE_UNIT_RESERVED_STOCK") message = t("priceUnitReservedStock");
        else if (entry.code === "SELLING_UNIT_COUNT_MISMATCH")
          message = t("sellingUnitFixedCountMismatch");
        else if (countError) message = productIntegerRangeMessage(1);
        else if (entry.code === "CUSTOM_UNIT_LABEL_REQUIRED")
          message = t("customSellingUnitNameRequired");
        else if (entry.code === "INVALID_CUSTOM_UNIT_LABEL")
          message = t("customSellingUnitNameInvalid");
        else if (entry.code === "CUSTOM_UNIT_LABEL_NOT_ALLOWED")
          message = t("customSellingUnitLabelNotAllowed");
        else if (customLabelError) message = t("customSellingUnitNameInvalid");
        else if (priceReviewError) message = t("priceUnitChangeWarning");
        errors[field as keyof ProductFormErrors] = message;
      } else hasUnmappedFields = true;
    }
    if (!Object.keys(errors).length && error.code) {
      const field =
        error.code === "SKU_ALREADY_EXISTS"
          ? "sku"
          : error.code === "CATEGORY_NOT_FOUND" || error.code === "CATEGORY_INACTIVE"
            ? "category"
            : error.code === "STOCK_BELOW_RESERVED"
              ? "stock"
              : error.code === "PRICE_UNIT_RESERVED_STOCK"
                ? "price_unit"
                : null;
      if (field)
        errors[field] =
          error.code === "PRICE_UNIT_RESERVED_STOCK"
            ? t("priceUnitReservedStock")
            : catalogErrorMessage(error, t("catalogInvalidField"));
    }
    if (Object.keys(errors).length) reportProductValidation(errors);
    return hasUnmappedFields;
  }

  function validateProductForm(
    form: Omit<ProductFormState, "image_urls">,
    requireSku = false,
  ): ProductFormErrors {
    const errors: ProductFormErrors = {};
    // Blank SKUs are generated only when creating; edits must retain a SKU.
    if (!form.sku.trim() && requireSku) errors.sku = t("skuRequired");
    if (!form.name.trim()) errors.name = t("productNameRequired");
    if (!form.category.trim()) errors.category = t("categoryRequired");
    const lowStockThreshold = form.low_stock_threshold?.trim();
    if (
      lowStockThreshold &&
      (!/^\d+$/.test(lowStockThreshold) ||
        !Number.isSafeInteger(Number(lowStockThreshold)) ||
        Number(lowStockThreshold) > PRODUCT_INTEGER_MAX)
    ) {
      errors.low_stock_threshold = productIntegerRangeMessage(0);
    }
    if (!isPriceUnit(form.price_unit)) errors.price_unit = t("catalogInvalidField");
    if (form.price_unit !== "each") {
      if (
        !/^\d+$/.test(form.pieces_per_unit) ||
        Number(form.pieces_per_unit) < 1 ||
        Number(form.pieces_per_unit) > PRODUCT_INTEGER_MAX
      ) {
        errors.pieces_per_unit = productIntegerRangeMessage(1);
      }
      const fixedPieceCount = LEGACY_FIXED_PIECES[form.price_unit];
      if (
        !errors.pieces_per_unit &&
        fixedPieceCount !== undefined &&
        Number(form.pieces_per_unit) !== fixedPieceCount
      ) {
        errors.pieces_per_unit = t("sellingUnitFixedCountMismatch");
      }
      if (form.price_unit === "custom") {
        const unitName = form.custom_unit_label.trim();
        if (!unitName) {
          errors.custom_unit_label = t("customSellingUnitNameRequired");
        } else if (
          unitName !== form.custom_unit_label ||
          unitName.length > 40 ||
          /\p{C}/u.test(unitName)
        ) {
          errors.custom_unit_label = t("customSellingUnitNameInvalid");
        }
      }
    }
    const moneyValid = (value: string) => /^-?\d{1,12}(?:\.\d{1,2})?$/.test(value.trim());
    if (!moneyValid(form.price)) errors.price = t("moneyFormatInvalid");
    else if (Number(form.price) <= 0) errors.price = t("pricePositiveRequired");
    if (form.old_price?.trim()) {
      if (!moneyValid(form.old_price)) errors.old_price = t("moneyFormatInvalid");
      else if (Number(form.old_price) < 0) errors.old_price = t("previousPriceNonNegative");
    }
    if (form.offer_price || form.offer_starts_at || form.offer_ends_at) {
      const start = colomboInputToUtc(form.offer_starts_at ?? "");
      const end = colomboInputToUtc(form.offer_ends_at ?? "");
      if (!form.offer_price?.trim()) errors.offer_price = t("offerPriceRequired");
      else if (!moneyValid(form.offer_price)) errors.offer_price = t("moneyFormatInvalid");
      else if (Number(form.offer_price) <= 0) errors.offer_price = t("offerPricePositiveRequired");
      else if (Number(form.offer_price) >= Number(form.price))
        errors.offer_price = t("offerPriceBelowRegular");
      if (form.old_price?.trim()) errors.old_price = t("offerLegacyConflict");
      if (!form.offer_starts_at?.trim()) errors.offer_starts_at = t("offerStartRequired");
      else if (!start) errors.offer_starts_at = t("offerDateInvalidColombo");
      const stored = editingProduct;
      const unchanged =
        stored &&
        form.offer_starts_at === utcToColomboInput(stored.offerStartsAt) &&
        form.offer_ends_at === utcToColomboInput(stored.offerEndsAt) &&
        form.offer_price === String(stored.offerPrice);
      if (!form.offer_ends_at?.trim()) errors.offer_ends_at = t("offerEndRequired");
      else if (!end) errors.offer_ends_at = t("offerDateInvalidColombo");
      else if (!unchanged && start && end <= start)
        errors.offer_ends_at = t("offerEndAfterStartColombo");
      else if (!unchanged && Date.parse(end) <= Date.now())
        errors.offer_ends_at = t("offerEndFutureColombo");
    }
    for (const [field, fallback, minimum] of [
      ["stock", "0", 0],
      ["minimum_order", "1", 1],
      ["order_increment", "1", 1],
      ["featured_rank", "100", 0],
      ["max_quantity", "", 1],
    ] as const) {
      const value = form[field]?.trim() || fallback;
      if (
        form[field] !== undefined &&
        !form[field]?.trim() &&
        field !== "stock" &&
        field !== "max_quantity"
      ) {
        errors[field] = productIntegerRangeMessage(minimum);
        continue;
      }
      if (!value && field === "max_quantity") continue;
      if (!/^\d+$/.test(value) || Number(value) < minimum || Number(value) > PRODUCT_INTEGER_MAX)
        errors[field] = productIntegerRangeMessage(minimum);
    }
    if (form.max_quantity?.trim() && Number(form.max_quantity) < Number(form.minimum_order || 1))
      errors.max_quantity = t("catalogOrderingInvalid");
    for (const field of Object.keys(PRODUCT_TEXT_LIMITS) as Array<
      keyof typeof PRODUCT_TEXT_LIMITS
    >) {
      const constraint = PRODUCT_TEXT_LIMITS[field];
      if (productTextLength(form[field] ?? "", constraint.trim) > constraint.maximum) {
        errors[field] = t("catalogTextTooLong", {
          field: t(constraint.label),
          maximum: constraint.maximum,
        });
      }
    }
    for (const locale of ["en", "ta", "si"] as const) {
      for (const field of ["name", "description", "pack"] as const) {
        const value = form.localized?.[locale]?.[field] ?? "";
        const constraint = PRODUCT_TEXT_LIMITS[field];
        if (productTextLength(value, constraint.trim) > constraint.maximum) {
          errors[`localized.${locale}.${field}`] = t("catalogTextTooLong", {
            field: t(constraint.label),
            maximum: constraint.maximum,
          });
        }
      }
    }
    return errors;
  }

  function reportProductValidation(errors: ProductFormErrors) {
    setProductFormErrors(errors);
    if (Object.keys(errors).length) setProductValidationAttempt((attempt) => attempt + 1);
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
    setStagedUploads((current) => current.filter((upload) => !ids.includes(upload.id)));
  }

  function removeStagedImage(url: string) {
    const upload = stagedUploads.find((item) => item.url === url);
    if (upload) void releaseStaged([upload.id]);
  }

  function closeEditProduct() {
    if (productSaving) return;
    reopenProductIdAfterEdit.current = null;
    uploadController.current?.abort();
    dialogGeneration.current += 1;
    setImageUploading(false);
    void releaseStaged();
    setEditingProduct(null);
    clearPendingPreviews();
    setImageEnhancements([]);
    setSelectedEnhancementIds([]);
    setImageReviewContext(null);
    setEnhancementAction(false);
    setProductFormErrors({});
    setProductValidationAttempt(0);
    setProductConflict(false);
    setProductConflictReloadConfirm(false);
    setProductConflictRefreshError("");
    setProductConflictGuidanceRequestId(null);
    updateProductFormDirty(false);
  }

  function closeAddProduct() {
    if (productSaving) return;
    const shouldRefreshCatalog = newProductId !== null;
    uploadController.current?.abort();
    dialogGeneration.current += 1;
    setImageUploading(false);
    void releaseStaged();
    setShowAddProduct(false);
    setNewProductId(null);
    setImageEnhancements([]);
    setSelectedEnhancementIds([]);
    setImageReviewContext(null);
    setEnhancementAction(false);
    clearPendingPreviews();
    setProductFormErrors({});
    setProductValidationAttempt(0);
    setSkuAvailable(null);
    setProductNotice("");
    updateProductFormDirty(false);
    setNewProduct({
      sku: "",
      name: "",
      description: "",
      category: "",
      additional_category_ids: [],
      pack: "",
      price_unit: "each",
      pieces_per_unit: "1",
      custom_unit_label: "",
      price: "",
      stock: "",
      show_stock_to_buyers: false,
      image_urls: [],
      localized: {},
    });
    if (shouldRefreshCatalog) {
      void refreshCatalog();
    }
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
    if (!access.can("media.write")) return;
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;
    if (newProduct.image_urls.length + pendingPreviews.length + files.length > 12) {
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
    if (files.some((file) => !file.type.match(/^image\/(jpeg|png|webp|avif)$/))) {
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
      setPendingPreviews((prev) => prev.filter((blob) => !blobs.includes(blob)));
      blobs.forEach((url) => URL.revokeObjectURL(url));
      setNewProduct((product) => ({
        ...product,
        image_urls: [...product.image_urls, ...response.items.map((item) => item.publicUrl)],
      }));
    } catch (error) {
      setPendingPreviews((prev) => prev.filter((blob) => !blobs.includes(blob)));
      blobs.forEach((url) => URL.revokeObjectURL(url));
      if (!isAbortError(error, controller.signal))
        setProductFormErrors((errors) => ({
          ...errors,
          images: catalogErrorMessage(error, t("unableSaveProduct")),
        }));
    } finally {
      if (generation === dialogGeneration.current) {
        setImageUploading(false);
        if (uploadController.current === controller) uploadController.current = null;
      }
      e.target.value = "";
    }
  }

  async function handleCreateCategory(
    event: React.SubmitEvent<HTMLFormElement>,
    parentId?: number | null,
  ) {
    if (!access.can("categories.write")) return;
    event.preventDefault();
    const name = newCategoryName.trim();
    if (!name) return;
    if (categorySaving) return;
    setCatalogError("");
    setCategorySaving(true);
    try {
      await createCategory(
        name,
        Object.fromEntries(
          Object.entries(newCategoryLocalized).filter(([, value]) => value.trim()),
        ) as Record<Language, string>,
        parentId,
      );
      setNewCategoryName("");
      setNewCategoryLocalized({ en: "", si: "", ta: "" });
      await refreshCategories();
      return true;
    } catch (error) {
      setCatalogError(catalogErrorMessage(error, t("unableSaveCategory")));
      return false;
    } finally {
      setCategorySaving(false);
    }
  }

  async function requestImageEnhancements(force = false, imageIds = selectedEnhancementIds) {
    if (!access.can("media.write")) return;
    const productId = newProductId ?? editingProduct?.id;
    if (productSaving || !productId || enhancementActionRef.current || imageIds.length === 0)
      return;
    const generation = dialogGeneration.current;
    enhancementActionRef.current = true;
    setEnhancementAction(true);
    try {
      setCatalogError("");
      const response = await queueImageEnhancements(productId, {
        force,
        image_ids: imageIds,
      });
      if (generation === dialogGeneration.current) {
        setImageEnhancements(response.items);
        queryClient.setQueryData(queryKeys.adminImageEnhancements(productId), {
          items: response.items,
        });
      }
    } catch (error) {
      if (generation === dialogGeneration.current)
        setCatalogError(error instanceof Error ? error.message : t("unableQueueImageEnhancements"));
    } finally {
      enhancementActionRef.current = false;
      if (generation === dialogGeneration.current) setEnhancementAction(false);
    }
  }

  async function reviewEnhancements(decision: "approve" | "reject", imageIds: number[]) {
    if (!access.can("media.write")) return;
    const productId = newProductId ?? editingProduct?.id;
    if (productSaving || !productId || enhancementReviewAction || imageIds.length === 0) return;
    const generation = dialogGeneration.current;
    setEnhancementReviewAction(true);
    try {
      setCatalogError("");
      const assetsById = new Map(imageEnhancements.map((item) => [item.imageId, item]));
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
      const response = await reviewImageEnhancements(productId, imageIds, decision, expected);
      if (generation === dialogGeneration.current) {
        setImageEnhancements(response.items);
        queryClient.setQueryData(queryKeys.adminImageEnhancements(productId), {
          items: response.items,
        });
      }
      await onPortalRefresh();
    } catch (error) {
      if (generation === dialogGeneration.current)
        setCatalogError(
          error instanceof Error ? error.message : t("unableReviewImageEnhancements"),
        );
    } finally {
      if (generation === dialogGeneration.current) setEnhancementReviewAction(false);
    }
  }

  function normalizeProductImages(
    product: { image?: string | null; images?: string[] },
    detail?: { image?: string | null; images?: string[] },
  ) {
    return Array.from(
      new Set(
        [...(detail?.images ?? []), detail?.image, ...(product.images ?? []), product.image].filter(
          (url): url is string => Boolean(url),
        ),
      ),
    );
  }

  function openEditProduct(product: AdminProductDetail, review: ImageReviewContext | null = null) {
    if (
      ![
        "catalog.write",
        "catalog.prices.write",
        "inventory.adjust",
        "inventory.alerts.manage",
        "media.write",
      ].some(access.can)
    )
      return;
    ++dialogGeneration.current;
    setCatalogError("");
    setProductValidationAttempt(0);
    setProductConflict(false);
    setProductConflictReloadConfirm(false);
    setProductConflictRefreshError("");
    setProductConflictGuidanceRequestId(null);
    setSellingUnitCorrectionOpen(false);
    setSellingUnitRecovery(null);
    setSellingUnitRefreshPending(false);
    sellingUnitRefreshInFlight.current = false;
    setSellingUnitCorrectionReason("");
    setSellingUnitCorrectionConfirmed(false);
    setSellingUnitCorrectionReviewSnapshot(null);
    setSellingUnitCorrectionError("");
    setSellingUnitCorrectionReasonError("");
    originalSellingUnit.current = {
      priceUnit: product.priceUnit,
      piecesPerUnit: storedPiecesPerUnit(product),
      customUnitLabel:
        product.priceUnit === "custom" ? product.customUnitLabel?.trim() || null : null,
    };
    updateProductFormDirty(false);
    const imageAssets = product.imageAssets ?? [];
    const reviewTarget =
      review && imageAssets.some((image) => image.imageId === review.imageId) ? review : null;
    setEditingProduct({
      ...product,
      ...commercialForm(product),
      description: product.description ?? "",
      additional_category_ids: product.additionalCategoryIds ?? [],
      price: String(product.price),
      stock: String(product.stock),
      low_stock_threshold:
        product.lowStockThreshold == null ? "" : String(product.lowStockThreshold),
      show_stock_to_buyers: product.show_stock_to_buyers ?? product.showStockToBuyers ?? false,
      active: product.active ?? true,
      images:
        product.imageAssets?.map((image) => image.originalUrl) ?? normalizeProductImages(product),
    });
    setImageEnhancements(imageAssets);
    setImageReviewContext(review);
    setSelectedEnhancementIds(
      review
        ? reviewTarget
          ? [reviewTarget.imageId]
          : []
        : imageAssets.map((image) => image.imageId),
    );
  }

  async function refreshProductConflict(action: "reload" | "reapply") {
    const productId = editingProductId;
    if (
      productId === null ||
      access.state !== "ready" ||
      !access.can("catalog.read") ||
      productConflictRefreshPending
    ) {
      return;
    }
    const generation = dialogGeneration.current;
    setProductConflictRefreshPending(true);
    setProductConflictRefreshError("");
    try {
      const result = await editProductQuery.refetch();
      const freshProduct = result.error ? null : result.data;
      if (generation !== dialogGeneration.current || editingProductId !== productId) {
        return;
      }
      if (!freshProduct || freshProduct.id !== productId || !freshProduct.updatedAt) {
        setProductConflictRefreshError(
          catalogErrorMessage(
            result.error ?? new Error(t("unableLoadProductImages")),
            t("unableLoadProductImages"),
          ),
        );
        setProductConflictGuidanceRequestId(
          result.error instanceof RequestError ? result.error.requestId : null,
        );
        return;
      }
      setProductConflictGuidanceRequestId(null);
      if (action === "reload") {
        await releaseStaged();
        openEditProduct(freshProduct);
        return;
      }
      setEditingProduct((current) =>
        current?.id === productId ? { ...current, updatedAt: freshProduct.updatedAt } : current,
      );
      setProductConflict(false);
      setCatalogError(t("catalogDraftReview"));
    } catch (error) {
      if (generation === dialogGeneration.current) {
        setProductConflictRefreshError(catalogErrorMessage(error, t("unableLoadProductImages")));
        setProductConflictGuidanceRequestId(error instanceof RequestError ? error.requestId : null);
      }
    } finally {
      if (generation === dialogGeneration.current) setProductConflictRefreshPending(false);
    }
  }

  function requestProductConflictReload() {
    if (productFormDirtyRef.current) {
      setProductConflictReloadConfirm(true);
      return;
    }
    void refreshProductConflict("reload");
  }

  function openSellingUnitCorrection(preserveReason = false) {
    const current = editProductQuery.data;
    if (
      !editingProduct ||
      !current ||
      current.id !== editingProduct.id ||
      current.inventoryInitialized !== true ||
      !hasExistingInventory(current) ||
      !access.can("catalog.prices.write") ||
      productDetailLoading ||
      editProductQuery.error ||
      productSaving ||
      imageUploading
    ) {
      return;
    }
    if (!preserveReason) setSellingUnitCorrectionReason("");
    setSellingUnitRecovery(null);
    setSellingUnitCorrectionConfirmed(false);
    setSellingUnitCorrectionReviewSnapshot(null);
    setSellingUnitCorrectionError("");
    setSellingUnitCorrectionReasonError("");
    setSellingUnitCorrectionOpen(true);
  }

  function keepCurrentSellingUnit() {
    const original = originalSellingUnit.current;
    const productId = editingProductId;
    if (!original || productId === null || productSaving || imageUploading) return;
    setEditingProduct((current) =>
      current?.id === productId
        ? {
            ...current,
            price_unit: original.priceUnit as PriceUnit,
            pieces_per_unit: String(original.piecesPerUnit),
            custom_unit_label: original.customUnitLabel ?? "",
          }
        : current,
    );
    setSellingUnitRecovery(null);
    setSellingUnitCorrectionOpen(false);
    setSellingUnitCorrectionConfirmed(false);
    setSellingUnitCorrectionReviewSnapshot(null);
    setSellingUnitCorrectionError("");
    setSellingUnitCorrectionReasonError("");
  }

  function useCurrentSavedSellingUnit() {
    const current = editProductQuery.data;
    const productId = editingProductId;
    if (
      productId === null ||
      !current ||
      current.id !== productId ||
      !current.updatedAt ||
      editProductQuery.error ||
      productSaving ||
      imageUploading
    ) {
      return;
    }
    originalSellingUnit.current = {
      priceUnit: current.priceUnit,
      piecesPerUnit: storedPiecesPerUnit(current),
      customUnitLabel:
        current.priceUnit === "custom" ? current.customUnitLabel?.trim() || null : null,
    };
    setEditingProduct((draft) =>
      draft?.id === productId
        ? {
            ...draft,
            price_unit: current.priceUnit,
            pieces_per_unit: String(storedPiecesPerUnit(current)),
            custom_unit_label: current.customUnitLabel ?? "",
          }
        : draft,
    );
    setSellingUnitRecovery(null);
    setSellingUnitCorrectionOpen(false);
    setSellingUnitCorrectionConfirmed(false);
    setSellingUnitCorrectionReviewSnapshot(null);
    setSellingUnitCorrectionError("");
    setSellingUnitCorrectionReasonError("");
  }

  async function refreshSellingUnitProduct() {
    const productId = editingProductId;
    if (
      productId === null ||
      access.state !== "ready" ||
      !access.can("catalog.read") ||
      sellingUnitRefreshInFlight.current
    ) {
      return;
    }

    const generation = dialogGeneration.current;
    const recoveryBeforeRefresh = activeSellingUnitRecovery;
    const draftBeforeRefresh = editingProduct;
    sellingUnitRefreshInFlight.current = true;
    setSellingUnitRefreshPending(true);
    let nextCondition: SellingUnitRecoveryCondition = "readiness_unknown";
    try {
      const result = await editProductQuery.refetch();
      const freshProduct = result.error ? null : result.data;
      const failedReadRequestId =
        result.error instanceof RequestError ? result.error.requestId : null;
      if (
        freshProduct &&
        freshProduct.id === productId &&
        freshProduct.updatedAt &&
        recoveryBeforeRefresh?.condition === "correction_outcome_unknown" &&
        draftBeforeRefresh &&
        draftBeforeRefresh.id === productId &&
        sellingUnitMatchesDraft(freshProduct, draftBeforeRefresh)
      ) {
        nextCondition = "already_current";
      } else if (
        freshProduct &&
        freshProduct.id === productId &&
        freshProduct.updatedAt &&
        freshProduct.inventoryInitialized === true &&
        hasExistingInventory(freshProduct)
      ) {
        nextCondition = "ready_to_review";
      } else if (
        freshProduct &&
        freshProduct.id === productId &&
        freshProduct.updatedAt &&
        !hasExistingInventory(freshProduct)
      ) {
        nextCondition = "readiness_unknown";
      } else if (
        freshProduct &&
        freshProduct.id === productId &&
        freshProduct.updatedAt &&
        freshProduct.inventoryInitialized === false
      ) {
        nextCondition = "not_initialized";
      }

      if (generation !== dialogGeneration.current) return;
      if (
        freshProduct &&
        freshProduct.id === productId &&
        freshProduct.updatedAt &&
        nextCondition === "already_current"
      ) {
        setSellingUnitRecovery({
          productId,
          condition: nextCondition,
          requestId: recoveryBeforeRefresh?.requestId ?? null,
          source: "refresh",
        });
      } else if (
        freshProduct &&
        freshProduct.id === productId &&
        freshProduct.updatedAt &&
        !hasExistingInventory(freshProduct)
      ) {
        setSellingUnitRecovery(null);
      } else {
        setSellingUnitRecovery({
          productId,
          condition:
            result.error && recoveryBeforeRefresh?.condition === "correction_outcome_unknown"
              ? "correction_outcome_unknown"
              : nextCondition,
          requestId:
            result.error && recoveryBeforeRefresh?.condition === "correction_outcome_unknown"
              ? recoveryBeforeRefresh.requestId
              : failedReadRequestId,
          source: "refresh",
        });
      }
      setSellingUnitCorrectionOpen(false);
      setSellingUnitCorrectionConfirmed(false);
      setSellingUnitCorrectionReviewSnapshot(null);
    } catch (error) {
      if (generation === dialogGeneration.current) {
        setSellingUnitRecovery({
          productId,
          condition:
            recoveryBeforeRefresh?.condition === "correction_outcome_unknown"
              ? "correction_outcome_unknown"
              : "readiness_unknown",
          requestId:
            recoveryBeforeRefresh?.condition === "correction_outcome_unknown"
              ? recoveryBeforeRefresh.requestId
              : error instanceof RequestError
                ? error.requestId
                : null,
          source: "refresh",
        });
        setSellingUnitCorrectionOpen(false);
        setSellingUnitCorrectionConfirmed(false);
        setSellingUnitCorrectionReviewSnapshot(null);
      }
    } finally {
      sellingUnitRefreshInFlight.current = false;
      if (generation === dialogGeneration.current) setSellingUnitRefreshPending(false);
    }
  }

  function renderSellingUnitRecovery(recovery: SellingUnitRecoveryState) {
    const canReadProduct = access.state === "ready" && access.can("catalog.read");
    const canReadInventory = access.state === "ready" && access.can("inventory.read");
    const current = editProductQuery.data?.id === recovery.productId ? editProductQuery.data : null;
    const hasStock = hasExistingInventory(current);
    const actions: RecoveryGuidanceAction[] = [];
    const refreshAction = {
      type: "button" as const,
      id: "refresh-product",
      labelKey: "recoveryRefreshProduct" as const,
      pendingLabelKey: "recoveryRefreshing" as const,
      onClick: refreshSellingUnitProduct,
      pending: sellingUnitRefreshPending || productDetailLoading,
      disabled: productSaving || imageUploading,
    };
    const reviewAction = {
      type: "button" as const,
      id: "review-correction",
      labelKey: "recoveryReviewCorrection" as const,
      onClick: () => openSellingUnitCorrection(true),
      disabled: !canReadProduct || productSaving || imageUploading,
    };
    const currentUnitAction = {
      type: "button" as const,
      id: "use-current-saved-unit",
      labelKey: "recoveryUseCurrentSavedUnit" as const,
      onClick: useCurrentSavedSellingUnit,
      disabled:
        !canReadProduct ||
        !current ||
        Boolean(editProductQuery.error) ||
        productSaving ||
        imageUploading,
      primary: true,
    };

    if (recovery.condition === "already_current" && canReadProduct && current) {
      actions.push(currentUnitAction);
    } else if (recovery.condition === "ready_to_review" && canReadProduct && current && hasStock) {
      actions.push({ ...reviewAction, primary: true });
      actions.push(refreshAction);
    } else if (canReadProduct) {
      actions.push({ ...refreshAction, primary: true });
    }
    actions.push({
      type: "button" as const,
      id: "keep-current-unit",
      labelKey: "recoveryKeepCurrentUnit" as const,
      onClick: keepCurrentSellingUnit,
      disabled: productSaving || imageUploading,
      primary: actions.length === 0,
    });

    if (canReadInventory) {
      const inventoryQuery = updateAdminQuery(location.search, {
        section: "inventory",
        inventoryTab: "balances",
        inventoryProduct: String(recovery.productId),
        inventoryPage: 1,
        inventoryLocation: undefined,
        inventoryDescendants: false,
        inventoryInitialized: undefined,
        inventoryFrom: undefined,
        inventoryTo: undefined,
        inventoryKind: undefined,
        inventoryCommand: undefined,
        inventoryAdjustment: undefined,
        inventoryProposal: false,
        inventoryAdjustmentStatus: undefined,
        inventoryCount: undefined,
        inventoryCountNew: false,
        inventoryCountStatus: undefined,
        locationParent: undefined,
        locationSearch: undefined,
        locationPage: 1,
      });
      actions.push({
        type: "link" as const,
        id: "view-inventory",
        labelKey: "recoveryViewInventory" as const,
        href: `${location.pathname}?${inventoryQuery}`,
        target: "_blank" as const,
      });
    }

    const canReviewPricingRules =
      access.state === "ready" &&
      !getAccessTokenClaims().support_session_id &&
      access.canAll("pricing.rules.manage", "catalog.prices.write", "buyers.read");
    if (recovery.condition === "active_price_rule" && canReviewPricingRules) {
      const pricingQuery = updateAdminQuery(location.search, {
        section: "catalog",
        catalogView: "commercialPricing",
        catalogSearch: "",
        catalogCategory: "",
        catalogStock: false,
        catalogActivity: "active",
        catalogPage: 1,
        productId: undefined,
      });
      actions.push({
        type: "link" as const,
        id: "review-commercial-pricing",
        labelKey: "sellingUnitRecoveryViewPricing" as const,
        href: `${location.pathname}?${pricingQuery}`,
        target: "_blank" as const,
      });
    }

    if (access.state === "ready" && access.can("orders.read")) {
      const ordersQuery = updateAdminQuery(location.search, {
        section: "orders",
        orderSearch: "",
        orderNumber: "",
        orderStatus: "",
        orderPage: 1,
      });
      actions.push({
        type: "link" as const,
        id: "view-orders-list",
        labelKey: "sellingUnitRecoveryViewOrders" as const,
        href: `${location.pathname}?${ordersQuery}`,
        target: "_blank" as const,
      });
    }

    const noProductRead = access.state === "ready" && !canReadProduct;
    const unknown = recovery.condition === "readiness_unknown";
    const ready = recovery.condition === "ready_to_review";
    const titleKey = noProductRead
      ? "sellingUnitRecoveryReadAccessTitle"
      : ready
        ? "sellingUnitRecoveryReadyTitle"
        : unknown
          ? "sellingUnitRecoveryUnknownTitle"
          : recovery.condition === "ledger_unverified"
            ? "sellingUnitRecoveryLedgerTitle"
            : recovery.condition === "stock_not_free"
              ? "sellingUnitRecoveryStockTitle"
              : recovery.condition === "in_flight"
                ? "sellingUnitRecoveryInFlightTitle"
                : recovery.condition === "active_price_rule"
                  ? "sellingUnitRecoveryPriceRuleTitle"
                  : recovery.condition === "price_review_stale"
                    ? "sellingUnitRecoveryPriceStaleTitle"
                    : recovery.condition === "inventory_review_stale"
                      ? "sellingUnitRecoveryInventoryStaleTitle"
                      : recovery.condition === "product_review_stale"
                        ? "sellingUnitRecoveryProductStaleTitle"
                        : recovery.condition === "correction_outcome_unknown"
                          ? "sellingUnitRecoveryOutcomeUnknownTitle"
                          : recovery.condition === "already_current"
                            ? "sellingUnitRecoveryAlreadyCurrentTitle"
                            : "sellingUnitRecoveryNotInitializedTitle";
    const descriptionKey = noProductRead
      ? "sellingUnitRecoveryReadAccessDescription"
      : ready
        ? "sellingUnitRecoveryReadyDescription"
        : unknown
          ? "sellingUnitRecoveryUnknownDescription"
          : recovery.condition === "ledger_unverified"
            ? "sellingUnitRecoveryLedgerDescription"
            : recovery.condition === "stock_not_free"
              ? "sellingUnitRecoveryStockDescription"
              : recovery.condition === "in_flight"
                ? "sellingUnitRecoveryInFlightDescription"
                : recovery.condition === "active_price_rule"
                  ? "sellingUnitRecoveryPriceRuleDescription"
                  : recovery.condition === "price_review_stale"
                    ? "sellingUnitRecoveryPriceStaleDescription"
                    : recovery.condition === "inventory_review_stale"
                      ? "sellingUnitRecoveryInventoryStaleDescription"
                      : recovery.condition === "product_review_stale"
                        ? "sellingUnitRecoveryProductStaleDescription"
                        : recovery.condition === "correction_outcome_unknown"
                          ? "sellingUnitRecoveryOutcomeUnknownDescription"
                          : recovery.condition === "already_current"
                            ? "sellingUnitRecoveryAlreadyCurrentDescription"
                            : "sellingUnitRecoveryNotInitializedDescription";
    const steps: RecoveryGuidanceStep[] = noProductRead
      ? [{ key: "sellingUnitRecoveryReadAccessStep" as const }]
      : ready
        ? [{ key: "sellingUnitRecoveryReadyStepReview" as const }]
        : unknown
          ? [
              { key: "sellingUnitRecoveryUnknownStepRetry" as const },
              { key: "sellingUnitRecoveryUnknownStepEscalate" as const },
            ]
          : recovery.condition === "ledger_unverified"
            ? [
                { key: "sellingUnitRecoveryLedgerStepInspect" as const },
                { key: "sellingUnitRecoveryLedgerStepEscalate" as const },
              ]
            : recovery.condition === "stock_not_free"
              ? [
                  { key: "sellingUnitRecoveryStockStepInspect" as const },
                  { key: "sellingUnitRecoveryStockStepResolve" as const },
                  { key: "sellingUnitRecoveryStockStepRefresh" as const },
                ]
              : recovery.condition === "in_flight"
                ? [
                    { key: "sellingUnitRecoveryInFlightStepReview" as const },
                    { key: "sellingUnitRecoveryInFlightStepResolve" as const },
                    { key: "sellingUnitRecoveryInFlightStepRefresh" as const },
                  ]
                : recovery.condition === "active_price_rule"
                  ? [
                      { key: "sellingUnitRecoveryPriceRuleStepReview" as const },
                      { key: "sellingUnitRecoveryPriceRuleStepEscalate" as const },
                    ]
                  : recovery.condition === "price_review_stale"
                    ? [{ key: "sellingUnitRecoveryPriceStaleStep" as const }]
                    : recovery.condition === "inventory_review_stale"
                      ? [{ key: "sellingUnitRecoveryInventoryStaleStep" as const }]
                      : recovery.condition === "product_review_stale"
                        ? [{ key: "sellingUnitRecoveryProductStaleStep" as const }]
                        : recovery.condition === "correction_outcome_unknown"
                          ? [
                              { key: "sellingUnitRecoveryOutcomeUnknownStepRefresh" as const },
                              { key: "sellingUnitRecoveryOutcomeUnknownStepEscalate" as const },
                            ]
                          : recovery.condition === "already_current"
                            ? [{ key: "sellingUnitRecoveryAlreadyCurrentStep" as const }]
                            : [
                                { key: "sellingUnitRecoveryStepReviewSetup" as const },
                                { key: "sellingUnitRecoveryStepControlledOpening" as const },
                                { key: "sellingUnitRecoveryStepRefreshAfterOpening" as const },
                              ];

    return (
      <RecoveryGuidance
        titleKey={titleKey}
        descriptionKey={descriptionKey}
        severity={
          ready || recovery.condition === "already_current"
            ? "info"
            : recovery.source === "server" || recovery.condition === "correction_outcome_unknown"
              ? "error"
              : "warning"
        }
        steps={steps as [RecoveryGuidanceStep, ...RecoveryGuidanceStep[]]}
        note={
          unknown ||
          noProductRead ||
          [
            "ledger_unverified",
            "stock_not_free",
            "in_flight",
            "active_price_rule",
            "correction_outcome_unknown",
          ].includes(recovery.condition)
            ? undefined
            : { key: "sellingUnitRecoverySafetyNote" }
        }
        requestId={recovery.requestId}
        defaultExpanded
        actions={actions}
      />
    );
  }

  async function handleCorrectSellingUnit() {
    const current = editProductQuery.data;
    const draft = editingProduct;
    if (productDetailLoading || editProductQuery.error) {
      const productId = current?.id ?? draft?.id;
      setSellingUnitCorrectionConfirmed(false);
      setSellingUnitCorrectionReviewSnapshot(null);
      if (productId !== undefined) {
        setSellingUnitRecovery(
          editProductQuery.error
            ? {
                productId,
                condition: "readiness_unknown",
                requestId:
                  editProductQuery.error instanceof RequestError
                    ? editProductQuery.error.requestId
                    : null,
                source: "refresh",
              }
            : null,
        );
      }
      return;
    }
    if (
      !current?.updatedAt ||
      current.inventoryUnitVersion == null ||
      current.reservedStock == null ||
      current.nonSellableStock == null ||
      !draft ||
      draft.id !== current.id ||
      sellingUnitCorrectionInFlight.current
    )
      return;
    const reason = sellingUnitCorrectionReason.trim();
    const reasonLength = Array.from(reason).length;
    if (reasonLength < 10 || reasonLength > 500) {
      setSellingUnitCorrectionReasonError(
        reasonLength < 10
          ? t("sellingUnitCorrectionReasonRequired")
          : t("sellingUnitCorrectionReasonTooLong"),
      );
      sellingUnitCorrectionReasonRef.current?.focus();
      return;
    }
    if (!sellingUnitCorrectionConfirmed) {
      setSellingUnitCorrectionError(t("sellingUnitCorrectionConfirmationRequired"));
      return;
    }
    if (!sellingUnitCorrectionReviewSnapshot) {
      setSellingUnitCorrectionConfirmed(false);
      setSellingUnitCorrectionError(t("sellingUnitCorrectionReviewRequired"));
      return;
    }
    const difference = sellingUnitCorrectionSnapshotDifference(
      sellingUnitCorrectionReviewSnapshot,
      sellingUnitCorrectionSnapshot(current, draft),
    );
    if (difference) {
      setSellingUnitCorrectionConfirmed(false);
      setSellingUnitCorrectionReviewSnapshot(null);
      setSellingUnitCorrectionError("");
      setSellingUnitRecovery({
        productId: current.id,
        condition: difference,
        requestId: null,
        source: "refresh",
      });
      return;
    }
    sellingUnitCorrectionInFlight.current = true;
    setSellingUnitCorrectionSaving(true);
    setSellingUnitCorrectionError("");
    setSellingUnitCorrectionReasonError("");
    try {
      const response = await correctSellingUnit(current.id, {
        expected_updated_at: current.updatedAt,
        expected_inventory_unit_version: current.inventoryUnitVersion,
        expected_stock: current.stock,
        expected_reserved_stock: current.reservedStock,
        expected_non_sellable_stock: current.nonSellableStock,
        price_unit: draft.price_unit,
        pieces_per_unit: Number(draft.pieces_per_unit),
        custom_unit_label: draft.price_unit === "custom" ? draft.custom_unit_label.trim() : null,
        price: current.price,
        old_price: current.oldPrice ?? null,
        offer_price: current.offerPrice ?? null,
        offer_starts_at: current.offerStartsAt ?? null,
        offer_ends_at: current.offerEndsAt ?? null,
        confirmed_metadata_only: true,
        reason,
      });
      queryClient.setQueryData(queryKeys.adminProduct(current.id), response.product);
      originalSellingUnit.current = {
        priceUnit: response.product.priceUnit,
        piecesPerUnit: storedPiecesPerUnit(response.product),
        customUnitLabel:
          response.product.priceUnit === "custom"
            ? response.product.customUnitLabel?.trim() || null
            : null,
      };
      setEditingProduct((existing) =>
        existing?.id === current.id
          ? {
              ...existing,
              price_unit: response.product.priceUnit,
              pieces_per_unit: String(storedPiecesPerUnit(response.product)),
              custom_unit_label: response.product.customUnitLabel ?? "",
              updatedAt: response.product.updatedAt ?? existing.updatedAt,
            }
          : existing,
      );
      setSellingUnitCorrectionOpen(false);
      setSellingUnitCorrectionReason("");
      setSellingUnitCorrectionConfirmed(false);
      setSellingUnitCorrectionReviewSnapshot(null);
      setSellingUnitCorrectionReasonError("");
      setProductConflict(false);
      await Promise.allSettled([refreshCatalog(), onPortalRefresh()]);
    } catch (error) {
      const reasonFieldError =
        error instanceof RequestError
          ? error.fieldErrors.find(({ field }) => field === "reason")
          : undefined;
      if (reasonFieldError?.code === "string_too_short") {
        setSellingUnitCorrectionReasonError(t("sellingUnitCorrectionReasonRequired"));
        sellingUnitCorrectionReasonRef.current?.focus();
      } else if (reasonFieldError?.code === "string_too_long") {
        setSellingUnitCorrectionReasonError(t("sellingUnitCorrectionReasonTooLong"));
        sellingUnitCorrectionReasonRef.current?.focus();
      } else if (sellingUnitCorrectionOutcomeMayBeUnknown(error)) {
        setSellingUnitRecovery({
          productId: current.id,
          condition: "correction_outcome_unknown",
          requestId: error instanceof RequestError ? error.requestId : null,
          source: "server",
        });
        setSellingUnitCorrectionConfirmed(false);
        setSellingUnitCorrectionReviewSnapshot(null);
        setSellingUnitCorrectionError("");
      } else if (error instanceof RequestError && sellingUnitRecoveryConditionForCode(error.code)) {
        setSellingUnitRecovery({
          productId: current.id,
          condition: sellingUnitRecoveryConditionForCode(
            error.code,
          ) as SellingUnitRecoveryCondition,
          requestId: error.requestId,
          source: "server",
        });
        setSellingUnitCorrectionConfirmed(false);
        setSellingUnitCorrectionReviewSnapshot(null);
        setSellingUnitCorrectionError("");
      } else {
        setSellingUnitCorrectionError(catalogErrorMessage(error, t("sellingUnitCorrectionFailed")));
      }
    } finally {
      sellingUnitCorrectionInFlight.current = false;
      setSellingUnitCorrectionSaving(false);
    }
  }

  useEffect(() => {
    if (editingProductId === null || !imageReviewContext || !imageEnhancements.length) return;
    const frame = window.requestAnimationFrame(() => reviewActionRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [editingProductId, imageEnhancements, imageReviewContext]);

  function enhancementStatusLabel(status: ProductImageAsset["status"], stale = false) {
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
    if (item.status === "queued") return { step: 1, label: t("enhancementPreparing") };
    if (item.status === "processing") return { step: 2, label: t("enhancementGenerating") };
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
      (item) => item.status === "failed" || item.status === "paused" || item.stale,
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
      setSelectedEnhancementIds((current) => {
        if (productSaving) return current;
        return checked
          ? Array.from(new Set([...current, imageId]))
          : current.filter((id) => id !== imageId);
      });

    return (
      <section
        className="p-4 rounded-2xl border border-purple-200 bg-purple-50/50 space-y-4"
        aria-live="polite"
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <b className="block text-xs font-bold text-purple-950">{t("imageEnhancement")}</b>
            <small className="block text-[11px] text-purple-700 leading-tight">
              {t("manualImageEnhancementDesc")}
            </small>
            {imageEnhancements.some(
              (item) => item.status === "queued" || item.status === "processing",
            ) && (
              <small className="mt-1 block text-[11px] font-semibold text-purple-800">
                {t("enhancementQueueNotificationMessage")}
              </small>
            )}
          </div>
          <PermissionGate permission="media.write">
            <IconButton
              className="size-11 rounded-xl bg-purple-600 hover:bg-purple-700 text-white grid place-items-center cursor-pointer transition-colors disabled:opacity-50"
              type="button"
              label={t("enhanceSelectedImages")}
              tooltip={t("enhanceTriggerTooltip")}
              icon={<Sparkles size={17} strokeWidth={2.2} />}
              pending={enhancementAction}
              pendingLabel={t("queueingEnhancement")}
              disabled={
                productSaving ||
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
          </PermissionGate>
        </div>
        {enhancementLoading ? (
          <div className="text-xs text-purple-700 italic">{t("loadingImageEnhancements")}</div>
        ) : imageEnhancements.length === 0 ? (
          <div className="text-xs text-purple-700">{t("enhancementNotStarted")}</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {imageEnhancements.map((item) => {
              const selectionDisabled =
                ["queued", "pending_approval"].includes(item.status) ||
                (item.status === "processing" && !item.stale);
              const isRequestedReviewImage = imageReviewContext?.imageId === item.imageId;
              return (
                <article
                  key={item.imageId}
                  className={`p-3 rounded-xl border bg-white shadow-2xs space-y-2.5 ${isRequestedReviewImage ? "border-brand ring-2 ring-brand/25" : "border-purple-100"}`}
                  data-review-image={isRequestedReviewImage ? "true" : undefined}
                >
                  <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedEnhancementIds.includes(item.imageId)}
                      disabled={productSaving || selectionDisabled}
                      onChange={(event) => toggleImage(item.imageId, event.target.checked)}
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
                      {item.status === "pending_approval" && item.candidateUrl ? (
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
                      <PermissionGate permission="media.write">
                        <button
                          type="button"
                          className="flex-1 min-h-11 rounded-lg bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-600"
                          ref={
                            isRequestedReviewImage && imageReviewContext?.intent === "approve"
                              ? reviewActionRef
                              : undefined
                          }
                          data-review-action={
                            isRequestedReviewImage && imageReviewContext?.intent === "approve"
                              ? "approve"
                              : undefined
                          }
                          disabled={productSaving || enhancementReviewAction}
                          onClick={() => void reviewEnhancements("approve", [item.imageId])}
                        >
                          {t("approveEnhancedImage")}
                        </button>
                      </PermissionGate>
                      <PermissionGate permission="media.write">
                        <button
                          type="button"
                          className="flex-1 min-h-11 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                          ref={
                            isRequestedReviewImage && imageReviewContext?.intent === "reject"
                              ? reviewActionRef
                              : undefined
                          }
                          data-review-action={
                            isRequestedReviewImage && imageReviewContext?.intent === "reject"
                              ? "reject"
                              : undefined
                          }
                          disabled={productSaving || enhancementReviewAction}
                          onClick={() => void reviewEnhancements("reject", [item.imageId])}
                        >
                          {t("rejectEnhancedImage")}
                        </button>
                      </PermissionGate>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
        {pendingItems.length > 0 && (
          <div className="flex items-center gap-2.5 pt-1">
            <PermissionGate permission="media.write">
              <button
                type="button"
                className="min-h-11 px-3.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-600"
                disabled={productSaving || enhancementReviewAction}
                onClick={() =>
                  void reviewEnhancements(
                    "approve",
                    pendingItems.map((item) => item.imageId),
                  )
                }
              >
                {t("approveAllEnhancedImages")}
              </button>
            </PermissionGate>
            <PermissionGate permission="media.write">
              <button
                type="button"
                className="min-h-11 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                disabled={productSaving || enhancementReviewAction}
                onClick={() =>
                  void reviewEnhancements(
                    "reject",
                    pendingItems.map((item) => item.imageId),
                  )
                }
              >
                {t("rejectAllEnhancedImages")}
              </button>
            </PermissionGate>
          </div>
        )}
        {failedItems.length > 0 && (
          <PermissionGate permission="media.write">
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
              disabled={productSaving || enhancementAction}
            >
              {t("retryEnhancements")}
            </button>
          </PermissionGate>
        )}
      </section>
    );
  }

  async function handleSaveEditProduct(e: React.SubmitEvent<HTMLFormElement>) {
    if (
      ![
        "catalog.write",
        "catalog.prices.write",
        "inventory.adjust",
        "inventory.alerts.manage",
        "media.write",
      ].some(access.can)
    )
      return;
    e.preventDefault();
    if (
      !editingProduct ||
      imageUploading ||
      productDetailLoading ||
      productSaving ||
      productEditInFlight.current
    )
      return;
    if (!editingProduct.updatedAt) {
      setCatalogError(t("catalogRefreshRequired"));
      return;
    }
    const reviewedProduct = editProductQuery.data;
    if (
      hasSellingUnitCorrection &&
      access.can("catalog.prices.write") &&
      (!reviewedProduct || reviewedProduct.id !== editingProduct.id)
    ) {
      setCatalogError("");
      setSellingUnitRecovery({
        productId: editingProduct.id,
        condition: "readiness_unknown",
        requestId: null,
        source: "local",
      });
      return;
    }
    const hasInventory = hasExistingInventory(reviewedProduct);
    if (
      hasSellingUnitCorrection &&
      reviewedProduct?.inventoryInitialized === true &&
      hasInventory &&
      access.can("catalog.prices.write")
    ) {
      setCatalogError("");
      openSellingUnitCorrection();
      return;
    }
    if (
      hasSellingUnitCorrection &&
      hasInventory &&
      access.can("catalog.prices.write") &&
      reviewedProduct?.inventoryInitialized !== true
    ) {
      setCatalogError("");
      setSellingUnitRecovery({
        productId: editingProduct.id,
        condition:
          reviewedProduct?.inventoryInitialized === false ? "not_initialized" : "readiness_unknown",
        requestId: null,
        source: "local",
      });
      return;
    }
    const errors = validateProductForm(editingProduct, true);
    reportProductValidation(errors);
    if (Object.keys(errors).length) return;
    productEditInFlight.current = true;
    setProductEditorRequestId(null);
    setProductReferenceCopied(false);
    setProductSaving(true);
    try {
      setCatalogError("");
      const stagedUrls = new Set(stagedUploads.map((upload) => upload.url));
      const payload = {
        sku: editingProduct.sku.trim(),
        name: editingProduct.name,
        description: editingProduct.description ?? "",
        category: editingProduct.category,
        additional_category_ids: editingProduct.additional_category_ids,
        pack: editingProduct.pack,
        ...sellingUnitPayload(editingProduct),
        price: editingProduct.price.trim(),
        ...commercialPayload(editingProduct, editingProduct),
        stock: editingProduct.stock.trim() ? Number(editingProduct.stock) : 0,
        low_stock_threshold: editingProduct.low_stock_threshold?.trim()
          ? Number(editingProduct.low_stock_threshold)
          : null,
        show_stock_to_buyers: editingProduct.show_stock_to_buyers,
        image_urls: editingProduct.images.filter((url) => !stagedUrls.has(url)),
        staged_upload_ids: stagedUploads.map((upload) => upload.id),
        expected_updated_at: editingProduct.updatedAt,
        localized: editingProduct.localized ?? undefined,
      };
      const permittedPayload = Object.fromEntries(
        Object.entries(payload).filter(([key]) => {
          if (key === "expected_updated_at") return true;
          if (
            [
              "price",
              "old_price",
              "offer_price",
              "offer_starts_at",
              "offer_ends_at",
              "price_unit",
              "pieces_per_unit",
              "custom_unit_label",
            ].includes(key)
          )
            return access.can("catalog.prices.write");
          if (["stock", "show_stock_to_buyers"].includes(key))
            return (
              access.can("inventory.adjust") ||
              (key === "stock" &&
                access.can("catalog.prices.write") &&
                Number(payload.stock) === editProductQuery.data?.stock)
            );
          if (key === "low_stock_threshold") return access.can("inventory.alerts.manage");
          if (["image_urls", "staged_upload_ids"].includes(key)) return access.can("media.write");
          return access.can("catalog.write");
        }),
      );
      const response = await patchProduct(editingProduct.id, {
        ...permittedPayload,
        expected_updated_at: editingProduct.updatedAt,
      });
      queryClient.setQueryData(queryKeys.adminProduct(editingProduct.id), response.product);
      setStagedUploads([]);
      setEditingProduct(null);
      await Promise.allSettled([refreshCatalog(), onPortalRefresh()]);
      const productIdToReopen = reopenProductIdAfterEdit.current;
      reopenProductIdAfterEdit.current = null;
      if (productIdToReopen !== null) {
        updateQuery({ productId: productIdToReopen });
      }
    } catch (error) {
      setProductEditorRequestId(error instanceof RequestError ? error.requestId : null);
      setProductReferenceCopied(false);
      if (
        error instanceof RequestError &&
        ["PRODUCT_EDIT_CONFLICT", "EXPECTED_UPDATED_AT_REQUIRED"].includes(error.code ?? "")
      ) {
        setProductConflict(true);
        setProductConflictGuidanceRequestId(error.requestId);
        setProductConflictRefreshError("");
        // Refresh the cache for reopening. Keep the draft's original version;
        // automatically rebasing its timestamp would permit stale overwrites.
        void queryClient.invalidateQueries({ queryKey: queryKeys.adminProduct(editingProduct.id) });
      }
      const hasUnmappedFields = reportServerProductErrors(error, editingProduct);
      setCatalogError(
        hasUnmappedFields
          ? t("catalogFieldRejectionSummary")
          : catalogErrorMessage(error, t("unableSaveProduct"), false),
      );
    } finally {
      productEditInFlight.current = false;
      setProductSaving(false);
    }
  }

  async function handleEditImageUpload(e: React.ChangeEvent<HTMLInputElement>) {
    if (!access.can("media.write")) return;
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
    if (files.some((file) => !file.type.match(/^image\/(jpeg|png|webp|avif)$/))) {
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
      setPendingPreviews((prev) => prev.filter((blob) => !blobs.includes(blob)));
      blobs.forEach((url) => URL.revokeObjectURL(url));
      setEditingProduct((product) =>
        product
          ? {
              ...product,
              images: [...product.images, ...response.items.map((item) => item.publicUrl)],
            }
          : null,
      );
    } catch (error) {
      setPendingPreviews((prev) => prev.filter((blob) => !blobs.includes(blob)));
      blobs.forEach((url) => URL.revokeObjectURL(url));
      if (!isAbortError(error, controller.signal))
        setProductFormErrors((errors) => ({
          ...errors,
          images: catalogErrorMessage(error, t("unableSaveProduct")),
        }));
    } finally {
      if (generation === dialogGeneration.current) {
        setImageUploading(false);
        if (uploadController.current === controller) uploadController.current = null;
      }
      e.target.value = "";
    }
  }

  async function confirmProductStatus(event: React.SubmitEvent<HTMLFormElement>) {
    if (!access.can("catalog.write")) return;
    event.preventDefault();
    if (!productStatusRequest || (!productStatusRequest.active && !productStatusReason.trim()))
      return;
    setProductStatusSaving(true);
    setCatalogError("");
    try {
      await updateProductStatus(
        productStatusRequest.product.id,
        productStatusRequest.active,
        productStatusReason.trim() || undefined,
        productStatusRequest.product.updatedAt,
      );
      setProductStatusRequest(null);
      setProductStatusReason("");
      await refreshCatalog();
      await onPortalRefresh();
    } catch (error) {
      const hasUnmappedFields = reportServerProductErrors(error);
      setCatalogError(
        hasUnmappedFields
          ? t("catalogFieldRejectionSummary")
          : catalogErrorMessage(error, t("unableSaveProduct")),
      );
    } finally {
      setProductStatusSaving(false);
    }
  }

  async function toggleCategory(category: ProductCategory) {
    if (!access.can("categories.write")) return;
    if (categoryActionId !== null) return;
    setCategoryToggleError("");
    setCategoryToggleBlocked(false);
    setCategoryToggleRequestId(null);
    setCategoryToggleRequest(category);
  }

  async function confirmCategoryToggle() {
    if (!access.can("categories.write")) return;
    const category = categoryToggleRequest;
    if (!category || categoryActionId !== null) return;
    setCategoryToggleError("");
    setCategoryToggleBlocked(false);
    setCategoryToggleRequestId(null);
    setCategoryActionId(category.id);
    try {
      await updateCategory(category.id, { active: !category.active });
      await refreshCategories();
      setCategoryToggleRequest(null);
      setCategoryToggleBlocked(false);
      setCategoryToggleRequestId(null);
    } catch (error) {
      if (
        category.active &&
        error instanceof RequestError &&
        error.code === "CATEGORY_HAS_ACTIVE_PRODUCTS"
      ) {
        setCategoryToggleBlocked(true);
        setCategoryToggleError("");
        setCategoryToggleRequestId(error.requestId);
      } else {
        setCategoryToggleError(catalogErrorMessage(error, t("unableSaveCategory")));
      }
    } finally {
      setCategoryActionId(null);
    }
  }

  async function handleDeleteCategory(category: ProductCategory) {
    if (!access.can("categories.write")) return;
    if (categorySaving || categoryActionId !== null) return false;
    setCategoryActionId(category.id);
    setCatalogError("");
    setCategoryDeleteRecovery(null);
    try {
      await deleteCategory(category.id);
      await refreshCategories();
      await refreshCatalog();
      await onPortalRefresh();
      setCategoryDeleteRecovery(null);
      return true;
    } catch (error) {
      if (
        error instanceof RequestError &&
        (error.code === "CATEGORY_HAS_PRODUCTS" || error.code === "CATEGORY_HAS_ACTIVE_PRODUCTS")
      ) {
        setCategoryDeleteRecovery({
          categoryId: category.id,
          requestId: error.requestId,
        });
        setCatalogError("");
      } else {
        setCatalogError(catalogErrorMessage(error, t("unableSaveCategory")));
      }
      return false;
    } finally {
      setCategoryActionId(null);
    }
  }

  async function handleRenameCategory(
    category: ProductCategory,
    newName: string,
    localized: Partial<Record<Language, string>>,
    parentId?: number | null,
  ) {
    if (!access.can("categories.write")) return;
    const trimmed = newName.trim();
    if (!trimmed || categoryActionId !== null) return;
    setCatalogError("");
    setCategoryActionId(category.id);
    try {
      await updateCategory(category.id, { name: trimmed, localized, parentId });
      await refreshCategories();
      await refreshCatalog();
    } catch (error) {
      setCatalogError(catalogErrorMessage(error, t("unableSaveCategory")));
      throw new Error(catalogErrorMessage(error, t("unableSaveCategory")), { cause: error });
    } finally {
      setCategoryActionId(null);
    }
  }

  const catalogCategories = categories.map((category) => category.name);
  const visibleProductDetailError =
    activeSellingUnitRecovery && hasSellingUnitCorrection && !sellingUnitCorrectionOpen
      ? ""
      : productDetailError;

  return (
    <div className="flex min-h-dvh bg-slate-50/50">
      {navOpen && (
        <div
          className="fixed inset-0 bg-black/40 z-40 lg:hidden cursor-pointer backdrop-blur-xs"
          onClick={onCloseNav}
          aria-hidden="true"
        />
      )}

      {/* Sidebar Navigation */}
      <aside
        ref={navigationRef}
        id="admin-dashboard-navigation"
        className={`fixed lg:sticky top-0 left-0 h-dvh lg:h-[calc(100dvh-73px)] lg:top-[73px] z-40 bg-white border-r border-slate-200 flex flex-col justify-between transition-transform duration-300 overflow-hidden ${navCollapsed ? "w-16" : "w-64"} ${navOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}`}
        aria-label={t("adminConsole")}
        aria-hidden={isMobileViewport && !navOpen ? "true" : undefined}
        aria-modal={isMobileViewport && navOpen ? true : undefined}
        role={isMobileViewport && navOpen ? "dialog" : undefined}
        inert={isMobileViewport && !navOpen ? true : undefined}
        tabIndex={-1}
      >
        <div
          className={`min-h-0 space-y-1.5 overflow-x-hidden overflow-y-auto ${navCollapsed ? "p-2" : "p-3"}`}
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
              className="hidden lg:inline-grid size-11 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-900 place-items-center cursor-pointer transition-colors"
              label={navCollapsed ? t("expandSidebar") : t("collapseSidebar")}
              aria-controls="admin-dashboard-navigation"
              aria-expanded={!navCollapsed}
              icon={navCollapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
              onClick={onToggleNavCollapsed}
            />
            <IconButton
              className="lg:hidden"
              label={t("closeMenu")}
              icon={<X size={18} />}
              onClick={onCloseNav}
            />
          </div>

          {!isCatalogStaff && (
            <button
              onMouseEnter={() => void adminSectionPreload.overview()}
              onFocus={() => void adminSectionPreload.overview()}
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
          )}

          {allowedSections.sales && (
            <button
              type="button"
              onClick={() => setSection("sales")}
              onMouseEnter={() => void adminSectionPreload.sales()}
              onFocus={() => void adminSectionPreload.sales()}
              className={`flex items-center rounded-xl text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${navCollapsed ? "size-11 mx-auto justify-center" : "w-full min-h-11 gap-3 px-3 py-2.5"} ${section === "sales" ? "bg-brand text-white" : "text-slate-600 hover:bg-slate-100"}`}
              aria-current={section === "sales" ? "page" : undefined}
              aria-label={t("salesTitle")}
              title={navCollapsed ? t("salesTitle") : undefined}
            >
              <BarChart3 size={18} aria-hidden="true" />
              {!navCollapsed && t("salesTitle")}
            </button>
          )}
          {allowedSections.inventory && (
            <button
              type="button"
              onClick={() => {
                setSection("inventory");
                onCloseNav();
              }}
              onMouseEnter={() => void adminSectionPreload.inventory()}
              onFocus={() => void adminSectionPreload.inventory()}
              className={`flex items-center rounded-xl text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${navCollapsed ? "size-11 mx-auto justify-center" : "w-full min-h-11 gap-3 px-3 py-2.5"} ${section === "inventory" ? "bg-brand text-white" : "text-slate-600 hover:bg-slate-100"}`}
              aria-current={section === "inventory" ? "page" : undefined}
              aria-label={t("inventoryTitle")}
              title={navCollapsed ? t("inventoryTitle") : undefined}
            >
              <ClipboardList size={17} aria-hidden="true" className="shrink-0" />
              {!navCollapsed && t("inventoryTitle")}
            </button>
          )}
          {allowedSections.tasks && (
            <button
              type="button"
              onClick={() => {
                setSection("tasks");
                onCloseNav();
              }}
              onMouseEnter={() => void adminSectionPreload.tasks()}
              onFocus={() => void adminSectionPreload.tasks()}
              className={`flex items-center rounded-xl text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${navCollapsed ? "size-11 mx-auto justify-center" : "w-full min-h-11 gap-3 px-3 py-2.5"} ${section === "tasks" ? "bg-brand text-white" : "text-slate-600 hover:bg-slate-100"}`}
              aria-current={section === "tasks" ? "page" : undefined}
              aria-label={t("tasksTitle")}
              title={navCollapsed ? t("tasksTitle") : undefined}
            >
              <ClipboardList size={17} aria-hidden="true" className="shrink-0" />
              {!navCollapsed && t("tasksTitle")}
            </button>
          )}
          {allowedSections.orders && (
            <button
              onMouseEnter={() => void adminSectionPreload.orders()}
              onFocus={() => void adminSectionPreload.orders()}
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
          )}

          {allowedSections.buyers && (
            <button
              onMouseEnter={() => void adminSectionPreload.buyers()}
              onFocus={() => void adminSectionPreload.buyers()}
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
          )}

          {allowedSections["catalog"] && (
            <button
              onMouseEnter={() => void adminSectionPreload.catalog()}
              onFocus={() => void adminSectionPreload.catalog()}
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
          )}

          {allowedSections["media"] && (
            <button
              onMouseEnter={() => void adminSectionPreload.media()}
              onFocus={() => void adminSectionPreload.media()}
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
          )}

          {allowedSections["business-content"] && (
            <button
              onMouseEnter={() => void adminSectionPreload["business-content"]()}
              onFocus={() => void adminSectionPreload["business-content"]()}
              className={`flex items-center rounded-xl text-xs font-bold transition-[background-color,color,box-shadow] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                navCollapsed
                  ? "size-11 mx-auto justify-center"
                  : "w-full min-h-11 gap-3 px-3 py-2.5"
              } ${section === "business-content" ? "bg-brand text-white shadow-xs font-extrabold" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}
              aria-current={section === "business-content" ? "page" : undefined}
              aria-label={
                navCollapsed
                  ? t(access.can("business.settings.manage") ? "marketingHub" : "promoBanner")
                  : undefined
              }
              onClick={() => {
                setSection("business-content");
                onCloseNav();
              }}
              title={
                navCollapsed
                  ? t(access.can("business.settings.manage") ? "marketingHub" : "promoBanner")
                  : undefined
              }
            >
              <Megaphone size={17} aria-hidden="true" className="shrink-0" />
              {!navCollapsed && (
                <span>
                  {t(access.can("business.settings.manage") ? "marketingHub" : "promoBanner")}
                </span>
              )}
            </button>
          )}

          {allowedSections.staff && (
            <button
              className={`flex items-center rounded-xl text-xs font-bold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${navCollapsed ? "size-11 mx-auto justify-center" : "w-full min-h-11 gap-3 px-3 py-2.5"} ${section === "staff" ? "bg-brand text-white shadow-xs font-extrabold" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}
              aria-label={navCollapsed ? t("catalogStaff") : undefined}
              title={navCollapsed ? t("catalogStaff") : undefined}
              aria-current={section === "staff" ? "page" : undefined}
              onMouseEnter={() => void adminSectionPreload.staff()}
              onFocus={() => void adminSectionPreload.staff()}
              onClick={() => {
                setSection("staff");
                onCloseNav();
              }}
            >
              <Users size={17} aria-hidden="true" className="shrink-0" />
              {!navCollapsed && <span>{t("catalogStaff")}</span>}
            </button>
          )}

          {user?.role === "super_admin" && (
            <div className="mt-3 border-t border-slate-100 pt-3 space-y-1.5">
              <a
                href={resolvePortalUrl("buyer")}
                onClick={onCloseNav}
                className={`flex items-center rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 hover:text-slate-900 no-underline transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${navCollapsed ? "size-11 mx-auto justify-center" : "w-full min-h-11 gap-3 px-3 py-2.5"}`}
                aria-label={t("buyerPortal")}
                title={navCollapsed ? t("buyerPortal") : undefined}
              >
                <ExternalLink size={17} aria-hidden="true" className="shrink-0" />
                {!navCollapsed && <span>{t("buyerPortal")}</span>}
              </a>
              <a
                href={resolvePortalUrl("superAdmin")}
                onClick={onCloseNav}
                className={`flex items-center rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 hover:text-slate-900 no-underline transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${navCollapsed ? "size-11 mx-auto justify-center" : "w-full min-h-11 gap-3 px-3 py-2.5"}`}
                aria-label={t("superAdminPortal")}
                title={navCollapsed ? t("superAdminPortal") : undefined}
              >
                <ExternalLink size={17} aria-hidden="true" className="shrink-0" />
                {!navCollapsed && <span>{t("superAdminPortal")}</span>}
              </a>
            </div>
          )}
        </div>

        <div
          className={`border-t border-slate-100 flex items-center bg-slate-50/50 ${navCollapsed ? "p-2 justify-center" : "p-3 gap-2.5"}`}
        >
          <span className="size-8 rounded-full bg-brand-soft text-brand font-bold text-xs grid place-items-center shrink-0">
            {isCatalogStaff ? "CS" : "SA"}
          </span>
          {!navCollapsed && (
            <div className="flex-1 min-w-0">
              <b className="block text-xs font-bold text-ink truncate">
                {t(isCatalogStaff ? "catalogStaff" : "systemAdmin")}
              </b>
              <small className="block text-[10px] text-slate-500 truncate">
                {t(isCatalogStaff ? "catalogStaff" : "administrator")}
              </small>
            </div>
          )}
          {!navCollapsed && (
            <ShieldCheck size={16} className="text-brand shrink-0" aria-hidden="true" />
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto w-full">
        {queryState.taskReturn &&
          queryState.taskId &&
          section !== "tasks" &&
          access.can("tasks.read") && (
            <Link
              className="mb-3 inline-flex min-h-11 items-center text-sm font-semibold text-brand underline"
              to={{
                pathname: location.pathname,
                search: `?${updateAdminQuery(location.search, { section: "tasks", taskReturn: undefined })}`,
              }}
            >
              {t("tasksContextReturn")}
            </Link>
          )}
        <Suspense
          fallback={
            <div
              className="min-h-48 grid place-items-center text-sm font-semibold text-slate-500"
              aria-live="polite"
            >
              {t("loadingPortal")}
            </div>
          }
        >
          {access.state !== "ready" ? (
            <AccessState state={access.state} onRetry={() => void access.refetch()} />
          ) : !sectionAllowed ? (
            <AccessState state="denied" />
          ) : null}
          {sectionAllowed && section === "overview" && (
            <OverviewSection
              portalData={portalData}
              initialLoading={portalInitialLoading}
              refreshing={isFetching && portalLastSuccessfulFetchAt !== null}
              summaryError={portalError}
              summaryAccessDenied={portalAccessDenied}
              summaryRequestId={portalRequestId}
              lastSuccessfulFetchAt={portalLastSuccessfulFetchAt}
              buyerActivityEnabled={access.canAll("reports.read", "buyers.read")}
              onRefresh={onPortalRefresh}
              onOpenBuyers={openOverviewBuyerReview}
              onOpenSubmittedOrders={openSubmittedOrders}
            />
          )}

          {sectionAllowed && section === "sales" && (
            <SalesSection
              onOpenOrder={setSelectedOrderId}
              onDirtyChange={onBusinessContentDirtyChange}
            />
          )}
          {sectionAllowed && section === "inventory" && (
            <InventorySection onDirtyChange={onBusinessContentDirtyChange} />
          )}
          {sectionAllowed && section === "tasks" && (
            <TasksSection scope={taskScope} onDirtyChange={onBusinessContentDirtyChange} />
          )}
          {sectionAllowed && section === "orders" && (
            <OrdersSection
              orders={orders}
              loading={ordersLoading}
              error={orderListError}
              page={orderPage}
              totalCount={orderTotalCount}
              submittedOrders={portalData.stats?.submittedOrders ?? null}
              search={orderSearch}
              status={orderStatusFilter}
              onSearch={setOrderSearch}
              onStatus={setOrderStatus}
              onOpenOrder={setSelectedOrderId}
              selectedClaimId={claimId}
              onClearSelectedClaim={() => updateQuery({ claimId: undefined })}
              onPage={(page) => {
                updateQuery({ orderPage: page });
              }}
            />
          )}

          {sectionAllowed && section === "buyers" && (
            <>
              {buyerFeedback && (
                <div className="mb-4 space-y-2 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-800">
                  <div role={buyerFeedback.kind === "error" ? "alert" : "status"}>
                    <strong>{buyerFeedback.request.business}</strong>
                    {buyerFeedback.kind === "confirmed" && (
                      <>
                        <p>{t(buyerActionFeedback[buyerStatusAction(buyerFeedback.request)])}</p>
                        {buyerFeedback.queued && <p>{t("buyerStatusNotificationQueued")}</p>}
                        {buyerFeedback.cleanupPending && (
                          <p>{t("buyerStatusSessionCleanupPending")}</p>
                        )}
                        {buyerFeedback.refreshFailed && (
                          <p>{t("buyerStatusConfirmedRefreshFailed")}</p>
                        )}
                      </>
                    )}
                    {buyerFeedback.kind === "error" && (
                      <>
                        <p>
                          {t(buyerStatusAction(buyerFeedback.request))} — {t(buyerFeedback.message)}
                        </p>
                        {buyerFeedback.requestId && (
                          <p>{t("readFailureReference", { requestId: buyerFeedback.requestId })}</p>
                        )}
                        {buyerFeedback.reviewFailed && <p>{t("buyerStatusReviewFailed")}</p>}
                      </>
                    )}
                    {buyerFeedback.kind === "reviewed" && (
                      <p>
                        {buyerFeedback.status
                          ? t("buyerStatusReviewed", {
                              status: localizeStatus(buyerFeedback.status, language),
                            })
                          : t("buyerStatusUnavailable")}
                      </p>
                    )}
                  </div>
                  {buyerStatusNeedsReview && (
                    <AsyncButton
                      type="button"
                      className="min-h-11 px-2 font-bold underline"
                      pending={buyerActionId !== null}
                      pendingLabel={t("refresh")}
                      onClick={() => void reviewBuyerStatus()}
                    >
                      {t("buyerStatusReviewAction")}
                    </AsyncButton>
                  )}
                </div>
              )}
              {buyerId !== null && (
                <div className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-brand/20 bg-brand/5 p-3 text-sm font-semibold text-slate-800">
                  <span>{t("notificationSelectedBuyer", { id: buyerId })}</span>
                  <button
                    type="button"
                    className="min-h-11 px-2 text-xs font-bold underline"
                    onClick={() => updateQuery({ buyerId: undefined })}
                  >
                    {t("notificationClearSelection")}
                  </button>
                </div>
              )}
              <BuyersSection
                buyers={buyers}
                onDirtyChange={onBusinessContentDirtyChange}
                portalData={portalData}
                loading={buyersLoading}
                error={buyerListError}
                page={buyerPage}
                totalCount={buyerTotalCount}
                search={buyerSearch}
                status={buyerStatus}
                actionId={buyerActionId}
                statusBlocked={buyerStatusNeedsReview}
                onSearch={setBuyerSearch}
                onStatus={setBuyerStatus}
                onPage={(page) => {
                  updateQuery({ buyerPage: page });
                }}
                onBuyerStatus={requestBuyerStatus}
              />
            </>
          )}

          {sectionAllowed && section === "media" && (
            <MediaSection
              initialAssetId={mediaAssetId}
              onInitialAssetClear={clearMediaAssetSelection}
            />
          )}

          {sectionAllowed && section === "staff" && !isCatalogStaff && (
            <StaffSection onDirtyChange={onBusinessContentDirtyChange} />
          )}
          {sectionAllowed &&
            section === "business-content" &&
            !access.can("business.settings.manage") && <BannerSection />}
          {sectionAllowed &&
            section === "business-content" &&
            access.can("business.settings.manage") && (
              <BusinessContentSection
                onSaved={onPortalRefresh}
                onDirtyChange={onBusinessContentDirtyChange}
                marketingRevisionId={queryState.marketingRevisionId}
                onReturnToMarketingHistory={() => {
                  const search = updateAdminQuery(location.search, {
                    marketingTab: "history",
                    marketingRevisionId: undefined,
                  });
                  navigate(`${location.pathname}?${search}`);
                }}
              />
            )}

          {sectionAllowed && section === "catalog" && (
            <nav className="mb-4 flex flex-wrap gap-2" aria-label={t("catalogManagement")}>
              {access.can("catalog.read") && (
                <Link
                  className="inline-flex min-h-11 items-center rounded-xl border border-slate-300 px-4 text-sm font-semibold aria-[current=page]:bg-slate-100"
                  to={{
                    pathname: location.pathname,
                    search: `?${updateAdminQuery(location.search, { catalogView: "products" })}`,
                  }}
                  aria-current={!pricingView ? "page" : undefined}
                >
                  {t("catalog")}
                </Link>
              )}
              {access.can("buyers.read") && (
                <Link
                  className="inline-flex min-h-11 items-center rounded-xl border border-slate-300 px-4 text-sm font-semibold aria-[current=page]:bg-slate-100"
                  to={{
                    pathname: location.pathname,
                    search: `?${updateAdminQuery(location.search, { catalogView: "commercialPricing", productId: undefined })}`,
                  }}
                  aria-current={pricingView ? "page" : undefined}
                >
                  {t("commercialPricing")}
                </Link>
              )}
            </nav>
          )}
          {sectionAllowed && section === "catalog" && pricingView && (
            <CustomerCategoriesPanel onDirtyChange={onBusinessContentDirtyChange} />
          )}
          {sectionAllowed && section === "catalog" && !pricingView && (
            <>
              <CatalogSection
                products={catalogProducts}
                categories={catalogCategories}
                categoryHierarchy={categories}
                loading={catalogLoading}
                error={catalogListError}
                notice={productNotice}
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
                  updateQuery({ catalogPage: page });
                }}
                {...(access.state === "ready" &&
                !getAccessTokenClaims().support_session_id &&
                access.can("catalog.read") &&
                (access.can("catalog.write") ||
                  access.can("catalog.prices.write") ||
                  access.can("inventory.adjust"))
                  ? {
                      onImport: () => {
                        setCatalogImportMounted(true);
                        setShowCatalogImport(true);
                      },
                    }
                  : {})}
                {...(access.state === "ready" &&
                !getAccessTokenClaims().support_session_id &&
                access.can("catalog.read") &&
                (access.can("catalog.write") ||
                  access.can("catalog.prices.write") ||
                  access.can("inventory.adjust") ||
                  access.can("inventory.alerts.manage"))
                  ? {
                      selectedProductIds: new Set(
                        visibleSelection.map((product) => product.product_id),
                      ),
                      selectionLocked: selectionScopeCurrent && bulkSelectionLocked,
                      onClearSelection: () => setSelectedCatalogProducts([]),
                      onToggleSelection: (product: AdminProductDetail, selected: boolean) => {
                        if (
                          !selectionScopeCurrent ||
                          bulkSelectionLocked ||
                          !Number.isSafeInteger(product.id) ||
                          !product.updatedAt
                        )
                          return;
                        setSelectedCatalogProducts((current) => {
                          const id = String(product.id);
                          if (!selected) return current.filter((item) => item.product_id !== id);
                          if (
                            current.length >= 500 ||
                            current.some((item) => item.product_id === id)
                          )
                            return current;
                          return [
                            ...current,
                            {
                              product_id: id,
                              expected_updated_at: product.updatedAt!,
                              name: product.name,
                              sku: product.sku,
                              active: product.active,
                              inventoryInitialized: product.inventoryInitialized,
                            },
                          ];
                        });
                      },
                      onBulkEdit: () => {
                        setCatalogBulkMounted(true);
                        setShowCatalogBulk(true);
                      },
                    }
                  : {})}
                onManageCategories={() => setShowCategories(true)}
                onAddProduct={() => {
                  dialogGeneration.current += 1;
                  setCatalogError("");
                  setProductEditorRequestId(null);
                  setProductReferenceCopied(false);
                  setProductFormErrors({});
                  setProductValidationAttempt(0);
                  setStagedUploads([]);
                  updateProductFormDirty(false);
                  setShowAddProduct(true);
                }}
                onOpenProduct={openProductDetails}
                onPromoteProduct={
                  !productFormDirty &&
                  !productSaving &&
                  !imageUploading &&
                  access.can("business.settings.manage") &&
                  !getAccessTokenClaims().support_session_id
                    ? (product) =>
                        updateQuery(
                          {
                            section: "business-content",
                            marketingTab: "quick-publish",
                            marketingProductId: product.id,
                            marketingRevisionId: undefined,
                            productId: undefined,
                            reviewImageId: undefined,
                            reviewIntent: undefined,
                          },
                          false,
                        )
                    : undefined
                }
                onEditProduct={(product) => void openEditProduct(product)}
                onStatus={(product, active) => {
                  setProductStatusReason("");
                  setProductStatusRequest({ product, active });
                }}
              />

              {selectedProductId !== null && (
                <ProductDetailModal
                  productId={selectedProductId}
                  review={
                    reviewImageId !== null
                      ? {
                          imageId: reviewImageId,
                          ...(reviewIntent ? { intent: reviewIntent } : {}),
                        }
                      : null
                  }
                  onClose={closeProductDetails}
                  onEdit={(product, review) => {
                    reopenProductIdAfterEdit.current = product.id;
                    closeProductDetails();
                    void openEditProduct(product, review);
                  }}
                />
              )}

              {access.canAll("catalog.write", "catalog.prices.write", "inventory.adjust") &&
                showAddProduct && (
                  <Dialog
                    kicker={t("newProduct")}
                    title={newProductId ? t("reviewImageEnhancements") : t("addToCatalog")}
                    closeLabel={imageUploading ? t("uploadInProgress") : t("close")}
                    onClose={() => requestCloseProduct("add")}
                  >
                    <form onSubmit={handleAddProduct} className="space-y-6">
                      {productEditorError && (
                        <div
                          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 [overflow-wrap:anywhere]"
                          role={Object.values(productFormErrors).some(Boolean) ? "region" : "alert"}
                          aria-label={productEditorError}
                        >
                          <span>{productEditorError}</span>
                          {productEditorRequestId && (
                            <div className="flex flex-wrap items-center gap-2">
                              <span>{productEditorRequestId}</span>
                              <button
                                type="button"
                                className="min-h-11 underline"
                                onClick={copyProductRequestReference}
                              >
                                {t("copyRequestReference")}
                              </button>
                              {productReferenceCopied && (
                                <span role="status">{t("copiedToClipboard")}</span>
                              )}
                              {productReferenceCopyFailed && (
                                <>
                                  <span role="status">{t("copyManually")}</span>
                                  <input
                                    ref={productReferenceInputRef}
                                    aria-label={t("errorReference")}
                                    readOnly
                                    value={productEditorRequestId}
                                    onFocus={(event) => event.currentTarget.select()}
                                    className="min-h-11 w-48 rounded-lg border px-2"
                                  />
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                      {productNotice && (
                        <div
                          className="p-3 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 text-xs font-semibold"
                          role="status"
                        >
                          {productNotice}
                        </div>
                      )}
                      <ProductFormFields
                        value={newProduct}
                        categories={categories}
                        categoriesLoading={categoriesLoading}
                        categoriesError={categoryLoadError}
                        onRetryCategories={() => {
                          void categoriesQuery.refetch();
                        }}
                        errors={productFormErrors}
                        validationAttempt={productValidationAttempt}
                        skuEditable={newProductId === null}
                        skuAvailable={newProductId === null ? skuAvailable : null}
                        disabled={newProductId !== null || productSaving}
                        imageUploading={imageUploading}
                        pendingPreviews={pendingPreviews}
                        onFieldChange={(field, value) => {
                          updateProductFormDirty(true);
                          setNewProduct((product) => ({
                            ...product,
                            [field]: value,
                            ...(field === "category"
                              ? {
                                  additional_category_ids: product.additional_category_ids.filter(
                                    (id) =>
                                      categories.find((category) => category.id === id)?.name !==
                                      value,
                                  ),
                                }
                              : {}),
                          }));
                          setProductFormErrors((errors) => ({
                            ...errors,
                            [field]: undefined,
                          }));
                        }}
                        onPriceUnitChange={(price_unit: PriceUnit) => {
                          updateProductFormDirty(true);
                          setNewProduct((product) => ({
                            ...product,
                            price_unit,
                            pieces_per_unit: piecesPerUnitForSelection(
                              price_unit,
                              product.pieces_per_unit,
                            ),
                            custom_unit_label:
                              price_unit === "custom"
                                ? product.price_unit === "custom"
                                  ? product.custom_unit_label
                                  : ""
                                : "",
                          }));
                          setProductFormErrors((errors) => ({ ...errors, price_unit: undefined }));
                        }}
                        onAdditionalCategoriesChange={(ids) => {
                          updateProductFormDirty(true);
                          setNewProduct((product) => ({
                            ...product,
                            additional_category_ids: ids,
                          }));
                          setProductFormErrors((errors) => ({
                            ...errors,
                            additional_category_ids: undefined,
                          }));
                        }}
                        onLocalizedFieldChange={(language: Language, field, value) => {
                          updateProductFormDirty(true);
                          setNewProduct((product) => ({
                            ...product,
                            localized: {
                              ...product.localized,
                              [language]: { ...product.localized?.[language], [field]: value },
                            },
                          }));
                        }}
                        onToggleShowStock={(show) => {
                          updateProductFormDirty(true);
                          setNewProduct((product) => ({
                            ...product,
                            show_stock_to_buyers: show,
                          }));
                        }}
                        onImageUpload={(event) => {
                          updateProductFormDirty(true);
                          handleImageUpload(event);
                        }}
                        onRemoveImage={(url) => {
                          updateProductFormDirty(true);
                          removeStagedImage(url);
                          setNewProduct((product) => ({
                            ...product,
                            image_urls: product.image_urls.filter((image) => image !== url),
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
              {[
                "catalog.write",
                "catalog.prices.write",
                "inventory.adjust",
                "inventory.alerts.manage",
                "media.write",
              ].some(access.can) &&
                editingProduct && (
                  <Dialog
                    kicker={t("editProduct")}
                    title={editingProduct.name}
                    closeLabel={imageUploading ? t("uploadInProgress") : t("close")}
                    onClose={() => requestCloseProduct("edit")}
                  >
                    <form onSubmit={handleSaveEditProduct} className="space-y-6">
                      {!productConflict && (productEditorError || visibleProductDetailError) && (
                        <div
                          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 [overflow-wrap:anywhere]"
                          role={Object.values(productFormErrors).some(Boolean) ? "region" : "alert"}
                          aria-label={productEditorError || visibleProductDetailError}
                        >
                          <span>{productEditorError || visibleProductDetailError}</span>
                          {productEditorRequestId && productEditorError && (
                            <div className="flex flex-wrap items-center gap-2">
                              <span>{productEditorRequestId}</span>
                              <button
                                type="button"
                                className="min-h-11 underline"
                                onClick={copyProductRequestReference}
                              >
                                {t("copyRequestReference")}
                              </button>
                              {productReferenceCopied && (
                                <span role="status">{t("copiedToClipboard")}</span>
                              )}
                              {productReferenceCopyFailed && (
                                <>
                                  <span role="status">{t("copyManually")}</span>
                                  <input
                                    ref={productReferenceInputRef}
                                    aria-label={t("errorReference")}
                                    readOnly
                                    value={productEditorRequestId}
                                    onFocus={(event) => event.currentTarget.select()}
                                    className="min-h-11 w-48 rounded-lg border px-2"
                                  />
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                      {productConflict && (
                        <div className="space-y-2">
                          {productConflictRefreshError && (
                            <p
                              role="alert"
                              className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"
                            >
                              {productConflictRefreshError}
                            </p>
                          )}
                          <RecoveryGuidance
                            titleKey="productConflictRecoveryTitle"
                            descriptionKey="productConflictRecoveryDescription"
                            severity="warning"
                            steps={
                              access.state === "ready" && access.can("catalog.read")
                                ? [
                                    { key: "productConflictRecoveryStepReload" },
                                    { key: "productConflictRecoveryStepReapply" },
                                  ]
                                : [{ key: "productConflictRecoveryStepAccess" }]
                            }
                            requestId={productConflictGuidanceRequestId ?? productEditorRequestId}
                            defaultExpanded
                            actions={
                              access.state === "ready" && access.can("catalog.read")
                                ? [
                                    {
                                      type: "button",
                                      id: "reload-latest-product",
                                      labelKey: "catalogReloadLatest",
                                      onClick: requestProductConflictReload,
                                      disabled: productSaving,
                                      pending: productConflictRefreshPending,
                                      primary: true,
                                    },
                                    {
                                      type: "button",
                                      id: "reapply-product-draft",
                                      labelKey: "catalogReapplyDraft",
                                      onClick: () => refreshProductConflict("reapply"),
                                      disabled: productSaving,
                                      pending: productConflictRefreshPending,
                                    },
                                  ]
                                : []
                            }
                          />
                        </div>
                      )}
                      {activeSellingUnitRecovery &&
                        hasSellingUnitCorrection &&
                        !sellingUnitCorrectionOpen &&
                        renderSellingUnitRecovery(activeSellingUnitRecovery)}
                      <ProductFormFields
                        value={{
                          ...editingProduct,
                          description: editingProduct.description ?? "",
                          image_urls: editingProduct.images,
                        }}
                        categories={categories}
                        categoriesLoading={categoriesLoading}
                        categoriesError={categoryLoadError}
                        onRetryCategories={() => {
                          void categoriesQuery.refetch();
                        }}
                        errors={productFormErrors}
                        validationAttempt={productValidationAttempt}
                        skuEditable={canWriteCatalog}
                        skuOptional={false}
                        skuAvailable={skuAvailable}
                        showLowStockThreshold={access.can("inventory.alerts.manage")}
                        disabled={productSaving || productDetailLoading || imageUploading}
                        imagesLoading={productDetailLoading}
                        imageUploading={imageUploading}
                        imageAssets={imageEnhancements}
                        pendingPreviews={pendingPreviews}
                        onFieldChange={(field: ProductFormField, value) => {
                          if (productSaving) return;
                          updateProductFormDirty(true);
                          if (field === "pieces_per_unit" || field === "custom_unit_label") {
                            clearSellingUnitCorrectionReadinessError();
                          }
                          setEditingProduct((product) =>
                            product
                              ? {
                                  ...product,
                                  [field]: value,
                                  ...(field === "category"
                                    ? {
                                        additional_category_ids:
                                          product.additional_category_ids.filter(
                                            (id) =>
                                              categories.find((category) => category.id === id)
                                                ?.name !== value,
                                          ),
                                      }
                                    : {}),
                                }
                              : null,
                          );
                          setProductFormErrors((errors) => ({
                            ...errors,
                            [field]: undefined,
                          }));
                        }}
                        onPriceUnitChange={(price_unit: PriceUnit) => {
                          if (productSaving) return;
                          updateProductFormDirty(true);
                          clearSellingUnitCorrectionReadinessError();
                          setEditingProduct((product) =>
                            product
                              ? {
                                  ...product,
                                  price_unit,
                                  pieces_per_unit: piecesPerUnitForSelection(
                                    price_unit,
                                    product.pieces_per_unit,
                                  ),
                                  custom_unit_label:
                                    price_unit === "custom"
                                      ? product.price_unit === "custom"
                                        ? product.custom_unit_label
                                        : ""
                                      : "",
                                }
                              : product,
                          );
                          setProductFormErrors((errors) => ({ ...errors, price_unit: undefined }));
                        }}
                        onAdditionalCategoriesChange={(ids) => {
                          if (productSaving) return;
                          updateProductFormDirty(true);
                          setEditingProduct((product) =>
                            product ? { ...product, additional_category_ids: ids } : null,
                          );
                          setProductFormErrors((errors) => ({
                            ...errors,
                            additional_category_ids: undefined,
                          }));
                        }}
                        onLocalizedFieldChange={(language: Language, field, value) => {
                          if (productSaving) return;
                          updateProductFormDirty(true);
                          setEditingProduct((product) =>
                            product
                              ? {
                                  ...product,
                                  localized: {
                                    ...product.localized,
                                    [language]: {
                                      ...product.localized?.[language],
                                      [field]: value,
                                    },
                                  },
                                }
                              : null,
                          );
                        }}
                        onToggleShowStock={(show) => {
                          if (productSaving) return;
                          updateProductFormDirty(true);
                          setEditingProduct((product) =>
                            product ? { ...product, show_stock_to_buyers: show } : null,
                          );
                        }}
                        onImageUpload={(event) => {
                          if (productSaving) return;
                          updateProductFormDirty(true);
                          handleEditImageUpload(event);
                        }}
                        onRemoveImage={(url) => {
                          if (productSaving) return;
                          updateProductFormDirty(true);
                          removeStagedImage(url);
                          setEditingProduct((product) =>
                            product
                              ? {
                                  ...product,
                                  images: product.images.filter((image) => image !== url),
                                }
                              : null,
                          );
                        }}
                        onOpenMediaPicker={() => {
                          if (!productSaving) setPickerTarget("edit");
                        }}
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
                        {hasSellingUnitCorrection &&
                          access.can("catalog.prices.write") &&
                          hasExistingInventory(editProductQuery.data) && (
                            <button
                              type="button"
                              className="min-h-[40px] px-4 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-bold text-xs cursor-pointer transition-colors"
                              disabled={
                                productDetailLoading ||
                                Boolean(editProductQuery.error) ||
                                productSaving ||
                                imageUploading ||
                                editProductQuery.data?.inventoryInitialized !== true
                              }
                              onClick={() => {
                                if (editProductQuery.data?.inventoryInitialized !== true) {
                                  setSellingUnitRecovery({
                                    productId: editingProduct.id,
                                    condition:
                                      editProductQuery.data?.inventoryInitialized === false
                                        ? "not_initialized"
                                        : "readiness_unknown",
                                    requestId: null,
                                    source: "local",
                                  });
                                  return;
                                }
                                openSellingUnitCorrection();
                              }}
                            >
                              <ShieldCheck size={14} aria-hidden="true" className="inline mr-1" />
                              {t("correctSellingUnit")}
                            </button>
                          )}
                        <AsyncButton
                          type="submit"
                          className="min-h-[40px] px-5 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors flex items-center gap-1.5"
                          pending={productSaving}
                          disabled={
                            productDetailLoading || imageUploading || skuAvailable === false
                          }
                          pendingLabel={t("saving")}
                        >
                          <Check size={14} aria-hidden="true" /> {t("saveChanges")}
                        </AsyncButton>
                      </div>
                    </form>
                  </Dialog>
                )}
              {sellingUnitCorrectionOpen &&
                editingProduct &&
                editProductQuery.data &&
                (() => {
                  const current = editProductQuery.data;
                  const proposed = editingProduct;
                  const currentUnit =
                    sellingUnitLabel(
                      current.priceUnit,
                      storedPiecesPerUnit(current),
                      current.customUnitLabel,
                      t,
                      formatNumber,
                    ) ?? "—";
                  const proposedUnit =
                    sellingUnitLabel(
                      proposed.price_unit,
                      Number(proposed.pieces_per_unit),
                      proposed.custom_unit_label,
                      t,
                      formatNumber,
                    ) ?? "—";
                  return (
                    <Dialog
                      kicker={t("correctSellingUnit")}
                      title={current.name}
                      closeLabel={t("close")}
                      onClose={() => {
                        if (!sellingUnitCorrectionSaving) setSellingUnitCorrectionOpen(false);
                      }}
                    >
                      <div className="space-y-4 text-sm">
                        {current.inventoryInitialized === true && (
                          <p
                            className="rounded-lg bg-emerald-50 p-3 text-emerald-800"
                            role="status"
                          >
                            {t("sellingUnitCorrectionInitializedNotice")}
                          </p>
                        )}
                        <p className="text-slate-600">
                          {t("sellingUnitCorrectionProduct", { sku: current.sku })}
                        </p>
                        <dl className="grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-4">
                          <div>
                            <dt className="font-semibold text-slate-600">
                              {t("sellingUnitCorrectionCurrent")}
                            </dt>
                            <dd className="text-slate-900">{currentUnit}</dd>
                          </div>
                          <div>
                            <dt className="font-semibold text-slate-600">
                              {t("sellingUnitCorrectionProposed")}
                            </dt>
                            <dd className="text-slate-900">{proposedUnit}</dd>
                          </div>
                          <div>
                            <dt className="font-semibold text-slate-600">
                              {t("sellingUnitCorrectionPrices")}
                            </dt>
                            <dd className="text-slate-900">
                              {t("sellingUnitCorrectionPriceValues", {
                                price: formatCurrency(current.price),
                                previous:
                                  current.oldPrice == null ? "—" : formatCurrency(current.oldPrice),
                                offer:
                                  current.offerPrice == null
                                    ? "—"
                                    : formatCurrency(current.offerPrice),
                                starts:
                                  current.offerStartsAt == null
                                    ? "—"
                                    : formatDateTime(current.offerStartsAt),
                                ends:
                                  current.offerEndsAt == null
                                    ? "—"
                                    : formatDateTime(current.offerEndsAt),
                              })}
                            </dd>
                          </div>
                          <div>
                            <dt className="font-semibold text-slate-600">
                              {t("sellingUnitCorrectionStock")}
                            </dt>
                            <dd className="text-slate-900">
                              {t("sellingUnitCorrectionStockValues", {
                                onHand: formatNumber(current.onHandStock ?? current.stock),
                                reserved: formatNumber(current.reservedStock ?? 0),
                                nonSellable: formatNumber(current.nonSellableStock ?? 0),
                                available:
                                  current.availableStock == null
                                    ? "—"
                                    : formatNumber(current.availableStock),
                              })}
                            </dd>
                          </div>
                        </dl>
                        {activeSellingUnitRecovery?.productId === current.id ? (
                          renderSellingUnitRecovery(activeSellingUnitRecovery)
                        ) : sellingUnitCorrectionError ? (
                          <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700">
                            {sellingUnitCorrectionError}
                          </p>
                        ) : null}
                        <label className="block space-y-1.5 font-semibold text-slate-700">
                          <span>{t("sellingUnitCorrectionReasonLabel")}</span>
                          <textarea
                            ref={sellingUnitCorrectionReasonRef}
                            aria-label={t("sellingUnitCorrectionReasonLabel")}
                            value={sellingUnitCorrectionReason}
                            maxLength={500}
                            aria-invalid={Boolean(sellingUnitCorrectionReasonError)}
                            aria-describedby={`selling-unit-correction-reason-hint${sellingUnitCorrectionReasonError ? " selling-unit-correction-reason-error" : ""}`}
                            rows={3}
                            onChange={(event) => {
                              setSellingUnitCorrectionReason(event.target.value);
                              setSellingUnitCorrectionReasonError("");
                            }}
                            disabled={sellingUnitCorrectionSaving}
                            className="w-full rounded-xl border border-slate-300 px-3 py-2 font-normal"
                          />
                          <small
                            id="selling-unit-correction-reason-hint"
                            className="block font-normal text-slate-500"
                          >
                            {t("sellingUnitCorrectionReasonHint")}
                          </small>
                          {sellingUnitCorrectionReasonError && (
                            <small
                              id="selling-unit-correction-reason-error"
                              role="alert"
                              className="block font-normal text-red-700"
                            >
                              {sellingUnitCorrectionReasonError}
                            </small>
                          )}
                        </label>
                        <label className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950">
                          <input
                            type="checkbox"
                            checked={sellingUnitCorrectionConfirmed}
                            onChange={(event) => {
                              const product = editProductQuery.data;
                              const draft = editingProduct;
                              if (
                                event.target.checked &&
                                !productDetailLoading &&
                                !editProductQuery.error &&
                                product &&
                                draft &&
                                product.id === draft.id
                              ) {
                                setSellingUnitCorrectionReviewSnapshot(
                                  sellingUnitCorrectionSnapshot(product, draft),
                                );
                                setSellingUnitCorrectionConfirmed(true);
                              } else {
                                setSellingUnitCorrectionReviewSnapshot(null);
                                setSellingUnitCorrectionConfirmed(false);
                              }
                              setSellingUnitCorrectionError("");
                            }}
                            disabled={
                              sellingUnitCorrectionSaving ||
                              productDetailLoading ||
                              Boolean(editProductQuery.error)
                            }
                            className="mt-0.5 size-4 accent-amber-700"
                          />
                          <span>{t("sellingUnitCorrectionConfirmation")}</span>
                        </label>
                        <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
                          <button
                            type="button"
                            className="min-h-11 rounded-xl border border-slate-200 px-4 font-semibold"
                            disabled={sellingUnitCorrectionSaving}
                            onClick={() => setSellingUnitCorrectionOpen(false)}
                          >
                            {t("cancel")}
                          </button>
                          <AsyncButton
                            type="button"
                            className="min-h-11 rounded-xl bg-brand px-4 font-semibold text-white disabled:opacity-50"
                            pending={sellingUnitCorrectionSaving}
                            disabled={
                              productDetailLoading ||
                              Boolean(editProductQuery.error) ||
                              !current.updatedAt ||
                              !hasSellingUnitCorrection
                            }
                            pendingLabel={t("sellingUnitCorrectionSaving")}
                            onClick={() => void handleCorrectSellingUnit()}
                          >
                            {t("sellingUnitCorrectionSave")}
                          </AsyncButton>
                        </div>
                      </div>
                    </Dialog>
                  );
                })()}
              {access.can("categories.write") && showCategories && (
                <CategoryManagerDialog
                  categories={categories}
                  loading={categoriesLoading}
                  error={catalogError}
                  onReset={() => setCatalogError("")}
                  saving={categorySaving}
                  deleteRecovery={categoryDeleteRecovery}
                  onViewProducts={categoryProductsHref}
                  actionId={categoryActionId}
                  newCategoryName={newCategoryName}
                  onNameChange={setNewCategoryName}
                  localized={newCategoryLocalized}
                  onLocalizedChange={(language, value) =>
                    setNewCategoryLocalized((current) => ({ ...current, [language]: value }))
                  }
                  onCreate={handleCreateCategory}
                  onToggle={(category) => void toggleCategory(category)}
                  onRename={handleRenameCategory}
                  onDelete={handleDeleteCategory}
                  onClose={() => setShowCategories(false)}
                />
              )}
            </>
          )}

          {access.can("orders.read") && selectedOrderId !== null && (
            <AdminOrderDetailModal
              orderId={selectedOrderId}
              onDirtyChange={onBusinessContentDirtyChange}
              onClose={() => {
                setSelectedOrderId(null);
                updateQuery({ orderNumber: undefined });
              }}
              onMutated={() => {
                void queryClient.invalidateQueries({ queryKey: ["admin", "sales"] });
                void orderQuery.refetch();
                onPortalRefresh();
              }}
            />
          )}
        </Suspense>
        {statusRequest && (
          <Dialog
            kicker={t("confirmStatusChange")}
            title={`${t(buyerStatusAction(statusRequest))}: ${statusRequest.business}`}
            closeLabel={t("close")}
            onClose={() => {
              if (!buyerActionInFlight.current) setStatusRequest(null);
            }}
          >
            <form noValidate onSubmit={confirmBuyerStatus} className="space-y-4">
              <p className="text-xs text-slate-600">{t("statusChangeWarning")}</p>
              <label className="block space-y-1 text-xs font-bold text-slate-700">
                {t("rejectReason")}
                <textarea
                  ref={statusReasonRef}
                  name="status-reason"
                  aria-label={t("rejectReason")}
                  aria-invalid={statusReasonError ? true : undefined}
                  aria-describedby={statusReasonError ? "buyer-status-reason-error" : undefined}
                  value={statusReason}
                  onChange={(event) => {
                    setStatusReason(event.target.value);
                    setStatusReasonError(null);
                  }}
                  required
                  disabled={buyerActionId !== null}
                  maxLength={500}
                  rows={4}
                  placeholder={t("reasonPlaceholder")}
                  className="w-full rounded-xl border border-slate-300 p-3 text-xs focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                />
              </label>
              {statusReasonError && (
                <p id="buyer-status-reason-error" role="alert" className="text-xs text-red-700">
                  {t(statusReasonError)}
                </p>
              )}
              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={buyerActionId !== null}
                  className="min-h-11 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  onClick={() => setStatusRequest(null)}
                >
                  {t("cancel")}
                </button>
                <AsyncButton
                  type="submit"
                  className="min-h-11 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs cursor-pointer disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
                  pending={buyerActionId !== null}
                  pendingLabel={t("submitting")}
                >
                  {t("confirm")}
                </AsyncButton>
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
              if (categoryActionId === null) {
                setCategoryToggleRequest(null);
                setCategoryToggleError("");
                setCategoryToggleBlocked(false);
                setCategoryToggleRequestId(null);
              }
            }}
          >
            <div className="space-y-4">
              <p className="text-xs text-slate-600">{t("statusChangeWarning")}</p>
              {categoryToggleError && (
                <p role="alert" className="text-sm text-red-700">
                  {categoryToggleError}
                </p>
              )}
              {categoryToggleBlocked && (
                <RecoveryGuidance
                  titleKey="categoryActiveRecoveryTitle"
                  descriptionKey="categoryActiveRecoveryDescription"
                  severity="warning"
                  steps={[
                    { key: "categoryActiveRecoveryStepReview" },
                    { key: "categoryActiveRecoveryStepAccess" },
                    { key: "categoryActiveRecoveryStepResolve" },
                    { key: "categoryActiveRecoveryStepRetry" },
                  ]}
                  requestId={categoryToggleRequestId}
                  actions={(() => {
                    const href = categoryProductsHref(categoryToggleRequest, "active");
                    return href
                      ? [
                          {
                            type: "link" as const,
                            id: "view-active-products",
                            labelKey: "categoryViewActiveProducts" as const,
                            href,
                            target: "_blank" as const,
                            primary: true,
                          },
                        ]
                      : [];
                  })()}
                  defaultExpanded
                />
              )}
              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  className="min-h-11 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  disabled={categoryActionId !== null}
                  onClick={() => {
                    setCategoryToggleRequest(null);
                    setCategoryToggleError("");
                    setCategoryToggleBlocked(false);
                    setCategoryToggleRequestId(null);
                  }}
                >
                  {t("cancel")}
                </button>
                <AsyncButton
                  type="button"
                  className={`min-h-11 px-4 rounded-xl font-bold text-xs text-white ${categoryToggleRequest.active ? "bg-red-600 hover:bg-red-700" : "bg-emerald-600 hover:bg-emerald-700"}`}
                  pending={categoryActionId !== null}
                  pendingLabel={t("saving")}
                  onClick={() => void confirmCategoryToggle()}
                >
                  {categoryToggleRequest.active ? t("disable") : t("reactivate")}
                </AsyncButton>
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
                <button
                  type="button"
                  className="min-h-11 px-4 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-bold hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  onClick={() => setProductCloseRequest(null)}
                >
                  {t("cancel")}
                </button>
                <button
                  type="button"
                  className="min-h-11 px-4 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
                  onClick={() => {
                    const target = productCloseRequest;
                    setProductCloseRequest(null);
                    if (target === "add") closeAddProduct();
                    else closeEditProduct();
                  }}
                >
                  {t("discardChanges")}
                </button>
              </div>
            </div>
          </Dialog>
        )}
        {productConflictReloadConfirm && (
          <Dialog
            kicker={t("catalogManagement")}
            title={t("productConflictReloadConfirmTitle")}
            closeLabel={t("close")}
            onClose={() => {
              if (!productConflictRefreshPending) setProductConflictReloadConfirm(false);
            }}
          >
            <div className="space-y-4">
              <p className="text-sm leading-6">{t("productConflictReloadConfirmDescription")}</p>
              {!(access.state === "ready" && access.can("catalog.read")) && (
                <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                  {t("productConflictReloadConfirmAccess")}
                </p>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  className="min-h-11 rounded-lg border border-slate-300 px-4 font-semibold"
                  disabled={productConflictRefreshPending}
                  onClick={() => setProductConflictReloadConfirm(false)}
                >
                  {t("cancel")}
                </button>
                <AsyncButton
                  type="button"
                  className="min-h-11 rounded-lg bg-brand px-4 font-semibold text-white disabled:opacity-50"
                  pending={productConflictRefreshPending}
                  disabled={
                    productConflictRefreshPending ||
                    access.state !== "ready" ||
                    !access.can("catalog.read")
                  }
                  pendingLabel={t("recoveryRefreshing")}
                  onClick={() => {
                    setProductConflictReloadConfirm(false);
                    void refreshProductConflict("reload");
                  }}
                >
                  {t("catalogReloadLatest")}
                </AsyncButton>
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
                    onChange={(event) => setProductStatusReason(event.target.value)}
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
                  disabled={!productStatusRequest.active && !productStatusReason.trim()}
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
        {catalogBulkMounted && (
          <CatalogBulkEditDialog
            open={showCatalogBulk && section === "catalog" && !pricingView}
            selected={visibleSelection}
            onClose={() => setShowCatalogBulk(false)}
            onPendingChange={setBulkSelectionLocked}
            onDenied={() => {
              setSelectedCatalogProducts([]);
              setBulkSelectionLocked(false);
              setCatalogError(t("importDenied"));
            }}
            onComplete={() => {
              setSelectedCatalogProducts([]);
              void Promise.allSettled([refreshCatalog(), onPortalRefresh()]);
            }}
          />
        )}
      </Suspense>
      <Suspense fallback={null}>
        {catalogImportMounted && (
          <CatalogImportDialog
            open={showCatalogImport && section === "catalog" && !pricingView}
            onClose={() => setShowCatalogImport(false)}
            onComplete={() => {
              void Promise.allSettled([refreshCatalog(), onPortalRefresh()]);
            }}
          />
        )}
      </Suspense>
      <Suspense fallback={null}>
        {pickerTarget !== null && (
          <MediaPickerModal
            onClose={() => setPickerTarget(null)}
            onSelect={handleMediaPickerSelect}
            multiple={true}
            selectedUrls={
              pickerTarget === "new" ? newProduct.image_urls : (editingProduct?.images ?? [])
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
  return (
    <BrowserRouter>
      <AdminDashboardContent {...props} />
    </BrowserRouter>
  );
}
