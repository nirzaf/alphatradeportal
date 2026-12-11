import { useEffectiveAccess } from "@alphatrade/shared";
import StaffPasswordScreen from "./components/auth/StaffPasswordScreen";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  createBrowserRouter,
  RouterProvider,
  useBlocker,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  AsyncButton,
  AuthReadBoundaryScreen,
  Dialog,
  PortalSupportAccessGate,
  Toast,
  useLanguage,
  useToast,
  useUpdateBlocker,
} from "@alphatrade/shared";
import { getAccessTokenClaims, useAuth } from "@alphatrade/shared/auth";
import {
  usePortalData,
  ProfileModal,
  submitAdminFeedback,
  type NotificationDestination,
} from "@alphatrade/shared/api";
import LoginScreen from "@/components/auth/LoginScreen";
import AdminEmailOtpScreen from "@/components/auth/AdminEmailOtpScreen";
import ResetPasswordScreen from "@/components/auth/ResetPasswordScreen";
import AdminHeader from "@/components/layout/AdminHeader";
import AdminAuthShell from "@/components/auth/AdminAuthShell";
import { readAdminQuery, updateAdminQuery } from "@/components/dashboard/adminDashboardQuery";

const FeedbackDialog = lazy(() => import("@alphatrade/shared/components/common/FeedbackDialog"));
const AdminDashboard = lazy(() => import("@/components/dashboard/AdminDashboard"));

function readAdminNavCollapsed() {
  try {
    return window.localStorage?.getItem("atc.admin.navCollapsed") === "1";
  } catch {
    return false;
  }
}

function persistAdminNavCollapsed(collapsed: boolean) {
  try {
    window.localStorage?.setItem("atc.admin.navCollapsed", collapsed ? "1" : "0");
  } catch {
    return;
  }
}

function AccessDeniedScreen({ onLogout }: { onLogout: () => void }) {
  const { t } = useLanguage();
  const [loggingOut, setLoggingOut] = useState(false);
  return (
    <AdminAuthShell
      eyebrow={t("adminConsole")}
      title={t("adminAccessOnly")}
      description={t("adminAccessOnlyDesc")}
      footer={
        <AsyncButton
          className="w-full min-h-[44px] px-5 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors"
          type="button"
          pending={loggingOut}
          pendingLabel={t("submitting")}
          onClick={() => {
            if (loggingOut) return;
            setLoggingOut(true);
            void Promise.resolve(onLogout()).finally(() => setLoggingOut(false));
          }}
        >
          {t("logout")}
        </AsyncButton>
      }
    >
      <div className="p-4 rounded-xl border border-amber-200 bg-amber-50 text-amber-800 text-xs font-medium">
        {t("adminAccessOnlyHint")}
      </div>
    </AdminAuthShell>
  );
}

function AppContent() {
  const { t } = useLanguage();
  const { user, loading: authLoading, authReadState, refreshUser, mfaEnabled, logout } = useAuth();
  const access = useEffectiveAccess();
  const claims = getAccessTokenClaims();
  const superAdminElevated =
    claims.super_admin_elevated === true &&
    Number(claims.super_admin_elevated_until || 0) > Date.now() / 1000;
  const canLoadAdminPortal = Boolean(user) && (user?.role !== "super_admin" || superAdminElevated);
  const {
    portalData,
    isFetching,
    isInitialLoading: portalInitialLoading,
    lastSuccessfulFetchAt: portalLastSuccessfulFetchAt,
    error,
    readFailure,
    refetch,
  } = usePortalData(
    canLoadAdminPortal && access.can("reports.read"),
    true,
    user?.role === "catalog_staff",
  );
  const { toast, showToast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const currentSection = readAdminQuery(new URLSearchParams(location.search)).section;
  const [businessContentDirty, setBusinessContentDirty] = useState(false);
  useUpdateBlocker(businessContentDirty, "dirty_form", "admin");
  const dirtyRef = useRef(false);
  const updateDirty = useCallback((dirty: boolean) => {
    dirtyRef.current = dirty;
    setBusinessContentDirty(dirty);
  }, []);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (!dirtyRef.current) return false;
    if (currentLocation.pathname !== nextLocation.pathname) return true;
    const current = new URLSearchParams(currentLocation.search);
    const next = new URLSearchParams(nextLocation.search);
    if (
      current.get("section") === "business-content" &&
      next.get("section") === "business-content"
    ) {
      // Changing the selected caption language keeps the same editor and draft.
      current.delete("marketingLanguage");
      next.delete("marketingLanguage");
    }
    return current.toString() !== next.toString();
  });

  function cancelNavigation() {
    if (loggingOut) return;
    setConfirmLogout(false);
    setLogoutError("");
    if (blocker.state === "blocked") blocker.reset();
  }

  async function performLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    setLogoutError("");
    try {
      await logout();
      setConfirmLogout(false);
    } catch (error) {
      setLogoutError(error instanceof Error ? error.message : t("unexpectedErrorTitle"));
    } finally {
      setLoggingOut(false);
    }
  }
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showFeedbackDialog, setShowFeedbackDialog] = useState(false);
  const [feedbackRetentionUserId, setFeedbackRetentionUserId] = useState<number | null>(null);
  const [adminNavOpen, setAdminNavOpen] = useState(false);
  const adminNavTriggerRef = useRef<HTMLButtonElement>(null);
  const [adminNavCollapsed, setAdminNavCollapsed] = useState(readAdminNavCollapsed);
  const handleNotificationNavigate = useCallback(
    (destination: NotificationDestination) => {
      let updates: Record<string, string | number | boolean | undefined> = {};
      switch (destination.kind) {
        case "order":
          updates = {
            section: "orders",
            orderNumber: destination.orderNumber,
            orderSearch: undefined,
            orderStatus: undefined,
            orderPage: undefined,
          };
          break;
        case "buyer":
          updates = {
            section: "buyers",
            buyerId: destination.buyerId,
            buyerSearch: undefined,
            buyerStatus: undefined,
            buyerPage: undefined,
          };
          break;
        case "productImage":
          updates = {
            section: "catalog",
            productId: destination.productId,
            reviewImageId: destination.imageId,
            reviewIntent: undefined,
          };
          break;
        case "mediaAsset":
          updates = { section: "media", mediaAssetId: destination.assetId };
          break;
        case "product":
          updates = {
            section: "catalog",
            productId: destination.productId,
            reviewImageId: undefined,
            reviewIntent: undefined,
          };
          break;
        case "claim":
          updates = { section: "orders", claimId: destination.claimId };
          break;
        case "task":
          updates = {
            section: "tasks",
            taskId: destination.taskId,
            taskReturn: undefined,
          };
          break;
        case "orders":
          updates = {
            section: "orders",
            orderNumber: undefined,
            orderSearch: undefined,
            orderStatus: undefined,
            orderPage: undefined,
          };
          break;
        case "buyers":
          updates = {
            section: "buyers",
            buyerId: undefined,
            buyerSearch: undefined,
            buyerStatus: undefined,
            buyerPage: undefined,
          };
          break;
        case "feedback":
          return;
      }
      const query = updateAdminQuery(location.search, {
        orderNumber: undefined,
        buyerId: undefined,
        claimId: undefined,
        productId: undefined,
        reviewImageId: undefined,
        reviewIntent: undefined,
        mediaAssetId: undefined,
        taskId: undefined,
        taskReturn: undefined,
        ...updates,
      });
      navigate(`${location.pathname}${query ? `?${query}` : ""}`, { replace: false });
    },
    [location.pathname, location.search, navigate],
  );

  if (location.pathname === "/reset-password") return <ResetPasswordScreen />;
  if (authLoading)
    return (
      <main
        className="min-h-dvh grid place-items-center bg-slate-50 text-slate-500 font-bold text-sm"
        aria-live="polite"
      >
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
  if (!user) return <LoginScreen />;
  if (user.role !== "admin" && user.role !== "super_admin" && user.role !== "catalog_staff")
    return <AccessDeniedScreen onLogout={() => void logout()} />;
  if (!user.email) return <AccessDeniedScreen onLogout={() => void logout()} />;
  if (user.role === "super_admin" && !superAdminElevated)
    return (
      <PortalSupportAccessGate portalLabel={t("adminConsole")} onLogout={() => void logout()} />
    );
  if ((user.role === "admin" || user.role === "catalog_staff") && !mfaEnabled)
    return <AdminEmailOtpScreen email={user.email} />;
  if (user.role === "catalog_staff" && user.password_change_required)
    return <StaffPasswordScreen />;
  return (
    <>
      <a
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:px-4 focus:py-2 focus:bg-white focus:text-ink focus:shadow-lg focus:rounded-lg focus:border focus:border-slate-300"
        href="#main-content"
      >
        {t("skipToContent")}
      </a>
      <AdminHeader
        user={user}
        portalData={portalData}
        onLogout={() => {
          if (businessContentDirty) setConfirmLogout(true);
          else return performLogout();
        }}
        onProfile={() => setShowProfileModal(true)}
        onFeedback={() => setShowFeedbackDialog(true)}
        onNotificationNavigate={handleNotificationNavigate}
        onPortalRefresh={refetch}
        navOpen={adminNavOpen}
        navTriggerRef={adminNavTriggerRef}
        onMenu={() => setAdminNavOpen((value) => !value)}
      />

      <main
        id="main-content"
        data-feedback-capture-root
        className="min-h-[calc(100dvh-73px)] bg-slate-100/60"
      >
        <Suspense
          fallback={
            <div className="p-6 text-sm text-slate-600" role="status">
              {t("loadingPortal")}
            </div>
          }
        >
          <AdminDashboard
            user={user}
            onBusinessContentDirtyChange={updateDirty}
            portalData={portalData}
            isFetching={isFetching}
            portalInitialLoading={portalInitialLoading}
            portalError={Boolean(error)}
            portalAccessDenied={readFailure?.state === "denied"}
            portalRequestId={readFailure?.requestId}
            portalLastSuccessfulFetchAt={portalLastSuccessfulFetchAt}
            onPortalRefresh={refetch}
            navOpen={adminNavOpen}
            onCloseNav={() => setAdminNavOpen(false)}
            navCollapsed={adminNavCollapsed}
            onToggleNavCollapsed={() =>
              setAdminNavCollapsed((value) => {
                const next = !value;
                persistAdminNavCollapsed(next);
                return next;
              })
            }
          />
        </Suspense>
      </main>

      {(blocker.state === "blocked" || confirmLogout) && (
        <Dialog
          kicker={t("businessContent")}
          title={t("unsavedBusinessContentChanges")}
          closeLabel={t("close")}
          onClose={cancelNavigation}
        >
          <p className="text-sm text-slate-600">{t("unsavedBusinessContentChanges")}</p>
          {logoutError && (
            <p role="alert" className="text-sm text-red-700">
              {logoutError}
            </p>
          )}
          <div className="flex justify-end gap-3">
            <button
              type="button"
              disabled={loggingOut}
              className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold hover:bg-slate-50"
              onClick={cancelNavigation}
            >
              {t("cancel")}
            </button>
            <AsyncButton
              type="button"
              pending={loggingOut}
              pendingLabel={t("submitting")}
              onClick={() => {
                if (confirmLogout) void performLogout();
                else if (blocker.state === "blocked") blocker.proceed();
              }}
            >
              {t("discardChanges")}
            </AsyncButton>
          </div>
        </Dialog>
      )}
      {logoutError && !confirmLogout && (
        <p role="alert" className="m-4 text-sm text-red-700">
          {logoutError}
        </p>
      )}

      {showProfileModal && <ProfileModal user={user} onClose={() => setShowProfileModal(false)} />}
      {access.can("feedback.submit") &&
        (showFeedbackDialog || feedbackRetentionUserId === user?.id) && (
          <Suspense fallback={null}>
            <FeedbackDialog
              key={user?.id}
              open={showFeedbackDialog}
              onClose={() => setShowFeedbackDialog(false)}
              submitFeedback={submitAdminFeedback}
              onSubmissionUnknown={() => setFeedbackRetentionUserId(user?.id ?? null)}
              onStartNewSubmission={() => setFeedbackRetentionUserId(null)}
              onSubmitted={(response) => {
                setFeedbackRetentionUserId(null);
                showToast(t("feedbackSubmitted", { id: response.id }));
              }}
            />
          </Suspense>
        )}
      {toast && <Toast message={toast} />}
      {error && (user.role === "catalog_staff" || currentSection !== "overview") && (
        <div
          className="m-4 p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold"
          role="alert"
        >
          {t(error)}
        </div>
      )}
    </>
  );
}

export default function App() {
  const [router, setRouter] = useState<ReturnType<typeof createBrowserRouter> | null>(null);
  useEffect(() => {
    // Own history listeners for this mount, including StrictMode replay and test cleanup.
    const instance = createBrowserRouter([{ path: "*", element: <AppContent /> }]);
    setRouter(instance);
    return () => instance.dispose();
  }, []);
  return router ? <RouterProvider router={router} /> : null;
}
