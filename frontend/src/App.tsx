import { useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { CartProvider } from "@/contexts/CartContext";
import { usePortalData } from "@/hooks/usePortalData";
import { useToast } from "@/hooks/useToast";
import { submitOrder } from "@/api/orders";
import type { Product, PortalData } from "@/types";
import LoginScreen from "@/components/auth/LoginScreen";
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
  const { user, logout } = useAuth();
  const { products, portalData, isFetching, refetch } = usePortalData(!!user);
  const { toast, showToast } = useToast();
  const [view, setView] = useState<"catalog" | "buyer" | "admin">("catalog");
  const [cartOpen, setCartOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showDeliveryPolicy, setShowDeliveryPolicy] = useState(false);
  const [showSupplierAssurance, setShowSupplierAssurance] = useState(false);
  const [trackingOrder, setTrackingOrder] = useState<any | null>(null);

  if (!user) return <LoginScreen />;

  return (
    <CartProvider products={products}>
      <main>
        <Header
          user={user}
          products={products}
          portalData={portalData}
          cartOpen={cartOpen}
          setCartOpen={setCartOpen}
          view={view}
          setView={setView}
          onLogout={logout}
          onProfile={() => setShowProfileModal(true)}
          refetch={refetch}
        />

        {view === "catalog" && (
          <CatalogView
            products={products}
            onProductClick={setSelectedProduct}
            onDeliveryPolicy={() => setShowDeliveryPolicy(true)}
            onSupplierAssurance={() => setShowSupplierAssurance(true)}
          />
        )}

        {view === "buyer" && (
          <BuyerDashboard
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
        {trackingOrder && <TrackingDrawer order={trackingOrder} onClose={() => setTrackingOrder(null)} showToast={showToast} />}
        {toast && <Toast message={toast} />}
      </main>
    </CartProvider>
  );
}
