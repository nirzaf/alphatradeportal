import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { BrowserRouter, useLocation, useSearchParams } from "react-router-dom";
import { useAuth } from "@alphatrade/shared/auth";
import { CartProvider } from "@/contexts/CartContext";
import { useBusinessContent, usePortalData } from "@alphatrade/shared/api";
import {
  Toast,
  PortalSupportAccessGate,
  resolveLocalizedText,
  useCatalogProduct,
  useLanguage,
  useToast,
  type Product,
} from "@alphatrade/shared";
import { getAccessTokenClaims } from "@alphatrade/shared/auth";
import { submitBuyerFeedback } from "@alphatrade/shared/api";
import LoginScreen from "@/components/auth/LoginScreen";
import Header from "@/components/layout/Header";
import CatalogView from "@/components/catalog/CatalogView";
import MobileTabBar from "@/components/layout/MobileTabBar";
import type { TrackingOrder } from "@/components/common/TrackingDrawer";
import { trackCatalogEvent } from "@/analytics/catalogAnalytics";

const ProfileSetupScreen = lazy(() => import("@/components/auth/ProfileSetupScreen"));
const AccountStatusScreen = lazy(() => import("@/components/auth/AccountStatusScreen"));
const AdminRedirectScreen = lazy(() => import("@/components/auth/AdminRedirectScreen"));
const ResetPasswordScreen = lazy(() => import("@/components/auth/ResetPasswordScreen"));
const PhoneEnrollmentScreen = lazy(() => import("@/components/auth/PhoneEnrollmentScreen"));
const BuyerDashboard = lazy(() => import("@/components/dashboard/buyer/BuyerDashboard"));
const CartDrawer = lazy(() => import("@/components/catalog/CartDrawer"));
const ProductDetailDrawer = lazy(() => import("@/components/catalog/ProductDetailDrawer"));
const DeliveryPolicyModal = lazy(() => import("@/components/common/DeliveryPolicyModal"));
const SupplierAssuranceModal = lazy(() => import("@/components/common/SupplierAssuranceModal"));
const TrackingDrawer = lazy(() => import("@/components/common/TrackingDrawer"));
const FeedbackDialog = lazy(() => import("@alphatrade/shared/components/common/FeedbackDialog"));
const ProfileModal = lazy(() => import("@alphatrade/shared/components/common/ProfileModal"));

function AppContent() {
  const { t, language } = useLanguage();
  const { user, loading: authLoading, logout } = useAuth();
  const claims = getAccessTokenClaims();
  const superAdminElevated =
    claims.super_admin_elevated === true &&
    Number(claims.super_admin_elevated_until || 0) > Date.now() / 1000;
  const canLoadBuyerPortal =
    !!user && user.role !== "admin" && (user.role !== "super_admin" || superAdminElevated);
  const { portalData, isFetching, error } = usePortalData(canLoadBuyerPortal);
  const { content: businessContent } = useBusinessContent(!!user);
  const [catalogProductCache, setCatalogProductCache] = useState<Product[]>([]);
  const { toast, showToast } = useToast();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [view, setViewState] = useState<"catalog" | "buyer">(() =>
    searchParams.get("view") === "buyer" ? "buyer" : "catalog",
  );
  const [cartOpen, setCartOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showFeedbackDialog, setShowFeedbackDialog] = useState(false);
  const [showDeliveryPolicy, setShowDeliveryPolicy] = useState(false);
  const [showSupplierAssurance, setShowSupplierAssurance] = useState(false);
  const [trackingOrder, setTrackingOrder] = useState<TrackingOrder | null>(null);
  const [searchQuery, setSearchQueryState] = useState(() => searchParams.get("q") ?? "");
  const rawProductId = searchParams.get("product");
  const parsedProductId = Number(rawProductId);
  const productId =
    rawProductId && Number.isInteger(parsedProductId) && parsedProductId > 0
      ? parsedProductId
      : null;
  const productDetailQuery = useCatalogProduct(productId);
  const activeProduct =
    productId === null
      ? null
      : (productDetailQuery.data ?? (selectedProduct?.id === productId ? selectedProduct : null));

  const updateQuery = useCallback(
    (updates: Record<string, string | undefined>, replace = true) => {
      const params = new URLSearchParams(searchParams);
      Object.entries(updates).forEach(([key, value]) => {
        if (!value) params.delete(key);
        else params.set(key, value);
      });
      const query = params.toString();
      setSearchParams(query, { replace });
    },
    [searchParams, setSearchParams],
  );

  const setView = useCallback(
    (next: "catalog" | "buyer") => {
      setViewState(next);
      updateQuery({ view: next === "buyer" ? next : undefined });
    },
    [updateQuery],
  );
  const openBuyerSection = useCallback(
    (section: "overview" | "orders" | "saved") => {
      setViewState("buyer");
      updateQuery({
        view: "buyer",
        buyerSection: section === "overview" ? undefined : section,
      });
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
    const params = new URLSearchParams(window.location.search);
    params.delete("product");
    const query = params.toString();
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
    );
  }, []);
  const setSearchQuery = useCallback((next: string) => {
    setSearchQueryState(next);
  }, []);
  const openCart = useCallback(() => {
    setCartOpen(true);
    trackCatalogEvent("cart_opened");
  }, []);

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
    const urlView = searchParams.get("view") === "buyer" ? "buyer" : "catalog";
    setViewState((current) => (current === urlView ? current : urlView));
    const urlQ = searchParams.get("q") ?? "";
    setSearchQueryState((current) => (current === urlQ ? current : urlQ));
    const orderNumber = searchParams.get("buyerOrder");
    if (orderNumber) {
      setTrackingOrder((current) => (current?.id === orderNumber ? current : { id: orderNumber }));
    }
  }, [searchParams]);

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
    } else if (productDetailQuery.error && !productDetailQuery.isFetching) {
      setSelectedProduct(null);
      updateQuery({ product: undefined });
    }
  }, [
    productDetailQuery.data,
    productDetailQuery.error,
    productDetailQuery.isFetching,
    productId,
    rawProductId,
    updateQuery,
  ]);

  const closeTrackingOrder = useCallback(() => {
    setTrackingOrder(null);
    updateQuery({ buyerOrder: undefined });
  }, [updateQuery]);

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
  if (!user) return <LoginScreen />;
  if (user.status === "phone_verification_required")
    return (
      <Suspense fallback={null}>
        <PhoneEnrollmentScreen />
      </Suspense>
    );
  if (user.status === "profile_required")
    return (
      <Suspense fallback={null}>
        <ProfileSetupScreen onSwitchToSignIn={logout} />
      </Suspense>
    );
  if (user.status !== "active")
    return (
      <Suspense fallback={null}>
        <AccountStatusScreen
          status={user.status}
          reason={user.status_reason}
          changedAt={user.status_changed_at}
        />
      </Suspense>
    );
  if (user.role === "admin")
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
    <CartProvider products={catalogProductCache}>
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
          onFeedback={() => setShowFeedbackDialog(true)}
          businessContent={businessContent}
          view={view}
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
                searchQuery={searchQuery}
                setSearchQuery={setSearchQuery}
                onCatalogProductsLoaded={appendCatalogProducts}
                onProductClick={openProduct}
                onDeliveryPolicy={() => setShowDeliveryPolicy(true)}
                onSupplierAssurance={() => setShowSupplierAssurance(true)}
                businessContent={businessContent}
              />
            )}

            {view === "buyer" && (
              <BuyerDashboard
                user={user}
                portalData={portalData}
                isFetching={isFetching}
                setView={setView}
                setTrackingOrder={setTrackingOrder}
                businessContent={businessContent}
              />
            )}

            <MobileTabBar
              user={user}
              view={view}
              setView={setView}
              onOpenBuyerSection={openBuyerSection}
              setCartOpen={openCart}
            />

            {cartOpen && (
              <CartDrawer
                products={catalogProductCache}
                onClose={() => setCartOpen(false)}
                showToast={showToast}
                paymentDisclaimer={resolveLocalizedText(
                  businessContent.localized?.payment_disclaimer ??
                    businessContent.payment_disclaimer,
                  language,
                )}
              />
            )}
            {activeProduct && (
              <ProductDetailDrawer product={activeProduct} onClose={closeProduct} />
            )}
            {showProfileModal && (
              <ProfileModal user={user} onClose={() => setShowProfileModal(false)} />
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
          <Suspense fallback={null}>
            {trackingOrder && <TrackingDrawer order={trackingOrder} onClose={closeTrackingOrder} />}
          </Suspense>
          {toast && <Toast message={toast} />}
          {error && (
            <div
              className="m-4 p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold"
              role="alert"
            >
              {t(error)}
            </div>
          )}
        </main>
        {showFeedbackDialog && (
          <Suspense fallback={null}>
            <FeedbackDialog
              open
              onClose={() => setShowFeedbackDialog(false)}
              submitFeedback={submitBuyerFeedback}
              onSubmitted={(response) => showToast(t("feedbackSubmitted", { id: response.id }))}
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
      <AppContent />
    </BrowserRouter>
  );
}
