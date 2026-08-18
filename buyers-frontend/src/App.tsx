import { useCallback, useEffect, useState } from "react";
import { authClient, useAuth } from "@alphatrade/shared/auth";
import { CartProvider } from "@/contexts/CartContext";
import { useBusinessContent, usePortalData } from "@alphatrade/shared/api";
import { Toast, useLanguage, useToast, type Product } from "@alphatrade/shared";
import { ProfileModal } from "@alphatrade/shared/api";
import { updatePortalEmail } from "@alphatrade/shared/api";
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

export default function App() {
  const { t } = useLanguage();
  const { user, loading: authLoading, logout, refreshUser } = useAuth();
  const { products, portalData, isFetching, error, refetch } =
    usePortalData(!!user);
  const { content: businessContent } = useBusinessContent(!!user);
  const [catalogProductCache, setCatalogProductCache] =
    useState<Product[]>(products);
  const { toast, showToast } = useToast();
  const [view, setViewState] = useState<"catalog" | "buyer">(() =>
    new URLSearchParams(window.location.search).get("view") === "buyer"
      ? "buyer"
      : "catalog",
  );
  const [cartOpen, setCartOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showDeliveryPolicy, setShowDeliveryPolicy] = useState(false);
  const [showSupplierAssurance, setShowSupplierAssurance] = useState(false);
  const [trackingOrder, setTrackingOrder] = useState<any | null>(null);
  const [searchQuery, setSearchQueryState] = useState(
    () => new URLSearchParams(window.location.search).get("q") ?? "",
  );

  const updateQuery = useCallback(
    (updates: Record<string, string | undefined>) => {
      const params = new URLSearchParams(window.location.search);
      Object.entries(updates).forEach(([key, value]) => {
        if (!value) params.delete(key);
        else params.set(key, value);
      });
      const query = params.toString();
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${query ? `?${query}` : ""}`,
      );
    },
    [],
  );

  const setView = useCallback(
    (next: "catalog" | "buyer") => {
      setViewState(next);
      updateQuery({ view: next === "buyer" ? next : undefined });
    },
    [updateQuery],
  );
  const setSearchQuery = useCallback(
    (next: string) => {
      setSearchQueryState(next);
      updateQuery({ q: next });
    },
    [updateQuery],
  );

  useEffect(() => {
    if (
      !user ||
      new URLSearchParams(window.location.search).get("email_verified") !== "1"
    )
      return;
    let cancelled = false;
    void (async () => {
      try {
        await refreshUser();
        const session = await authClient.getSession();
        const email = session.data?.user?.email;
        if (typeof email !== "string" || email.endsWith("@phone.invalid"))
          return;
        await updatePortalEmail(email);
        await refreshUser();
        if (!cancelled) updateQuery({ email_verified: undefined });
      } catch {
        // The verification is complete at the auth layer; a later refresh can
        // retry syncing the portal profile without blocking the buyer portal.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshUser, updateQuery, user]);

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
    const handlePopState = () => {
      const params = new URLSearchParams(window.location.search);
      setViewState(params.get("view") === "buyer" ? "buyer" : "catalog");
      setSearchQueryState(params.get("q") ?? "");
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  if (window.location.pathname === "/reset-password")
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
    return <AccountStatusScreen status={user.status} />;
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
          setCartOpen={setCartOpen}
          view={view}
          setView={setView}
          onLogout={logout}
          onProfile={() => setShowProfileModal(true)}
          businessContent={businessContent}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
        />

        <main id="main-content" className="pb-[calc(84px+env(safe-area-inset-bottom,0px))] md:pb-0">
          {view === "catalog" && (
            <CatalogView
              categories={portalData?.categories ?? []}
              searchQuery={searchQuery}
              setSearchQuery={setSearchQuery}
              onCatalogProductsLoaded={appendCatalogProducts}
              onProductClick={setSelectedProduct}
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
            setCartOpen={setCartOpen}
          />

          {cartOpen && (
            <CartDrawer
              products={catalogProductCache}
              onClose={() => setCartOpen(false)}
              showToast={showToast}
              paymentDisclaimer={businessContent.payment_disclaimer}
            />
          )}
          {selectedProduct && (
            <ProductDetailDrawer
              product={selectedProduct}
              onClose={() => setSelectedProduct(null)}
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
              onClose={() => setTrackingOrder(null)}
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
      </div>
    </CartProvider>
  );
}
