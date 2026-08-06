import { useState } from "react";
import { Toast, useLanguage, useToast } from "@alphatrade/shared";
import { useAuth } from "@alphatrade/shared/auth";
import { usePortalData, ProfileModal } from "@alphatrade/shared/api";
import LoginScreen from "@/components/auth/LoginScreen";
import MfaSetupScreen from "@/components/auth/MfaSetupScreen";
import AdminHeader from "@/components/layout/AdminHeader";
import AdminDashboard from "@/components/dashboard/AdminDashboard";

function AccessDeniedScreen({ onLogout }: { onLogout: () => void }) {
  const { t } = useLanguage();
  return (
    <main className="loginPage"><section className="loginPanel"><div className="loginBox">
      <span className="dashEyebrow">{t("adminConsole")}</span>
      <h2>Admin access only</h2>
      <p>This console is restricted to Alpha Trade Center administrators. Sign in with an administrator account to continue.</p>
      <div className="authLinks"><button type="button" onClick={onLogout}>{t("logout")}</button></div>
    </div></section></main>
  );
}

export default function App() {
  const { t } = useLanguage();
  const { user, loading: authLoading, mfaEnabled, logout } = useAuth();
  const { products, portalData, isFetching, error, refetch } = usePortalData(!!user);
  const { toast, showToast } = useToast();
  const [showProfileModal, setShowProfileModal] = useState(false);

  if (authLoading) return <main className="appLoading" aria-live="polite">{t("loadingPortal")}</main>;
  if (!user) return <LoginScreen />;
  if (user.role !== "admin") return <AccessDeniedScreen onLogout={() => void logout()} />;
  if (!mfaEnabled) return <MfaSetupScreen />;

  return (
    <main id="main-content">
      <AdminHeader
        user={user}
        portalData={portalData}
        onLogout={() => void logout()}
        onProfile={() => setShowProfileModal(true)}
      />

      <AdminDashboard
        portalData={portalData}
        isFetching={isFetching}
        onPortalRefresh={refetch}
        products={products}
      />

      {showProfileModal && <ProfileModal user={user} onClose={() => setShowProfileModal(false)} />}
      {toast && <Toast message={toast} />}
      {error && <div className="apiError" role="alert">{t(error)}</div>}
    </main>
  );
}
