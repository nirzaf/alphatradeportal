import { useReferralJourney } from "@/analytics/useReferralJourney";
import { buyerProductIntent } from "./productIntent";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { BrowserRouter, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import type { SignupNames } from "./components/auth/LoginScreen";
import { useAuth } from "@alphatrade/shared/auth";
import { CartProvider } from "@/contexts/CartContext";
import { useBusinessContent, usePortalData } from "@alphatrade/shared/api";
import {
  Toast,
  Dialog,
  AuthReadBoundaryScreen,
  PortalSupportAccessGate,
  resolveLocalizedText,
  useCatalogProduct,
  useCatalogProductsByIds,
  useLanguage,
  useToast,
  type Product,
} from "@alphatrade/shared";
import { getAccessTokenClaims } from "@alphatrade/shared/auth";
import { submitBuyerFeedback } from "@alphatrade/shared/api";
import { readPublicGuide, savePublicGuide } from "@/pwa/publicOfflineGuide";
import type { NotificationDestination } from "@alphatrade/shared/api";
import {
  getSavedProductIds,
  importLegacyFavorites,
  removeSavedProduct,
  saveProduct,
} from "@/api/buyerFeatures";
import Header from "@/components/layout/Header";
import { CatalogSearch } from "@/components/catalog/CatalogSearch";

import MobileTabBar from "@/components/layout/MobileTabBar";
import type { TrackingOrder } from "@/components/common/TrackingDrawer";
import { trackCatalogEvent } from "@/analytics/catalogAnalytics";
import { applyBuyerSeo } from "@/seo";
import { usePromotionAttribution } from "@/analytics/usePromotionAttribution";
import PromotionFragmentSync from "@/analytics/PromotionFragmentSync";
import PromotionConsentControl from "@/components/common/PromotionConsentControl";

const CatalogView = lazy(() => import("@/components/catalog/CatalogView"));
const LoginScreen = lazy(() => import("@/components/auth/LoginScreen"));
const PublicLandingPage = lazy(() => import("@/components/landing/PublicLandingPage"));
const ProfileSetupScreen = lazy(() => import("@/components/auth/ProfileSetupScreen"));
const AccountStatusScreen = lazy(() => import("@/components/auth/AccountStatusScreen"));
const AdminRedirectScreen = lazy(() => import("@/components/auth/AdminRedirectScreen"));
const ResetPasswordScreen = lazy(() => import("@/components/auth/ResetPasswordScreen"));
const PhoneEnrollmentScreen = lazy(() => import("@/components/auth/PhoneEnrollmentScreen"));
const WhatsAppLinkDialog = lazy(() => import("@/components/auth/WhatsAppLinkDialog"));
const WhatsAppSettings = lazy(() => import("@/components/auth/WhatsAppSettings"));
const BuyerDashboard = lazy(() => import("@/components/dashboard/buyer/BuyerDashboard"));
const CartDrawer = lazy(() => import("@/components/catalog/CartDrawer"));
const ProductDetailDrawer = lazy(() => import("@/components/catalog/ProductDetailDrawer"));
const DeliveryPolicyModal = lazy(() => import("@/components/common/DeliveryPolicyModal"));
const SupplierAssuranceModal = lazy(() => import("@/components/common/SupplierAssuranceModal"));
const TrackingDrawer = lazy(() => import("@/components/common/TrackingDrawer"));
const FeedbackDialog = lazy(() => import("@alphatrade/shared/components/common/FeedbackDialog"));
const ProfileModal = lazy(() => import("@alphatrade/shared/components/common/ProfileModal"));

const FAVORITES_STORAGE_KEY = "atc.buyer.favorites";

function normalizeFavoriteIds(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const candidate of value) {
    if (
      typeof candidate !== "number" ||
      !Number.isFinite(candidate) ||
      !Number.isInteger(candidate) ||
      candidate <= 0
    )
      continue;
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    ids.push(candidate);
  }
  return ids;
}

function readFavoriteIds(): number[] {
  try {
    const stored = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
    return stored ? normalizeFavoriteIds(JSON.parse(stored) as unknown) : [];
  } catch {
    return [];
  }
}

export function AppContent() {
  const { t, language, formatDateTime } = useLanguage();
  const { user, loading: authLoading, authReadState, refreshUser, logout } = useAuth();
  const [signupNames, setSignupNames] = useState<SignupNames>();
  useEffect(() => {
    if (user?.status !== "profile_required") {
      setSignupNames(undefined);
    }
  }, [user?.status]);
  const claims = getAccessTokenClaims();
  const superAdminElevated =
    claims.super_admin_elevated === true &&
    Number(claims.super_admin_elevated_until || 0) > Date.now() / 1000;
  const canLoadBuyerPortal =
    !!user &&
    user.status === "active" &&
    user.role !== "admin" &&
    user.role !== "catalog_staff" &&
    (user.role !== "super_admin" || superAdminElevated);
  const { portalData, isFetching, readFailure, lastSuccessfulFetchAt, refetch } =
    usePortalData(canLoadBuyerPortal);
  const {
    content: businessContent,
    sourceContent,
    sourceUpdatedAtMs,
    sourceIsSuccess,
  } = useBusinessContent(!!user);
  useEffect(() => {
    if (sourceIsSuccess && sourceContent && sourceUpdatedAtMs > 0) {
      savePublicGuide(sourceContent, sourceUpdatedAtMs);
    }
  }, [sourceContent, sourceUpdatedAtMs, sourceIsSuccess]);
  useEffect(() => {
    let timer: number | undefined;
    const scheduleExpiry = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      const guide = readPublicGuide();
      if (guide) {
        const remaining = Date.parse(guide.fetched_at_utc) + 24 * 60 * 60 * 1000 - Date.now();
        timer = window.setTimeout(scheduleExpiry, Math.max(0, remaining + 1));
      }
    };
    scheduleExpiry();
    window.addEventListener("storage", scheduleExpiry);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener("storage", scheduleExpiry);
    };
  }, [sourceUpdatedAtMs]);
  const [catalogProductCache, setCatalogProductCache] = useState<Product[]>([]);
  const [favoriteIds, setFavoriteIds] = useState<number[]>([]);
  const [favoriteIdsLoading, setFavoriteIdsLoading] = useState(false);
  const [favoriteIdsError, setFavoriteIdsError] = useState(false);
  const [favoriteIdsLoadedFor, setFavoriteIdsLoadedFor] = useState<number | null>(null);
  const [favoriteIdsLoadAttempt, setFavoriteIdsLoadAttempt] = useState(0);
  const [favoriteWriteFailure, setFavoriteWriteFailure] = useState<{
    buyerId: number;
    productId: number;
    sequence: number;
    added: boolean;
  } | null>(null);
  const favoriteState = useRef<number[]>([]);
  const favoriteGeneration = useRef(0);
  const favoriteWriteSequence = useRef(0);
  const favoritesReady = useRef(false);
  const favoriteQueues = useRef(new Map<number, Promise<void>>());
  const favoriteMutations = useRef(new Map<number, number>());
  const confirmedFavorites = useRef(new Set<number>());
  const { toast, showToast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const [whatsAppChallenge, setWhatsAppChallenge] = useState<string | null>(null);
  useEffect(() => {
    const match = /^#whatsapp-link=([A-Za-z0-9_-]{43})$/.exec(location.hash);
    if (!match) return;
    setWhatsAppChallenge(match[1]);
    navigate(
      { pathname: location.pathname, search: location.search, hash: "" },
      { replace: true, state: location.state, preventScrollReset: true },
    );
  }, [location, navigate]);
  const promotionAttribution = usePromotionAttribution(
    user,
    !authLoading && authReadState === "ready",
  );
  const [searchParams, setSearchParams] = useSearchParams();
  const view: "catalog" | "buyer" = searchParams.get("view") === "buyer" ? "buyer" : "catalog";
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showPromotionPrivacy, setShowPromotionPrivacy] = useState(false);
  const [promotionCloseBlocked, setPromotionCloseBlocked] = useState(false);
  const [showFeedbackDialog, setShowFeedbackDialog] = useState(false);
  const [showDeliveryPolicy, setShowDeliveryPolicy] = useState(false);
  const [showSupplierAssurance, setShowSupplierAssurance] = useState(false);
  const [selectedTrackingOrder, setSelectedTrackingOrder] = useState<TrackingOrder | null>(null);
  const [feedbackRetentionUserId, setFeedbackRetentionUserId] = useState<number | null>(null);

  useEffect(() => {
    void applyBuyerSeo({
      privatePage: Boolean(user) || location.pathname === "/reset-password",
    });
  }, [location.pathname, user]);
  const [searchQuery, setSearchQueryState] = useState(() => searchParams.get("q") ?? "");
  const rawProductId = searchParams.get("product");
  const productId = buyerProductIntent(searchParams);
  const pendingPromotionRevision = promotionAttribution.pending?.revisionId;
  const pendingPromotionEncounter = promotionAttribution.pending?.encounteredAt;
  const productDetailQuery = useCatalogProduct(canLoadBuyerPortal ? productId : null);
  const canLoadFavoriteProducts =
    canLoadBuyerPortal && user?.status === "active" && user.role === "buyer";
  const favoriteIdsAvailable =
    canLoadFavoriteProducts &&
    user?.id != null &&
    favoriteIdsLoadedFor === user.id &&
    !favoriteIdsLoading &&
    !favoriteIdsError;
  const visibleFavoriteIds = favoriteIdsAvailable ? favoriteIds : [];
  const favoriteProductsQuery = useCatalogProductsByIds(visibleFavoriteIds, favoriteIdsAvailable);
  const favoriteProducts = favoriteProductsQuery.products;
  const favoriteProductsLoading =
    canLoadFavoriteProducts &&
    !favoriteIdsError &&
    (!favoriteIdsAvailable || favoriteProductsQuery.isPending);
  const favoriteProductsError =
    canLoadFavoriteProducts &&
    (favoriteIdsError || (favoriteIdsAvailable && Boolean(favoriteProductsQuery.error)));
  const favoriteProductIdsKey = favoriteProducts.map((product) => product.id).join(",");
  const productReadFailed = productId !== null && Boolean(productDetailQuery.error);
  const activeProduct =
    productId === null || productReadFailed
      ? null
      : (productDetailQuery.data ?? (selectedProduct?.id === productId ? selectedProduct : null));
  const milestone = useReferralJourney(
    searchParams.get("source") === "facebook" || searchParams.has("fbclid") ? productId : null,
    user?.role === "buyer" && user.status !== "profile_required" && user.id > 0
      ? user.id
      : undefined,
    promotionAttribution.referralEpoch,
    activeProduct?.id,
    Boolean(
      user &&
      (user.role !== "buyer" ||
        !["profile_required", "active", "pending", "pending_approval", "email_unverified"].includes(
          user.status,
        )),
    ),
  );
  const productDrawerPending =
    productId !== null &&
    (productDetailQuery.isFetching || Boolean(activeProduct) || productReadFailed);
  useEffect(() => {
    if (!promotionAttribution.available || user?.status !== "active") {
      setShowPromotionPrivacy(false);
      setPromotionCloseBlocked(false);
    } else if (pendingPromotionRevision && !productDrawerPending) {
      setShowPromotionPrivacy(true);
    }
  }, [
    promotionAttribution.available,
    user?.status,
    pendingPromotionRevision,
    pendingPromotionEncounter,
    productDrawerPending,
  ]);

  const updateQuery = useCallback(
    (updates: Record<string, string | undefined>, replace = true) => {
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current);
          Object.entries(updates).forEach(([key, value]) => {
            if (!value) params.delete(key);
            else params.set(key, value);
          });
          return params.toString() === current.toString() ? current : params;
        },
        { replace },
      );
    },
    [setSearchParams],
  );

  const previousBuyer = useRef<number | null>(null);
  useEffect(() => {
    if (authLoading || authReadState !== "ready") return;
    const current = user?.role === "buyer" && user.id > 0 ? user.id : null;
    const changed = previousBuyer.current !== null && previousBuyer.current !== current;
    previousBuyer.current = current;
    if (changed) {
      setShowProfileModal(false);
      updateQuery({ product: undefined, source: undefined, auth: undefined });
    } else if (user && searchParams.has("auth") && (!rawProductId || productId !== null)) {
      updateQuery({ auth: undefined });
    }
  }, [authLoading, authReadState, user, searchParams, rawProductId, productId, updateQuery]);

  const setView = useCallback(
    (next: "catalog" | "buyer") => {
      const updates: Record<string, string | undefined> = {
        view: next === "buyer" ? next : undefined,
      };
      if (next === "catalog") {
        updates.buyerSection = undefined;
        updates.buyerOrder = undefined;
      }
      updateQuery(updates);
    },
    [updateQuery],
  );
  const openBuyerSection = useCallback(
    (section: "overview" | "orders" | "saved" | "claims") => {
      updateQuery({
        view: "buyer",
        buyerSection: section === "overview" ? undefined : section,
      });
    },
    [updateQuery],
  );

  const handleNotificationNavigate = useCallback(
    (destination: NotificationDestination) => {
      if (destination.kind === "product") {
        updateQuery(
          {
            view: undefined,
            buyerSection: undefined,
            buyerOrder: undefined,
            claimId: undefined,
            product: String(destination.productId),
          },
          false,
        );
        return;
      }
      if (destination.kind === "claim") {
        updateQuery(
          {
            view: "buyer",
            buyerSection: "claims",
            buyerOrder: undefined,
            product: undefined,
            claimId: String(destination.claimId),
          },
          false,
        );
        return;
      }
      if (destination.kind === "buyer") {
        updateQuery(
          {
            view: "buyer",
            buyerSection: undefined,
            buyerOrder: undefined,
            product: undefined,
            claimId: undefined,
          },
          false,
        );
        return;
      }
      if (destination.kind === "orders") {
        updateQuery(
          {
            view: "buyer",
            buyerSection: "orders",
            buyerOrder: undefined,
            product: undefined,
            claimId: undefined,
          },
          false,
        );
        return;
      }
      if (destination.kind === "order") {
        updateQuery(
          {
            view: "buyer",
            buyerSection: "orders",
            buyerOrder: destination.orderNumber,
            product: undefined,
            claimId: undefined,
          },
          false,
        );
      }
    },
    [updateQuery],
  );

  const openProduct = useCallback(
    (product: Product) => {
      setSelectedProduct(product);
      trackCatalogEvent("product_view", { productId: product.id, category: product.category });
      updateQuery({ product: String(product.id) }, false);
    },
    [updateQuery],
  );

  const closeProduct = useCallback(() => {
    setSelectedProduct(null);
    updateQuery({ product: undefined });
  }, [updateQuery]);
  const openTrackingOrder = useCallback(
    (order: TrackingOrder) => {
      setSelectedTrackingOrder(order);
      updateQuery({ buyerOrder: order.id }, false);
    },
    [updateQuery],
  );
  const setSearchQuery = useCallback((next: string) => {
    setSearchQueryState(next);
  }, []);
  const openCart = useCallback(() => {
    setCartOpen(true);
    trackCatalogEvent("cart_opened");
  }, []);
  const onViewOrderFromReceipt = useCallback(
    (orderNumber: string) => {
      setCartOpen(false);
      setSelectedTrackingOrder({ id: orderNumber });
      updateQuery({ view: "buyer", buyerSection: "orders", buyerOrder: orderNumber }, false);
    },
    [updateQuery],
  );
  const retryFavoriteLoad = () => {
    setFavoriteIdsLoadAttempt((attempt) => attempt + 1);
    return favoriteProductsQuery.refetch();
  };

  const appendCatalogProducts = useCallback((nextProducts: Product[]) => {
    setCatalogProductCache((current) => {
      const productMap = new Map<number, Product>(current.map((item) => [item.id, item]));
      for (const product of nextProducts) {
        const current = productMap.get(product.id);
        productMap.set(
          product.id,
          current?.description
            ? {
                ...product,
                description: current.description,
                localized: current.localized ?? product.localized,
                images: current.images?.length ? current.images : product.images,
              }
            : product,
        );
      }
      return [...productMap.values()];
    });
  }, []);

  useEffect(() => {
    const urlQ = searchParams.get("q") ?? "";
    setSearchQueryState((current) => (current === urlQ ? current : urlQ));
  }, [searchParams]);

  useEffect(() => {
    const generation = ++favoriteGeneration.current;
    favoritesReady.current = false;
    setFavoriteIdsLoadedFor(null);
    setFavoriteIdsLoading(canLoadFavoriteProducts);
    setFavoriteIdsError(false);
    setFavoriteWriteFailure(null);
    favoriteState.current = [];
    setFavoriteIds([]);
    favoriteQueues.current.clear();
    favoriteMutations.current.clear();
    confirmedFavorites.current.clear();
    if (!canLoadFavoriteProducts) {
      setFavoriteIds([]);
      return;
    }
    let disposed = false;
    void getSavedProductIds()
      .then(async (savedIds) => {
        if (disposed) return;
        favoriteState.current = normalizeFavoriteIds(savedIds);
        confirmedFavorites.current = new Set(favoriteState.current);
        setFavoriteIds(favoriteState.current);
        const legacyIds = readFavoriteIds();
        if (!legacyIds.length) return;
        const decisionKey = `${FAVORITES_STORAGE_KEY}.decision.${user?.id}`;
        try {
          if (window.localStorage.getItem(decisionKey)) return;
        } catch {
          /* Storage may be disabled. */
        }
        const shouldImport = window.confirm(t("importSavedProductsConfirm"));
        if (!shouldImport) {
          try {
            window.localStorage.setItem(decisionKey, "declined");
          } catch {
            /* Best effort. */
          }
          return;
        }
        let imported: Awaited<ReturnType<typeof importLegacyFavorites>>;
        try {
          imported = await importLegacyFavorites(legacyIds);
        } catch {
          return;
        }
        try {
          window.localStorage.setItem(decisionKey, "imported");
          window.localStorage.removeItem(FAVORITES_STORAGE_KEY);
        } catch {
          // Local cleanup is best effort after the server import succeeds.
        }
        if (!disposed && generation === favoriteGeneration.current) {
          favoriteState.current = normalizeFavoriteIds(imported.productIds);
          confirmedFavorites.current = new Set(favoriteState.current);
          setFavoriteIds(favoriteState.current);
        }
      })
      .then(() => {
        if (disposed || generation !== favoriteGeneration.current) return;
        favoritesReady.current = true;
        setFavoriteIdsLoadedFor(user?.id ?? null);
        setFavoriteIdsLoading(false);
        setFavoriteIdsError(false);
      })
      .catch(() => {
        if (disposed || generation !== favoriteGeneration.current) return;
        favoritesReady.current = false;
        setFavoriteIdsLoading(false);
        setFavoriteIdsError(true);
      });
    return () => {
      disposed = true;
      favoriteGeneration.current = generation + 1;
    };
  }, [canLoadFavoriteProducts, favoriteIdsLoadAttempt, t, user?.id]);

  useEffect(() => {
    if (favoriteProducts.length === 0) return;
    appendCatalogProducts(favoriteProducts);
  }, [appendCatalogProducts, favoriteProductIdsKey, favoriteProducts]);

  useEffect(() => {
    if (!rawProductId) {
      setSelectedProduct(null);
      return;
    }
    if (productId === null) {
      setSelectedProduct(null);
      updateQuery({ product: undefined });
      return;
    }
    if (productDetailQuery.data) {
      setCatalogProductCache((current) => {
        const existing = current.find((item) => item.id === productDetailQuery.data?.id);
        if (existing === productDetailQuery.data) return current;
        const map = new Map(current.map((item) => [item.id, item]));
        map.set(productDetailQuery.data.id, productDetailQuery.data);
        return [...map.values()];
      });
      setSelectedProduct((current) => {
        if (current?.id !== productDetailQuery.data?.id) return current;
        return current === productDetailQuery.data ? current : productDetailQuery.data;
      });
    }
  }, [productDetailQuery.data, productId, rawProductId, updateQuery]);

  const closeTrackingOrder = useCallback(() => {
    setSelectedTrackingOrder(null);
    updateQuery({ buyerOrder: undefined });
  }, [updateQuery]);
  useEffect(() => {
    if (readFailure?.state === "denied") setSelectedTrackingOrder(null);
  }, [readFailure?.state]);
  const trackingOrderId = searchParams.get("buyerOrder");
  const activeTrackingOrder: TrackingOrder | null =
    trackingOrderId === null || readFailure?.state === "denied"
      ? null
      : selectedTrackingOrder?.id === trackingOrderId
        ? selectedTrackingOrder
        : { id: trackingOrderId };
  const toggleFavorite = useCallback(
    (productId: number) => {
      const buyerId = user?.id;
      if (!favoriteIdsAvailable || buyerId == null || !favoritesReady.current) return;
      setFavoriteWriteFailure((current) => (current?.productId === productId ? null : current));
      const added = !favoriteState.current.includes(productId);
      const generation = favoriteGeneration.current;
      const sequence = ++favoriteWriteSequence.current;
      const mutation = (favoriteMutations.current.get(productId) ?? 0) + 1;
      favoriteMutations.current.set(productId, mutation);
      favoriteState.current = added
        ? [...favoriteState.current, productId]
        : favoriteState.current.filter((id) => id !== productId);
      setFavoriteIds(favoriteState.current);
      trackCatalogEvent("favourite_toggled", {
        productId,
        metadata: { state: added ? "added" : "removed" },
      });
      const queued = (favoriteQueues.current.get(productId) ?? Promise.resolve()).then(async () => {
        if (generation !== favoriteGeneration.current) return;
        try {
          await (added ? saveProduct(productId) : removeSavedProduct(productId));
          if (generation !== favoriteGeneration.current) return;
          if (added) confirmedFavorites.current.add(productId);
          else confirmedFavorites.current.delete(productId);
        } catch {
          if (
            generation !== favoriteGeneration.current ||
            mutation !== favoriteMutations.current.get(productId)
          )
            return;
          favoriteState.current = confirmedFavorites.current.has(productId)
            ? [...new Set([...favoriteState.current, productId])]
            : favoriteState.current.filter((id) => id !== productId);
          setFavoriteIds(favoriteState.current);
          setFavoriteWriteFailure((current) =>
            current && current.sequence > sequence
              ? current
              : { buyerId, productId, sequence, added },
          );
        }
      });
      favoriteQueues.current.set(productId, queued);
    },
    [favoriteIdsAvailable, user?.id],
  );

  if (location.pathname === "/reset-password")
    return (
      <Suspense fallback={null}>
        <ResetPasswordScreen />
      </Suspense>
    );
  if (authLoading)
    return (
      <main className="min-h-dvh grid place-items-center text-ink font-bold" aria-live="polite">
        {t("loadingPortal")}
      </main>
    );
  if (authReadState !== "ready")
    return (
      <AuthReadBoundaryScreen
        state={authReadState}
        onRetry={() => refreshUser()}
        onLogout={logout}
      />
    );
  if (!user)
    return (
      <Suspense
        fallback={
          <main className="min-h-dvh grid place-items-center text-ink font-bold" aria-live="polite">
            {t("loadingPortal")}
          </main>
        }
      >
        {searchParams.get("auth") === "register" ||
        (productId !== null && searchParams.get("auth") !== "login" && !whatsAppChallenge) ? (
          <LoginScreen
            onVerifiedSignup={setSignupNames}
            onModeChange={(auth) => updateQuery({ auth })}
            initialMode="register"
            onMilestone={milestone}
          />
        ) : searchParams.get("auth") === "login" || whatsAppChallenge ? (
          <LoginScreen
            onVerifiedSignup={setSignupNames}
            onModeChange={(auth) => updateQuery({ auth })}
            initialMode="login"
            onMilestone={milestone}
          />
        ) : (
          <PublicLandingPage />
        )}
      </Suspense>
    );
  if (user.status === "phone_verification_required")
    return (
      <Suspense fallback={null}>
        <PhoneEnrollmentScreen />
      </Suspense>
    );
  if (user.status === "profile_required")
    return (
      <Suspense fallback={null}>
        <ProfileSetupScreen
          signupNames={signupNames}
          automatic={
            user.role === "buyer" &&
            user.phone_verified === true &&
            !getAccessTokenClaims()?.support_session_id
          }
          onSwitchToSignIn={logout}
          promotionAttribution={promotionAttribution}
          promotionUser={user}
        />
      </Suspense>
    );
  if (user.status !== "active")
    return (
      <Suspense fallback={null}>
        {showProfileModal &&
          user.role === "buyer" &&
          ["pending", "pending_approval", "email_unverified"].includes(user.status) &&
          !getAccessTokenClaims()?.support_session_id && (
            <ProfileModal user={user} onClose={() => setShowProfileModal(false)} />
          )}
        <AccountStatusScreen
          onProfile={
            user.role === "buyer" && !getAccessTokenClaims()?.support_session_id
              ? () => setShowProfileModal(true)
              : undefined
          }
          onMilestone={milestone}
          productId={productId}
          status={user.status}
          reason={user.status_reason}
          changedAt={user.status_changed_at}
          promotionAttribution={promotionAttribution}
          promotionUser={user}
        />
      </Suspense>
    );
  if (user.role === "admin" || user.role === "catalog_staff")
    return (
      <Suspense fallback={null}>
        <AdminRedirectScreen />
      </Suspense>
    );
  if (user.role === "super_admin" && !superAdminElevated)
    return (
      <PortalSupportAccessGate portalLabel={t("buyerPortal")} onLogout={() => void logout()} />
    );

  return (
    <CartProvider
      onMilestone={milestone}
      key={`${user.role}:${user.id ?? "unknown"}`}
      products={catalogProductCache}
      buyerId={user.role === "buyer" ? user.id : undefined}
      checkoutDefaults={{
        deliveryAddress: [user.street_address, user.city, user.district, user.province]
          .filter((part): part is string => Boolean(part?.trim()))
          .map((part) => part.trim())
          .join(", "),
        billingAddress: [user.street_address, user.city, user.district, user.province]
          .filter((part): part is string => Boolean(part?.trim()))
          .map((part) => part.trim())
          .join(", "),
      }}
    >
      <div className="min-h-dvh bg-surface-subtle text-ink">
        <a
          className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:px-4 focus:py-2 focus:bg-white focus:text-ink focus:shadow-lg focus:rounded-lg focus:border focus:border-slate-300"
          href="#main-content"
        >
          {t("skipToContent")}
        </a>
        <Header
          user={user}
          portalData={portalData}
          setCartOpen={openCart}
          setView={setView}
          onOpenBuyerSection={openBuyerSection}
          onLogout={logout}
          onProfile={() => setShowProfileModal(true)}
          onPromotionPrivacy={
            promotionAttribution.available ? () => setShowPromotionPrivacy(true) : undefined
          }
          promotionPending={promotionAttribution.available && Boolean(promotionAttribution.pending)}
          onFeedback={() => setShowFeedbackDialog(true)}
          onNotificationNavigate={handleNotificationNavigate}
          businessContent={businessContent}
          view={view}
          catalogSearch={
            view === "catalog" ? (
              <CatalogSearch
                value={searchQuery}
                onChange={setSearchQuery}
                onSubmit={() => {
                  const heading = document.getElementById("catalog-results-heading");
                  heading?.focus();
                  heading?.scrollIntoView({ block: "start" });
                }}
              />
            ) : undefined
          }
        />

        <main
          id="main-content"
          data-feedback-capture-root
          className="pb-[calc(84px+env(safe-area-inset-bottom,0px))] md:pb-0"
        >
          <Suspense
            fallback={
              <div
                className="min-h-48 grid place-items-center font-semibold text-slate-500"
                aria-live="polite"
              >
                {t("loadingPortal")}
              </div>
            }
          >
            {view === "catalog" && (
              <CatalogView
                categories={portalData?.categories ?? []}
                categoryHierarchy={portalData?.categoryHierarchy}
                searchQuery={searchQuery}
                setSearchQuery={setSearchQuery}
                searchInMasthead
                filterDrawer={{ open: filtersOpen, setOpen: setFiltersOpen }}
                onCatalogProductsLoaded={appendCatalogProducts}
                onProductClick={openProduct}
                favoriteIds={visibleFavoriteIds}
                favoriteProducts={favoriteProducts}
                favoriteProductsLoading={favoriteProductsLoading}
                favoriteProductsError={favoriteProductsError}
                favoriteIdsAvailable={favoriteIdsAvailable}
                favoriteProductsRefetch={retryFavoriteLoad}
                onToggleFavorite={toggleFavorite}
                onDeliveryPolicy={() => setShowDeliveryPolicy(true)}
                onSupplierAssurance={() => setShowSupplierAssurance(true)}
                businessContent={businessContent}
              />
            )}

            {readFailure && (
              <div
                className="m-4 flex flex-wrap items-center gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
                role="alert"
              >
                <p>
                  {readFailure.state === "stale" && lastSuccessfulFetchAt != null
                    ? t("overviewRefreshFailed", {
                        date: formatDateTime(new Date(lastSuccessfulFetchAt)),
                      })
                    : readFailure.state === "denied"
                      ? t("portalReadDenied")
                      : t("unableLoad")}
                  {readFailure.requestId && (
                    <> {t("readFailureReference", { requestId: readFailure.requestId })}</>
                  )}
                </p>
                <button
                  type="button"
                  className="min-h-11 rounded-md px-3 font-bold underline"
                  onClick={() => void refetch()}
                >
                  {t("retry")}
                </button>
              </div>
            )}

            {view === "buyer" && (
              <BuyerDashboard
                key={`${user.role}:${user.id}`}
                user={user}
                portalData={portalData}
                isFetching={isFetching && lastSuccessfulFetchAt == null}
                overviewUnavailable={Boolean(readFailure && readFailure.state !== "stale")}
                setTrackingOrder={openTrackingOrder}
                onOpenCart={openCart}
                favoriteIds={visibleFavoriteIds}
                favoriteProducts={favoriteProducts}
                favoriteProductsLoading={favoriteProductsLoading}
                favoriteProductsError={favoriteProductsError}
                onOpenProduct={openProduct}
                favoriteProductsRefetch={retryFavoriteLoad}
                businessContent={businessContent}
              />
            )}

            <MobileTabBar
              onCategories={view === "catalog" ? () => setFiltersOpen(true) : undefined}
              user={user}
              view={view}
              setView={setView}
              onOpenBuyerSection={openBuyerSection}
              setCartOpen={openCart}
              onPromotionPrivacy={
                promotionAttribution.available ? () => setShowPromotionPrivacy(true) : undefined
              }
              promotionPending={
                promotionAttribution.available && Boolean(promotionAttribution.pending)
              }
            />

            {cartOpen && (
              <CartDrawer
                onMilestone={milestone}
                products={catalogProductCache}
                user={user}
                onClose={() => setCartOpen(false)}
                showToast={showToast}
                onViewOrder={onViewOrderFromReceipt}
                // ui-feedback-ignore: The order is committed. AuthContext reports profile refresh errors separately.
                onDeliverySaved={() => void refreshUser().catch(() => undefined)}
                freeDeliveryThreshold={
                  sourceIsSuccess &&
                  sourceContent?.free_delivery_enabled &&
                  sourceContent.delivery_enabled
                    ? sourceContent.delivery_free_threshold
                    : undefined
                }
                paymentDisclaimer={resolveLocalizedText(
                  businessContent.localized?.payment_disclaimer ??
                    businessContent.payment_disclaimer,
                  language,
                )}
              />
            )}
            {activeProduct && (
              <ProductDetailDrawer
                product={activeProduct}
                categoryHierarchy={portalData?.categoryHierarchy}
                onClose={closeProduct}
                buyerId={canLoadFavoriteProducts ? user?.id : undefined}
              />
            )}
            {productReadFailed && (
              <Dialog title={t("productReadFailed")} closeLabel={t("close")} onClose={closeProduct}>
                <p role="alert">
                  {t(
                    (productDetailQuery.error as { status?: number })?.status === 404
                      ? "errorProductNotFound"
                      : "productReadFailedDescription",
                  )}
                </p>
                <button
                  type="button"
                  onClick={closeProduct}
                  className="min-h-11 rounded-lg bg-brand-btn px-4 text-white font-bold"
                >
                  {t("allProducts")}
                </button>
                <button
                  type="button"
                  className="min-h-11 rounded-md px-3 font-bold underline"
                  disabled={productDetailQuery.isFetching}
                  onClick={() => void productDetailQuery.refetch()}
                >
                  {t("retry")}
                </button>
              </Dialog>
            )}
            {whatsAppChallenge &&
              user.role === "buyer" &&
              !getAccessTokenClaims()?.support_session_id && (
                <WhatsAppLinkDialog
                  key={user.id}
                  challenge={whatsAppChallenge}
                  onClose={() => setWhatsAppChallenge(null)}
                />
              )}
            {showProfileModal && (
              <ProfileModal
                user={user}
                onClose={() => setShowProfileModal(false)}
                channelSettings={
                  user.role === "buyer" && !getAccessTokenClaims()?.support_session_id ? (
                    <Suspense fallback={null}>
                      <WhatsAppSettings key={user.id} />
                    </Suspense>
                  ) : undefined
                }
              />
            )}
            {showDeliveryPolicy && (
              <DeliveryPolicyModal
                content={businessContent}
                onClose={() => setShowDeliveryPolicy(false)}
              />
            )}
            {showSupplierAssurance && (
              <SupplierAssuranceModal
                content={businessContent}
                onClose={() => setShowSupplierAssurance(false)}
              />
            )}
          </Suspense>
          {showPromotionPrivacy && promotionAttribution.available && (
            <Dialog
              title={t("promotionSettingsTitle")}
              closeLabel={t("close")}
              onClose={() => {
                if (promotionAttribution.busy || promotionAttribution.attempted) {
                  setPromotionCloseBlocked(true);
                  return;
                }
                setPromotionCloseBlocked(false);
                setShowPromotionPrivacy(false);
              }}
            >
              <PromotionConsentControl attribution={promotionAttribution} user={user} />
              {promotionCloseBlocked &&
                (promotionAttribution.busy || promotionAttribution.attempted) && (
                  <p role="alert">{t("promotionResolveBeforeClose")}</p>
                )}
            </Dialog>
          )}
          <Suspense fallback={null}>
            {activeTrackingOrder && (
              <TrackingDrawer
                key={activeTrackingOrder.id}
                order={activeTrackingOrder}
                onClose={closeTrackingOrder}
              />
            )}
          </Suspense>
          {!toast && favoriteIdsAvailable && favoriteWriteFailure?.buyerId === user.id && (
            <div className="fixed bottom-[calc(84px+env(safe-area-inset-bottom,0px))] left-6 right-6 z-[100] flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-white px-4 text-sm text-ink shadow-lg md:bottom-6 md:left-auto md:max-w-sm">
              <p role="status">
                {t(favoriteWriteFailure.added ? "favoriteSaveFailed" : "favoriteRemoveFailed")}
              </p>
              <button
                type="button"
                className="min-h-11 px-2 underline"
                onClick={() => setFavoriteWriteFailure(null)}
              >
                {t("close")}
              </button>
            </div>
          )}
          {toast && <Toast message={toast} aboveMobileNavigation />}
        </main>
        {user && (showFeedbackDialog || feedbackRetentionUserId === user.id) && (
          <Suspense fallback={null}>
            <FeedbackDialog
              key={user.id}
              open={showFeedbackDialog}
              onClose={() => setShowFeedbackDialog(false)}
              submitFeedback={submitBuyerFeedback}
              onSubmissionUnknown={() => setFeedbackRetentionUserId(user.id)}
              onStartNewSubmission={() => setFeedbackRetentionUserId(null)}
              onSubmitted={(response) => {
                setFeedbackRetentionUserId(null);
                showToast(t("feedbackSubmitted", { id: response.id }));
              }}
            />
          </Suspense>
        )}
      </div>
    </CartProvider>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <PromotionFragmentSync />
      <AppContent />
    </BrowserRouter>
  );
}
