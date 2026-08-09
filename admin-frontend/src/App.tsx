import { useState } from "react";
import { AsyncButton, BrandLogo, Toast, useLanguage, useToast } from "@alphatrade/shared";
import { useAuth } from "@alphatrade/shared/auth";
import { usePortalData, ProfileModal } from "@alphatrade/shared/api";
import LoginScreen from "@/components/auth/LoginScreen";
import AdminEmailOtpScreen from "@/components/auth/AdminEmailOtpScreen";
import ResetPasswordScreen from "@/components/auth/ResetPasswordScreen";
import AdminHeader from "@/components/layout/AdminHeader";
import AdminDashboard from "@/components/dashboard/AdminDashboard";

function AccessDeniedScreen({ onLogout }: { onLogout: () => void }) {
  const { t } = useLanguage();
  const [loggingOut, setLoggingOut] = useState(false);
  return (
    <main className="loginPage"><section className="loginPanel"><div className="loginBox">
      <a className="brand loginBrandCol" href="/" aria-label="ALPHA TRADE CENTRE"><BrandLogo variant="white" /></a>
      <span className="dashEyebrow">{t("adminConsole")}</span>
      <h2>Admin access only</h2>
      <p>This console is restricted to ALPHA TRADE CENTRE administrators. Sign in with an administrator account to continue.</p>
      <div className="authLinks"><AsyncButton type="button" pending={loggingOut} pendingLabel={t("submitting")} onClick={() => { if (loggingOut) return; setLoggingOut(true); void Promise.resolve(onLogout()).finally(() => setLoggingOut(false)); }}>{t("logout")}</AsyncButton></div>
    </div></section></main>
  );
}

export default function App() {
  const { t } = useLanguage();
  const { user, loading: authLoading, mfaEnabled, logout } = useAuth();
  const { products, portalData, isFetching, error, refetch } = usePortalData(!!user);
  const { toast, showToast } = useToast();
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [adminNavOpen, setAdminNavOpen] = useState(false);

  if (window.location.pathname === "/reset-password") return <ResetPasswordScreen />;
  if (authLoading) return <main className="appLoading" aria-live="polite">{t("loadingPortal")}</main>;
  if (!user) return <LoginScreen />;
  if (user.role !== "admin" && user.role !== "super_admin") return <AccessDeniedScreen onLogout={() => void logout()} />;
  if (!user.email) return <AccessDeniedScreen onLogout={() => void logout()} />;
  if (user.role === "admin" && !mfaEnabled) return <AdminEmailOtpScreen email={user.email} />;
  return (
    <>
      <a className="skipLink" href="#main-content">{t("skipToContent")}</a>
      <AdminHeader
        user={user}
        portalData={portalData}
        onLogout={() => void logout()}
        onProfile={() => setShowProfileModal(true)}
        onMenu={() => setAdminNavOpen(true)}
      />

      <main id="main-content">
        <AdminDashboard
          portalData={portalData}
          isFetching={isFetching}
          onPortalRefresh={refetch}
          products={products}
          navOpen={adminNavOpen}
          onCloseNav={() => setAdminNavOpen(false)}
        />
      </main>

      {showProfileModal && <ProfileModal user={user} onClose={() => setShowProfileModal(false)} />}
      {toast && <Toast message={toast} />}
      {error && <div className="apiError" role="alert">{t(error)}</div>}
    </>
  );
}
