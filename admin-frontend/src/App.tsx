import { useState } from "react";
import { AsyncButton, Toast, useLanguage, useToast } from "@alphatrade/shared";
import { useAuth } from "@alphatrade/shared/auth";
import { usePortalData, ProfileModal } from "@alphatrade/shared/api";
import LoginScreen from "@/components/auth/LoginScreen";
import AdminEmailOtpScreen from "@/components/auth/AdminEmailOtpScreen";
import ResetPasswordScreen from "@/components/auth/ResetPasswordScreen";
import AdminHeader from "@/components/layout/AdminHeader";
import AdminDashboard from "@/components/dashboard/AdminDashboard";
import AdminAuthShell from "@/components/auth/AdminAuthShell";

function AccessDeniedScreen({ onLogout }: { onLogout: () => void }) {
  const { t } = useLanguage();
  const [loggingOut, setLoggingOut] = useState(false);
  return (
    <AdminAuthShell eyebrow={t("adminConsole")} title={t("adminAccessOnly")} description={t("adminAccessOnlyDesc")} footer={<AsyncButton className="authFooterAction" type="button" pending={loggingOut} pendingLabel={t("submitting")} onClick={() => { if (loggingOut) return; setLoggingOut(true); void Promise.resolve(onLogout()).finally(() => setLoggingOut(false)); }}>{t("logout")}</AsyncButton>}>
      <div className="adminAccessNotice">{t("adminAccessOnlyHint")}</div>
    </AdminAuthShell>
  );
}

export default function App() {
  const { t } = useLanguage();
  const { user, loading: authLoading, mfaEnabled, logout } = useAuth();
  const { portalData, isFetching, error, refetch } = usePortalData(!!user);
  const { toast, showToast } = useToast();
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [adminNavOpen, setAdminNavOpen] = useState(false);
  const [adminNavCollapsed, setAdminNavCollapsed] = useState(() => window.localStorage.getItem("atc.admin.navCollapsed") === "1");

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
          navOpen={adminNavOpen}
          onMenu={() => setAdminNavOpen(value => !value)}
      />

      <main id="main-content" className="adminPortalMain">
        <AdminDashboard
          portalData={portalData}
          isFetching={isFetching}
          onPortalRefresh={refetch}
          navOpen={adminNavOpen}
          onCloseNav={() => setAdminNavOpen(false)}
          navCollapsed={adminNavCollapsed}
          onToggleNavCollapsed={() => setAdminNavCollapsed(value => { const next = !value; window.localStorage.setItem("atc.admin.navCollapsed", next ? "1" : "0"); return next; })}
        />
      </main>

      {showProfileModal && <ProfileModal user={user} onClose={() => setShowProfileModal(false)} />}
      {toast && <Toast message={toast} />}
      {error && <div className="apiError" role="alert">{t(error)}</div>}
    </>
  );
}
