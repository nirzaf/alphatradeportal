import { useCallback, useEffect, useState } from "react";
import { BrowserRouter, useLocation, useSearchParams } from "react-router-dom";
import { authClient, useAuth } from "@alphatrade/shared/auth";
import { CartProvider } from "@/contexts/CartContext";
import { getCatalogProduct, useBusinessContent, usePortalData } from "@alphatrade/shared/api";
import { FeedbackDialog, Toast, resolveLocalizedText, useLanguage, useToast, type Product } from "@alphatrade/shared";
import { ProfileModal, submitBuyerFeedback } from "@alphatrade/shared/api";
import LoginScreen from "@/components/auth/LoginScreen";
import ProfileSetupScreen from "@/components/auth/ProfileSetupScreen";
import AccountStatusScreen from "@/components/auth/AccountStatusScreen";
import AdminRedirectScreen from "@/components/auth/AdminRedirectScreen";
import ResetPasswordScreen from "@/components/auth/ResetPasswordScreen";
import PhoneEnrollmentScreen from "@/components/auth/PhoneEnrollmentScreen";
import Header from "@/components/layout/Header";
import CatalogView from "@/components/catalog/CatalogView";
import BuyerDashboard from "@/components/dashboard/buyer/BuyerDashboard";
import CartDrawer from "@/components/catalog/CartDrawer";
import ProductDetailDrawer from "@/components/catalog/ProductDetailDrawer";
import DeliveryPolicyModal from "@/components/common/DeliveryPolicyModal";
import SupplierAssuranceModal from "@/components/common/SupplierAssuranceModal";
import TrackingDrawer from "@/components/common/TrackingDrawer";
import MobileTabBar from "@/components/layout/MobileTabBar";
import { trackCatalogEvent } from "@/analytics/catalogAnalytics";

function AppContent() {
  const { t, language } = useLanguage();
  const { user, loading: authLoading, logout, refreshUser } = useAuth();
  const { products, portalData, isFetching, error, refetch } =
    usePortalData(!!user);
  const { content: businessContent } = useBusinessContent(!!user);
  const [catalogProductCache, setCatalogProductCache] =
    useState<Product[]>(products);
  const { toast, showToast } = useToast();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [view, setViewState] = useState<"catalog" | "buyer">(() =>
    searchParams.get("view") === "buyer"
      ? "buyer"
      : "catalog",
  );
  const [cartOpen, setCartOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showFeedbackDialog, setShowFeedbackDialog] = useState(false);
  const [showDeliveryPolicy, setShowDeliveryPolicy] = useState(false);
  const [showSupplierAssurance, setShowSupplierAssurance] = useState(false);
  const [trackingOrder, setTrackingOrder] = useState<any | null>(null);
  const [searchQuery, setSearchQueryState] = useState(
    () => searchParams.get("q") ?? "",
  );

  const updateQuery = useCallback(
    (updates: Record<string, string | undefined>) => {
      const params = new URLSearchParams(searchParams);
      Object.entries(updates).forEach(([key, value]) => {
        if (!value) params.delete(key);
        else params.set(key, value);
      });
      const query = params.toString();
      setSearchParams(query, { replace: true });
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
      const params = new URLSearchParams(window.location.search);
      params.set("product", String(product.id));
      const query = params.toString();
      window.history.pushState(
        window.history.state,
        "",
        `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
      );
    },
    [],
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

  useEffect(() => {
    setCatalogProductCache((current) => {
      const productMap = new Map<number, Product>(
        current.map((item) => [item.id, item]),
      );
      for (const product of products) {
        if (!productMap.has(product.id)) {
          productMap.set(product.id, product);
        }
      }
      return [...productMap.values()];
    });
  }, [products]);

  const appendCatalogProducts = useCallback((nextProducts: Product[]) => {
    setCatalogProductCache((current) => {
      const productMap = new Map<number, Product>(
        current.map((item) => [item.id, item]),
      );
      for (const product of nextProducts) {
        productMap.set(product.id, product);
      }
      return [...productMap.values()];
    });
  }, []);

  useEffect(() => {
    const urlView = searchParams.get("view") === "buyer" ? "buyer" : "catalog";
    if (urlView !== view) setViewState(urlView);
    const urlQ = searchParams.get("q") ?? "";
    setSearchQueryState((current) => (current === urlQ ? current : urlQ));
    const orderNumber = searchParams.get("buyerOrder");
    if (orderNumber) {
      setTrackingOrder((current: any | null) =>
        current?.id === orderNumber ? current : { id: orderNumber },
      );
    }
  }, [searchParams]);

  useEffect(() => {
    const rawProductId = searchParams.get("product");
    if (!rawProductId) {
      setSelectedProduct(null);
      return;
    }
    const productId = Number(rawProductId);
    if (!Number.isInteger(productId) || productId <= 0) {
      setSelectedProduct(null);
      updateQuery({ product: undefined });
      return;
    }
    const cached = catalogProductCache.find((product) => product.id === productId);
    if (cached) {
      setSelectedProduct(cached);
      return;
    }
    let active = true;
    getCatalogProduct(productId)
      .then((product) => {
        if (!active) return;
        setCatalogProductCache((current) =>
          current.some((item) => item.id === product.id) ? current : [...current, product],
        );
        setSelectedProduct(product);
      })
      .catch(() => {
        if (!active) return;
        setSelectedProduct(null);
        updateQuery({ product: undefined });
      });
    return () => {
      active = false;
    };
  }, [catalogProductCache, searchParams, updateQuery]);

  const closeTrackingOrder = useCallback(() => {
    setTrackingOrder(null);
    updateQuery({ buyerOrder: undefined });
  }, [updateQuery]);

  if (location.pathname === "/reset-password")
    return <ResetPasswordScreen />;
  if (authLoading)
    return (
      <main
        className="min-h-dvh grid place-items-center text-ink font-bold"
        aria-live="polite"
      >
        {t("loadingPortal")}
      </main>
    );
  if (!user) return <LoginScreen />;
  if (user.status === "phone_verification_required")
    return <PhoneEnrollmentScreen />;
  if (user.status === "profile_required")
    return <ProfileSetupScreen onSwitchToSignIn={logout} />;
  if (user.status !== "active")
    return (
      <AccountStatusScreen
        status={user.status}
        reason={user.status_reason}
        changedAt={user.status_changed_at}
      />
    );
  if (user.role === "admin" || user.role === "super_admin")
    return <AdminRedirectScreen />;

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

        <main id="main-content" data-feedback-capture-root className="pb-[calc(84px+env(safe-area-inset-bottom,0px))] md:pb-0">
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
              products={products}
              setView={setView}
              setTrackingOrder={setTrackingOrder}
              showToast={showToast}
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
              paymentDisclaimer={resolveLocalizedText(businessContent.localized?.payment_disclaimer ?? businessContent.payment_disclaimer, language)}
            />
          )}
          {selectedProduct && (
            <ProductDetailDrawer
              product={selectedProduct}
              onClose={closeProduct}
            />
          )}
          {showProfileModal && (
            <ProfileModal
              user={user}
              onClose={() => setShowProfileModal(false)}
            />
          )}
          {showDeliveryPolicy && (
            <DeliveryPolicyModal content={businessContent} onClose={() => setShowDeliveryPolicy(false)} />
          )}
          {showSupplierAssurance && (
            <SupplierAssuranceModal
              content={businessContent}
              onClose={() => setShowSupplierAssurance(false)}
            />
          )}
          {trackingOrder && (
            <TrackingDrawer
              order={trackingOrder}
              onClose={closeTrackingOrder}
            />
          )}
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
        <FeedbackDialog
          open={showFeedbackDialog}
          onClose={() => setShowFeedbackDialog(false)}
          submitFeedback={submitBuyerFeedback}
          onSubmitted={(response) => showToast(t("feedbackSubmitted", { id: response.id }))}
        />
      </div>
    </CartProvider>
  );
}

export default function App() {
  return <BrowserRouter><AppContent /></BrowserRouter>;
}
