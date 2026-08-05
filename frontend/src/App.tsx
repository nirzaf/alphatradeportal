import { useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { CartProvider } from "@/contexts/CartContext";
import { usePortalData } from "@/hooks/usePortalData";
import { useToast } from "@/hooks/useToast";
import { useLanguage } from "@/i18n";
import type { Product } from "@/types";
import LoginScreen from "@/components/auth/LoginScreen";
import ProfileSetupScreen from "@/components/auth/ProfileSetupScreen";
import AccountStatusScreen from "@/components/auth/AccountStatusScreen";
import MfaSetupScreen from "@/components/auth/MfaSetupScreen";
import ResetPasswordScreen from "@/components/auth/ResetPasswordScreen";
import Header from "@/components/layout/Header";
import CatalogView from "@/components/catalog/CatalogView";
import BuyerDashboard from "@/components/dashboard/buyer/BuyerDashboard";
import AdminDashboard from "@/components/dashboard/admin/AdminDashboard";
import CartDrawer from "@/components/catalog/CartDrawer";
import ProductDetailDrawer from "@/components/catalog/ProductDetailDrawer";
import Toast from "@/components/common/Toast";
import ProfileModal from "@/components/common/ProfileModal";
import DeliveryPolicyModal from "@/components/common/DeliveryPolicyModal";
import SupplierAssuranceModal from "@/components/common/SupplierAssuranceModal";
import TrackingDrawer from "@/components/common/TrackingDrawer";
import MobileTabBar from "@/components/layout/MobileTabBar";

export default function App() {
  const { t } = useLanguage();
  const { user, loading: authLoading, mfaEnabled, logout } = useAuth();
  const { products, portalData, isFetching, error, refetch } = usePortalData(!!user);
  const { toast, showToast } = useToast();
  const [view, setView] = useState<"catalog" | "buyer" | "admin">("catalog");
  const [cartOpen, setCartOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showDeliveryPolicy, setShowDeliveryPolicy] = useState(false);
  const [showSupplierAssurance, setShowSupplierAssurance] = useState(false);
  const [trackingOrder, setTrackingOrder] = useState<any | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  if (window.location.pathname === "/reset-password") return <ResetPasswordScreen />;
  if (authLoading) return <main className="appLoading" aria-live="polite">{t("loadingPortal")}</main>;
  if (!user) return <LoginScreen />;
  if (user.status === "profile_required") return <ProfileSetupScreen />;
  if (user.status !== "active") return <AccountStatusScreen status={user.status} />;
  if (user.role === "admin" && !mfaEnabled) return <MfaSetupScreen />;

  return (
    <CartProvider products={products}>
      <a className="skipLink" href="#main-content">{t("skipToContent")}</a>
      <main id="main-content">
        <Header
          user={user}
          portalData={portalData}
          setCartOpen={setCartOpen}
          view={view}
          setView={setView}
          onLogout={logout}
          onProfile={() => setShowProfileModal(true)}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
        />

        {view === "catalog" && (
          <CatalogView
            products={products}
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            onProductClick={setSelectedProduct}
            onDeliveryPolicy={() => setShowDeliveryPolicy(true)}
            onSupplierAssurance={() => setShowSupplierAssurance(true)}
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
          />
        )}

        {view === "admin" && (
          <AdminDashboard
            portalData={portalData}
            isFetching={isFetching}
            onPortalRefresh={refetch}
            products={products}
          />
        )}

        <MobileTabBar
          user={user}
          view={view}
          setView={setView}
          setCartOpen={setCartOpen}
        />

        {cartOpen && <CartDrawer products={products} onClose={() => setCartOpen(false)} showToast={showToast} />}
        {selectedProduct && <ProductDetailDrawer product={selectedProduct} onClose={() => setSelectedProduct(null)} />}
        {showProfileModal && <ProfileModal user={user} onClose={() => setShowProfileModal(false)} />}
        {showDeliveryPolicy && <DeliveryPolicyModal onClose={() => setShowDeliveryPolicy(false)} />}
        {showSupplierAssurance && <SupplierAssuranceModal onClose={() => setShowSupplierAssurance(false)} />}
        {trackingOrder && <TrackingDrawer order={trackingOrder} onClose={() => setTrackingOrder(null)} />}
        {toast && <Toast message={toast} />}
        {error && <div className="apiError" role="alert">{t(error)}</div>}
      </main>
    </CartProvider>
  );
}
