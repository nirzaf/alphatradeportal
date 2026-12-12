import { listAccessRoles } from "@/api/access";
import { useInfiniteQuery } from "@tanstack/react-query";
import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  BrowserRouter,
  createBrowserRouter,
  RouterProvider,
  useBlocker,
  useInRouterContext,
  useLocation,
  useSearchParams,
} from "react-router-dom";
import {
  Activity,
  Archive,
  Ban,
  Bell,
  CircleCheck,
  ClipboardList,
  Database,
  Download,
  ImagePlus,
  KeyRound,
  LockKeyhole,
  LogOut,
  MessagesSquare,
  RefreshCw,
  RotateCcw,
  Save,
  ScrollText,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShieldMinus,
  ShieldOff,
  ShieldPlus,
  ShoppingCart,
  SlidersHorizontal,
  Users,
} from "lucide-react";
import {
  AsyncButton,
  AuthReadBoundaryScreen,
  BrandLogo,
  Dialog,
  IconButton,
  NotificationIntentPrompt,
  Pagination,
  PasswordField,
  ResponsiveTable,
  Toast,
  localizeErrorCode,
  localizeStatus,
  resolvePortalUrl,
  useLanguage,
  useNotifications,
  useToast,
  useUpdateBlocker,
} from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { notificationMenuId } from "@alphatrade/shared/api/notification-menu";
import type { User } from "@alphatrade/shared";
import type { NotificationDestination } from "@alphatrade/shared/api";
import {
  authClient,
  getAccessTokenClaims,
  isAuthServiceUnavailable,
  otpFeedback,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  useAuth,
} from "@alphatrade/shared/auth";
import * as api from "@/api/superAdmin";
import SuperAdminNavigation, { SuperAdminNavTrigger } from "@/components/SuperAdminNavigation";
import OpenAsDialog from "@/components/OpenAsDialog";
import {
  ConfirmationDialog,
  ReprocessImageEnhancementsDialog,
  type PrivilegedAction,
} from "@/components/PrivilegedActionDialogs";
import {
  useSuperAdminAudit,
  useSuperAdminHealth,
  useSuperAdminOrders,
  useSuperAdminSettings,
  useSuperAdminUsers,
} from "@/hooks/useSuperAdminData";

const UserSecurityDetails = lazy(
  () => import("@alphatrade/shared/components/common/UserSecurityDetails"),
);
const AccountSecurityPanel = lazy(
  () => import("@alphatrade/shared/components/common/AccountSecurityPanel"),
);

const NotificationMenu = lazy(
  () => import("@alphatrade/shared/components/common/NotificationMenu"),
);
const loadDatabasePanel = () => import("@/components/DatabasePanel");
const loadLogsPanel = () => import("@/components/LogsPanel");
const loadImageEnhancementUsagePanel = () => import("@/components/ImageEnhancementUsagePanel");
const loadImageEnhancementAuditPanel = () => import("@/components/ImageEnhancementAuditPanel");
const loadCommunicationUsagePanel = () => import("@/components/CommunicationUsagePanel");
const loadMailTransactionsPanel = () => import("@/components/MailTransactionsPanel");
const loadRecoveryPanel = () => import("@/components/RecoveryPanel");
const loadFeedbackPanel = () => import("@/components/FeedbackPanel");
const loadMcpAccessPanel = () => import("@/components/McpAccessPanel");
const loadCockpitOverview = () => import("@/components/cockpit/CockpitOverview");
const DatabasePanel = lazy(loadDatabasePanel);
const LogsPanel = lazy(loadLogsPanel);
const ImageEnhancementUsagePanel = lazy(loadImageEnhancementUsagePanel);
const ImageEnhancementAuditPanel = lazy(loadImageEnhancementAuditPanel);
const CommunicationUsagePanel = lazy(loadCommunicationUsagePanel);
const MailTransactionsPanel = lazy(loadMailTransactionsPanel);
const RecoveryPanel = lazy(loadRecoveryPanel);
const FacebookPageSettings = lazy(() => import("@/components/FacebookPageSettings"));
const WhatsAppSettingsPanel = lazy(() => import("@/components/WhatsAppSettingsPanel"));
const FeedbackPanel = lazy(loadFeedbackPanel);
const McpAccessPanel = lazy(loadMcpAccessPanel);
const CockpitOverview = lazy(loadCockpitOverview);

const loadAccessRolesSection = () => import("@/components/access/AccessRolesSection");
const AccessRolesSection = lazy(loadAccessRolesSection);

type Section =
  | "overview"
  | "users"
  | "access-roles"
  | "account-security"
  | "orders"
  | "database"
  | "logs"
  | "audit"
  | "settings"
  | "health"
  | "enhancement"
  | "communications"
  | "recovery"
  | "feedback"
  | "mcp-access";
type SuperAdminQueryUpdate = string | number | undefined;
const sectionPreload: Partial<Record<Section, () => Promise<unknown>>> = {
  "access-roles": loadAccessRolesSection,
  overview: loadCockpitOverview,
  database: loadDatabasePanel,
  logs: loadLogsPanel,
  enhancement: async () => {
    await Promise.all([loadImageEnhancementUsagePanel(), loadImageEnhancementAuditPanel()]);
  },
  communications: async () => {
    await Promise.all([loadCommunicationUsagePanel(), loadMailTransactionsPanel()]);
  },
  recovery: loadRecoveryPanel,
  feedback: loadFeedbackPanel,
  "mcp-access": loadMcpAccessPanel,
};
const sections: Section[] = [
  "overview",
  "users",
  "access-roles",
  "account-security",
  "orders",
  "database",
  "logs",
  "audit",
  "settings",
  "health",
  "enhancement",
  "communications",
  "recovery",
  "feedback",
  "mcp-access",
];
const isSection = (value: string | null): value is Section => sections.includes(value as Section);
const editableSettingKeys = new Set([
  "buyer_maintenance_mode",
  "enable_inventory",
  "order_webhook_receiver_url",
  "outbox_flush_enabled",
  "outbox_flush_interval_seconds",
  "outbox_flush_batch_size",
  "idempotency_ttl_hours",
  "image_enhancement_enabled",
  "image_enhancement_model",
  "image_enhancement_output_size",
  "image_enhancement_quality",
  "image_enhancement_max_attempts",
  "image_enhancement_worker_enabled",
  "image_enhancement_prompt",
]);

function editableSettings(values: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(values).filter(([key]) => editableSettingKeys.has(key)));
}

const settingsValidationMessages: Record<string, string> = {
  order_webhook_receiver_url:
    "Order webhook receiver URL: use HTTPS without credentials, query parameters, or a fragment.",
  image_enhancement_model: "Default image enhancement model: choose an available model.",
  buyer_maintenance_mode: "Buyer maintenance mode: choose on or off.",
  enable_inventory: "Inventory enforcement: choose on or off.",
  outbox_flush_enabled: "Outbox delivery: choose on or off.",
};

function settingsValidationMessage(cause: unknown) {
  if (!(cause instanceof RequestError) || cause.status !== 422) return undefined;
  const fields = cause.fieldErrors.map(({ field }) => field.replace(/^values\./, ""));
  const legacyField = /^Invalid setting '([a-z_ ]+)'$/i
    .exec(cause.message)?.[1]
    ?.toLowerCase()
    .replaceAll(" ", "_");
  for (const field of [...fields, legacyField ?? ""])
    if (Object.hasOwn(settingsValidationMessages, field)) return settingsValidationMessages[field];
  return undefined;
}

type ImageProviderOption = {
  id: string;
  label: string;
  configured: boolean;
  supportsBatch: boolean;
  requestIntervalSeconds: number;
  models: Array<{ id: string; label: string }>;
};

type PendingNavigation = {
  params: URLSearchParams;
  replace: boolean;
};

function positiveSafeInteger(value: string | null): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function AppContent() {
  const location = useLocation();
  const auth = useAuth();
  const { t } = useLanguage();
  const [stepUpRequired, setStepUpRequired] = useState(false);
  if (location.pathname === "/reset-password") return <ResetPasswordScreen />;
  if (auth.loading)
    return (
      <main className="min-h-dvh grid place-items-center text-ink font-bold">
        {t("loadingPortal")}
      </main>
    );
  if (auth.authReadState !== "ready")
    return (
      <AuthReadBoundaryScreen
        state={auth.authReadState}
        onRetry={() => auth.refreshUser()}
        onLogout={auth.logout}
      />
    );
  if (!auth.user) return <LoginScreen />;
  if (auth.user.role !== "super_admin") return <Denied />;
  const claims = getAccessTokenClaims();
  const readElevationExpired =
    claims.super_admin_elevated !== true ||
    Number(claims.super_admin_elevated_until || 0) <= Date.now() / 1000;
  if (readElevationExpired || stepUpRequired)
    return <EmailOtpGate onVerified={() => setStepUpRequired(false)} />;
  return <Portal user={auth.user} onStepUpRequired={() => setStepUpRequired(true)} />;
}

function LoginScreen() {
  const { t, language } = useLanguage();
  const { login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  useUpdateBlocker(Boolean(email || password || working), "volatile_work", "super_admin_auth");

  const requestReset = async () => {
    if (!email.trim()) {
      setError(t("businessEmailRequired"));
      document.getElementById("super-admin-email")?.focus();
      return;
    }
    setWorking(true);
    setError("");
    try {
      const result = await authClient.requestPasswordReset({
        email: email.trim().toLowerCase(),
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (result.error) throw new Error("PASSWORD_RESET_REQUEST_FAILED");
      setResetSent(true);
    } catch (cause) {
      setError(
        t(
          isAuthServiceUnavailable(cause) ? "authServiceUnavailable" : "passwordResetRequestFailed",
        ),
      );
    } finally {
      setWorking(false);
    }
  };

  return (
    <main className="min-h-dvh p-4 sm:p-6 grid place-items-center bg-[radial-gradient(circle_at_50%_0,rgba(237,28,36,.07),transparent_38%),#f4f5f7]">
      <section
        className="min-w-0 w-full max-w-[480px] overflow-hidden rounded-2xl border border-border bg-white shadow-xl"
        aria-labelledby="super-admin-login-title"
      >
        <header className="px-6 py-4 flex items-center justify-between gap-3.5 bg-brand-black text-white">
          <div className="flex items-center gap-3">
            <span className="size-10 p-1.5 rounded-lg bg-white grid place-items-center shadow-xs">
              <BrandLogo />
            </span>
            <span className="grid gap-0.5 min-w-0">
              <b className="text-white font-display font-extrabold text-xs tracking-wider">
                ALPHA TRADE CENTRE
              </b>
              <small className="text-slate-300 text-[9px] font-extrabold tracking-widest uppercase">
                {t("superAdminPortal")}
              </small>
            </span>
          </div>
        </header>

        <div className="p-6 sm:p-8">
          <div
            className="size-12 rounded-2xl bg-brand-soft text-brand-dark flex items-center justify-center mb-5"
            aria-hidden="true"
          >
            <ShieldAlert size={24} />
          </div>
          <span className="block mb-2 text-brand-dark font-extrabold text-[11px] tracking-[0.14em] uppercase">
            {t("superAdminPortal")}
          </span>
          <h1
            id="super-admin-login-title"
            className="m-0 mb-2 font-display font-extrabold text-2xl text-ink tracking-tight"
          >
            {t("superAdminAccess")}
          </h1>
          <p className="m-0 mb-6 text-ink-muted text-sm leading-relaxed">
            {t("issuedCredentials")}
          </p>

          <form
            className="space-y-4"
            onSubmit={async (event) => {
              event.preventDefault();
              setWorking(true);
              setError("");
              try {
                await login(email, password);
              } catch (cause) {
                const code =
                  (cause as { code?: string })?.code ??
                  (cause instanceof Error ? cause.message : "");
                setError(
                  localizeErrorCode(language, code) ??
                    t(
                      isAuthServiceUnavailable(cause)
                        ? "authServiceUnavailable"
                        : "invalidCredentials",
                    ),
                );
              } finally {
                setWorking(false);
              }
            }}
          >
            <label className="block text-sm font-bold text-ink">
              {t("businessEmail")}
              <input
                id="super-admin-email"
                name="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                className="mt-1.5 w-full min-h-12 px-3.5 rounded-xl border border-border bg-white text-ink text-sm leading-snug focus-visible:outline-3 focus-visible:outline-brand/20 focus-visible:border-brand-dark transition-[background-color,border-color,color,box-shadow]"
              />
            </label>

            <PasswordField
              label={t("password")}
              name="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />

            {error && (
              <div
                className="p-3 rounded-lg border border-error/20 bg-error-soft text-error-text text-xs leading-relaxed"
                role="alert"
              >
                {error}
              </div>
            )}

            {resetSent && (
              <div
                className="bg-blue-50 text-blue-800 border border-blue-200 rounded-md px-3 py-2.5 text-xs leading-relaxed break-words"
                role="status"
              >
                {t("passwordResetSentNotice")}
              </div>
            )}

            <div className="pt-2 space-y-3">
              <AsyncButton
                className="w-full min-h-[48px] rounded-xl font-bold text-sm"
                type="submit"
                pending={working}
                pendingLabel={t("signingIn")}
              >
                {t("signIn")}
              </AsyncButton>

              <div className="flex justify-center">
                <button
                  type="button"
                  disabled={working}
                  onClick={() => void requestReset()}
                  className="min-h-11 px-2 border-0 bg-transparent text-brand text-xs font-bold hover:underline cursor-pointer disabled:opacity-60"
                >
                  {t("forgotPassword")}
                </button>
              </div>
            </div>
          </form>
        </div>

        <footer className="px-6 py-3.5 border-t border-border-subtle bg-surface-subtle flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <span className="min-w-0 flex flex-1 items-center gap-1.5 break-words">
            <LockKeyhole size={14} aria-hidden="true" /> {t("secureSessionNotice")}
          </span>
        </footer>
      </section>
    </main>
  );
}

function ResetPasswordScreen() {
  const { t } = useLanguage();
  const token = new URLSearchParams(window.location.search).get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useUpdateBlocker(
    Boolean(password || confirmation || saving),
    "volatile_work",
    "super_admin_password",
  );

  return (
    <main className="min-h-dvh p-4 sm:p-6 grid place-items-center bg-[radial-gradient(circle_at_50%_0,rgba(237,28,36,.07),transparent_38%),#f4f5f7]">
      <section
        className="min-w-0 w-full max-w-[480px] overflow-hidden rounded-2xl border border-border bg-white shadow-xl"
        aria-labelledby="super-admin-reset-title"
      >
        <header className="px-6 py-4 flex items-center justify-between gap-3.5 bg-brand-black text-white">
          <div className="flex items-center gap-3">
            <span className="size-10 p-1.5 rounded-lg bg-white grid place-items-center shadow-xs">
              <BrandLogo />
            </span>
            <span className="grid gap-0.5 min-w-0">
              <b className="text-white font-display font-extrabold text-xs tracking-wider">
                ALPHA TRADE CENTRE
              </b>
              <small className="text-slate-300 text-[9px] font-extrabold tracking-widest uppercase">
                {t("superAdminPortal")}
              </small>
            </span>
          </div>
        </header>

        <div className="p-6 sm:p-8">
          <div
            className="size-12 rounded-2xl bg-brand-soft text-brand-dark flex items-center justify-center mb-5"
            aria-hidden="true"
          >
            <KeyRound size={24} />
          </div>
          <span className="block mb-2 text-brand-dark font-extrabold text-[11px] tracking-[0.14em] uppercase">
            {t("passwordRecovery")}
          </span>
          <h1
            id="super-admin-reset-title"
            className="m-0 mb-2 font-display font-extrabold text-2xl text-ink tracking-tight"
          >
            {t("chooseNewPassword")}
          </h1>
          <p className="m-0 mb-6 text-ink-muted text-sm leading-relaxed">
            {t("chooseNewPasswordDesc")}
          </p>

          <form
            className="space-y-4"
            onSubmit={async (event) => {
              event.preventDefault();
              setError("");
              if (!token) return setError(t("resetLinkMissingToken"));
              if (password !== confirmation) return setError(t("passwordsDoNotMatch"));
              setSaving(true);
              try {
                const result = await authClient.resetPassword({
                  newPassword: password,
                  token,
                });
                if (result.error) throw new Error("RESET_LINK_INVALID");
                setMessage(t("passwordChangedSuccess"));
              } catch (cause) {
                setError(
                  t(
                    isAuthServiceUnavailable(cause) ? "authServiceUnavailable" : "resetLinkInvalid",
                  ),
                );
              } finally {
                setSaving(false);
              }
            }}
          >
            <PasswordField
              label={t("newPassword")}
              required
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              name="new-password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <PasswordField
              label={t("confirmPassword")}
              required
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              name="confirm-password"
              autoComplete="new-password"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
            />

            {error && (
              <div
                className="p-3 rounded-lg border border-error/20 bg-error-soft text-error-text text-xs leading-relaxed"
                role="alert"
              >
                {error}
              </div>
            )}

            {message && (
              <div
                className="bg-blue-50 text-blue-800 border border-blue-200 rounded-md px-3 py-2.5 text-xs leading-relaxed break-words"
                role="status"
              >
                {message}
              </div>
            )}

            <div className="pt-2 space-y-3">
              <AsyncButton
                className="w-full min-h-[48px] rounded-xl font-bold text-sm"
                type="submit"
                pending={saving}
                pendingLabel={t("saving")}
              >
                {t("updatePassword")}
              </AsyncButton>

              <div className="flex justify-center">
                <a
                  href="/"
                  className="inline-flex min-h-11 items-center px-2 text-brand text-xs font-bold hover:underline"
                >
                  {t("backToSignIn")}
                </a>
              </div>
            </div>
          </form>
        </div>

        <footer className="px-6 py-3.5 border-t border-border-subtle bg-surface-subtle flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <span className="min-w-0 flex flex-1 items-center gap-1.5 break-words">
            <LockKeyhole size={14} aria-hidden="true" /> {t("secureSessionNotice")}
          </span>
        </footer>
      </section>
    </main>
  );
}

function EmailOtpGate({ onVerified }: { onVerified: () => void }) {
  const { t } = useLanguage();
  const { requestSuperAdminOtp, verifySuperAdminOtp, logout } = useAuth();
  const codeInputId = useId();
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [working, setWorking] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState("");
  useUpdateBlocker(Boolean(code || working), "volatile_work", "super_admin_otp");
  const automaticRequestStarted = useRef(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const send = useCallback(async () => {
    if (working || cooldown > 0) return;
    setWorking(true);
    setError("");
    try {
      const result = await requestSuperAdminOtp();
      setCode("");
      setSent(true);
      setCooldown(result.resendAfterSeconds);
    } catch (cause) {
      const feedback = otpFeedback(cause, "send", true);
      setCooldown(feedback.retryAfterSeconds ?? 0);
      const feedbackKey =
        feedback.key === "otpDeliveryUnavailable"
          ? "superAdminOtpDeliveryUnavailable"
          : feedback.key;
      setError(t(feedbackKey));
      if (feedback.key === "authOtpSessionExpired") void logout();
    } finally {
      setWorking(false);
    }
  }, [cooldown, logout, requestSuperAdminOtp, t, working]);

  useEffect(() => {
    if (automaticRequestStarted.current) return;
    automaticRequestStarted.current = true;
    void send();
  }, [send]);

  const errorId = error ? `${codeInputId}-error` : undefined;
  const descriptionId = sent ? `${codeInputId}-description` : undefined;
  const inputDescription = [descriptionId, errorId].filter(Boolean).join(" ") || undefined;

  return (
    <main className="min-h-dvh p-4 sm:p-6 grid place-items-center bg-[radial-gradient(circle_at_50%_0,rgba(237,28,36,.07),transparent_38%),#f4f5f7]">
      <section
        className="min-w-0 w-full max-w-[480px] overflow-hidden rounded-2xl border border-border bg-white shadow-xl"
        aria-labelledby="super-admin-otp-title"
      >
        <header className="px-6 py-4 flex items-center justify-between gap-3.5 bg-brand-black text-white">
          <div className="flex items-center gap-3">
            <span className="size-10 p-1.5 rounded-lg bg-white grid place-items-center shadow-xs">
              <BrandLogo />
            </span>
            <span className="grid gap-0.5 min-w-0">
              <b className="text-white font-display font-extrabold text-xs tracking-wider">
                ALPHA TRADE CENTRE
              </b>
              <small className="text-slate-300 text-[9px] font-extrabold tracking-widest uppercase">
                {t("superAdminPortal")}
              </small>
            </span>
          </div>
        </header>
        <div className="p-6 sm:p-8">
          <span
            className="size-12 mb-5 grid place-items-center rounded-2xl bg-brand-soft text-brand-dark"
            aria-hidden="true"
          >
            <ShieldCheck size={24} />
          </span>
          <span className="block mb-2 text-brand-dark font-extrabold text-[11px] tracking-[0.14em] uppercase">
            {t("secureVerification")}
          </span>
          <h1
            id="super-admin-otp-title"
            className="m-0 mb-2 font-display font-extrabold text-2xl text-ink tracking-tight"
          >
            {sent ? t("checkYourEmail") : t("verifyYourIdentity")}
          </h1>
          <p className="m-0 mb-6 text-ink-muted text-sm leading-relaxed">
            {sent ? t("superAdminOtpSentDesc") : t("superAdminVerificationDesc")}
          </p>
          {sent ? (
            <form
              className="mt-6 space-y-4"
              onSubmit={async (event) => {
                event.preventDefault();
                setWorking(true);
                setError("");
                try {
                  await verifySuperAdminOtp(code);
                  onVerified();
                } catch (cause) {
                  const feedback = otpFeedback(cause, "verify", true);
                  setError(t(feedback.key));
                  if (feedback.key === "authOtpSessionExpired") void logout();
                } finally {
                  setWorking(false);
                }
              }}
            >
              <label htmlFor={codeInputId} className="block text-sm font-bold text-slate-700">
                {t("verificationCode")}
              </label>
              <input
                id={codeInputId}
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                placeholder="••••••"
                name="otp"
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
                aria-invalid={Boolean(error)}
                aria-describedby={inputDescription}
                disabled={working}
                autoFocus
                required
                className="w-full h-14 px-4 rounded-xl border border-slate-300 bg-white text-center font-display font-extrabold text-2xl tracking-[0.3em] tabular-nums caret-brand focus-visible:outline-3 focus-visible:outline-brand/20 focus-visible:border-brand-dark aria-invalid:border-red-500 disabled:bg-slate-100 transition-[background-color,border-color,color,box-shadow]"
              />
              {error && (
                <div
                  id={errorId}
                  className="p-3 rounded-lg border border-error/20 bg-error-soft text-error-text text-xs leading-relaxed"
                  role="alert"
                >
                  {error}
                </div>
              )}
              <AsyncButton
                className="w-full min-h-[48px] rounded-xl font-bold text-sm"
                type="submit"
                pending={working}
                pendingLabel={t("verifyingCode")}
                disabled={code.length !== 6}
              >
                {t("verifyAndContinue")}
              </AsyncButton>
              <div className="pt-2 flex flex-wrap items-center justify-center gap-1.5 text-slate-500 text-xs">
                <span>{t("didNotReceiveCode")}</span>
                <button
                  type="button"
                  disabled={working || cooldown > 0}
                  onClick={() => void send()}
                  className="min-h-11 px-1.5 border-0 bg-transparent text-brand text-xs font-bold hover:underline cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {cooldown ? t("resendIn", { seconds: cooldown }) : t("resendCode")}
                </button>
              </div>
              <div
                id={descriptionId}
                className="pt-4 border-t border-slate-100 flex items-start gap-2 text-slate-500 text-xs leading-relaxed"
              >
                <LockKeyhole
                  size={14}
                  aria-hidden="true"
                  className="shrink-0 mt-0.5 text-slate-400"
                />
                <span>{t("otpExpiryNotice")}</span>
              </div>
            </form>
          ) : (
            <div className="mt-6 space-y-3">
              <div
                className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3.5 text-center text-sm text-slate-600"
                role={error ? "alert" : "status"}
                aria-live="polite"
              >
                {error || t("sendingCode")}
              </div>
              {error && (
                <button
                  type="button"
                  className="w-full min-h-[48px] rounded-xl border border-border bg-white text-brand text-sm font-bold hover:border-brand-dark hover:bg-brand-soft"
                  disabled={working}
                  onClick={() => void send()}
                >
                  {t("retry")}
                </button>
              )}
            </div>
          )}
        </div>
        <footer className="px-6 py-3.5 border-t border-border-subtle bg-surface-subtle flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <span className="min-w-0 flex flex-1 items-center gap-1.5 break-words">
            <LockKeyhole size={14} aria-hidden="true" />
            {t("secureSessionNotice")}
          </span>
          <button
            type="button"
            onClick={() => void logout()}
            className="min-h-11 px-2 border-0 bg-transparent text-brand text-xs font-bold hover:underline cursor-pointer"
          >
            {t("logout")}
          </button>
        </footer>
      </section>
    </main>
  );
}

function Denied() {
  const { t } = useLanguage();
  const { logout } = useAuth();
  return (
    <main className="min-h-dvh grid grid-cols-1 bg-white">
      <section className="grid place-items-center p-5 lg:p-10 min-h-dvh bg-[linear-gradient(145deg,#fff,#f7f9fc)]">
        <div className="w-[min(480px,100%)]">
          <h1 className="font-display font-extrabold text-[clamp(28px,4vw,38px)] leading-[1.12] text-balance">
            {t("superAdminAccess")}
          </h1>
          <p className="text-ink-muted text-sm leading-relaxed my-4">
            {t("accessUnavailableDesc")}
          </p>
          <button
            type="button"
            onClick={() => void logout()}
            className="min-h-11 px-4 rounded-lg border border-border bg-white text-ink-muted text-xs font-bold hover:border-border-dark hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
          >
            {t("logout")}
          </button>
        </div>
      </section>
    </main>
  );
}

function PortalContent({ user, onStepUpRequired }: { user: User; onStepUpRequired: () => void }) {
  const { t, formatDateTime, language } = useLanguage();
  const { logout } = useAuth();
  const { toast, showToast } = useToast();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [securityDirty, setSecurityDirty] = useState(false);
  const securityDirtyRef = useRef(false);
  const updateSecurityDirty = useCallback((dirty: boolean) => {
    securityDirtyRef.current = dirty;
    setSecurityDirty(dirty);
  }, []);
  const securityBlocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      securityDirtyRef.current && currentLocation.search !== nextLocation.search,
  );
  const selectedUserId = positiveSafeInteger(searchParams.get("securityUserId"));
  const roleOptions = useInfiniteQuery({
    queryKey: ["user-access-role-options"],
    enabled: selectedUserId !== null,
    initialPageParam: 1,
    queryFn: ({ signal, pageParam }) => listAccessRoles({ page: pageParam, limit: 100 }, signal),
    getNextPageParam: (last) => (last.page * last.limit < last.total ? last.page + 1 : undefined),
    retry: false,
  });
  const querySection = searchParams.get("section");
  const section: Section = isSection(querySection) ? querySection : "overview";
  const pageFromQuery = (key: string) => {
    return positiveSafeInteger(searchParams.get(key)) ?? 1;
  };
  const userPage = pageFromQuery("userPage");
  const orderPage = pageFromQuery("orderPage");
  const auditPage = pageFromQuery("auditPage");
  const feedbackId = positiveSafeInteger(searchParams.get("feedbackId"));
  const userFilters = {
    search: searchParams.get("userSearch") ?? "",
    role: searchParams.get("userRole") ?? "",
    status: searchParams.get("userStatus") ?? "",
  };
  const orderFilters = {
    search: searchParams.get("orderSearch") ?? "",
    decision: searchParams.get("orderDecision") ?? "",
  };
  const auditFilters = {
    source: searchParams.get("auditSource") ?? "",
    event_type: searchParams.get("auditEventType") ?? "",
    actor: searchParams.get("auditActor") ?? "",
    target: searchParams.get("auditTarget") ?? "",
    date_from: searchParams.get("auditFrom") ?? "",
    date_to: searchParams.get("auditTo") ?? "",
  };
  const [selected, setSelected] = useState<number[]>([]);
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [settingsDirty, setSettingsDirty] = useState(false);
  useUpdateBlocker(securityDirty || settingsDirty, "dirty_form", "super_admin");
  const [pendingNavigation, setPendingNavigation] = useState<PendingNavigation | null>(null);
  const [pendingSettingsRefresh, setPendingSettingsRefresh] = useState(false);
  const [action, setAction] = useState<PrivilegedAction | null>(null);
  const [actionError, setActionError] = useState("");
  const [actionRetryBlocked, setActionRetryBlocked] = useState(false);
  const [actionConflict, setActionConflict] = useState(false);
  useEffect(() => {
    setActionConflict(false);
  }, [action?.title]);
  const [securityWarning, setSecurityWarning] = useState<
    "securityResetDeliveryPending" | "accessUnknown" | null
  >(null);
  const [uncertainResetTargets, setUncertainResetTargets] = useState<number[]>([]);
  const [cleanupPending, setCleanupPending] = useState(false);
  const [reprocessDialogOpen, setReprocessDialogOpen] = useState(false);
  const [openAsPortal, setOpenAsPortal] = useState<"admin" | "buyer" | "catalog_staff" | null>(
    null,
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [auditExportError, setAuditExportError] = useState("");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const notificationTriggerRef = useRef<HTMLButtonElement>(null);
  const notificationQuery = useNotifications(user.id, 20, {
    realtime: true,
    surface: "super_admin",
    role: user.role,
  });
  const notificationUnreadCount = notificationQuery.data?.unreadCount;
  const usersQuery = useSuperAdminUsers({ page: userPage, ...userFilters }, section === "users");
  const ordersQuery = useSuperAdminOrders(
    { page: orderPage, ...orderFilters },
    section === "orders",
  );
  const auditQuery = useSuperAdminAudit({ page: auditPage, ...auditFilters }, section === "audit");
  const settingsQuery = useSuperAdminSettings(true);
  const healthQuery = useSuperAdminHealth(
    section === "health" || section === "enhancement" || section === "communications",
  );
  async function runAuditExport(format: "csv" | "json") {
    setAuditExportError("");
    try {
      await api.exportAudit(auditFilters, format);
    } catch (cause) {
      setAuditExportError(
        t(
          cause instanceof Error && cause.message === "AUDIT_EXPORT_START_FAILED"
            ? "auditExportStartFailed"
            : "auditExportFailed",
        ),
      );
    }
  }
  const settingsReady =
    settingsQuery.data !== undefined &&
    ["buyer_maintenance_mode", "enable_inventory", "outbox_flush_enabled"].every(
      (key) => typeof settingsQuery.data.values[key] === "boolean",
    );
  const users = usersQuery.data?.items ?? [];
  const orders = ordersQuery.data?.items ?? [];
  const audits = auditQuery.data?.items ?? [];
  const userTotal = usersQuery.data?.totalCount ?? 0;
  const orderTotal = ordersQuery.data?.totalCount ?? 0;
  const auditTotal = auditQuery.data?.totalCount ?? 0;
  const system = healthQuery.data ?? null;
  const loading =
    section === "users"
      ? usersQuery.isFetching
      : section === "orders"
        ? ordersQuery.isFetching
        : section === "audit"
          ? auditQuery.isFetching
          : section === "settings"
            ? settingsQuery.isFetching
            : section === "health" || section === "enhancement" || section === "communications"
              ? healthQuery.isFetching
              : false;
  const activeQueryError =
    section === "users"
      ? usersQuery.error
      : section === "orders"
        ? ordersQuery.error
        : section === "audit"
          ? auditQuery.error
          : section === "settings"
            ? settingsQuery.error
            : section === "health" || section === "enhancement" || section === "communications"
              ? healthQuery.error
              : null;
  const activeQueryHasData =
    section === "users"
      ? usersQuery.data !== undefined
      : section === "orders"
        ? ordersQuery.data !== undefined
        : section === "audit"
          ? auditQuery.data !== undefined
          : section === "settings"
            ? settingsQuery.data !== undefined
            : (section === "health" || section === "enhancement" || section === "communications") &&
              healthQuery.data !== undefined;
  const readLabels: Partial<Record<Section, string>> = {
    users: "the user directory",
    orders: "orders",
    audit: "audit events",
    settings: "system settings",
    health: "system health",
    enhancement: "enhancement health",
    communications: "communication health",
  };
  const queryDenied =
    activeQueryError instanceof RequestError && [401, 403].includes(activeQueryError.status);
  const queryError = activeQueryError
    ? [
        queryDenied
          ? "Access to this section is unavailable."
          : `Could not load ${readLabels[section] ?? "this section"}.`,
        activeQueryHasData && !queryDenied ? "Showing the last loaded information." : "",
        activeQueryError instanceof RequestError && activeQueryError.requestId
          ? t("readFailureReference", { requestId: activeQueryError.requestId })
          : "",
      ]
        .filter(Boolean)
        .join(" ")
    : "";
  const displayedSystem = queryDenied ? null : system;
  const updateRouteParams = useCallback(
    (updates: Record<string, SuperAdminQueryUpdate>, replace = true): void => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [key, value] of Object.entries(updates)) {
            const isDefaultPage =
              ["userPage", "orderPage", "auditPage"].includes(key) && value === 1;
            const isDefaultSection = key === "section" && value === "overview";
            if (value === undefined || value === "" || isDefaultPage || isDefaultSection)
              next.delete(key);
            else next.set(key, String(value));
          }
          return next.toString() === current.toString() ? current : next;
        },
        { replace },
      );
    },
    [setSearchParams],
  );

  const previousUserRoute = useRef<string | null>(null);
  useEffect(() => {
    const currentUserRoute = JSON.stringify([
      userPage,
      userFilters.search,
      userFilters.role,
      userFilters.status,
    ]);
    if (previousUserRoute.current !== null && previousUserRoute.current !== currentUserRoute)
      setSelected([]);
    previousUserRoute.current = currentUserRoute;
  }, [userFilters.role, userFilters.search, userFilters.status, userPage]);
  const navTriggerRef = useRef<HTMLButtonElement>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => window.localStorage.getItem("atc.superadmin.sidebarCollapsed") === "1",
  );

  useEffect(() => {
    if (!settingsDirty && settingsReady && settingsQuery.data)
      setSettings(settingsQuery.data.values);
  }, [settingsDirty, settingsQuery.data, settingsReady]);
  useEffect(() => {
    if (!settingsDirty && healthQuery.data?.settings) setSettings(healthQuery.data.settings);
  }, [healthQuery.data, settingsDirty]);
  useEffect(() => {
    setActionError("");
    setActionRetryBlocked(false);
  }, [action]);

  const load = useCallback(async () => {
    setError("");
    if (section === "overview") return;
    if (section === "users") {
      setSelected([]);
      await queryClient.invalidateQueries({
        queryKey: ["super-admin", "users"],
      });
      return;
    }
    if (section === "orders") {
      await queryClient.invalidateQueries({ queryKey: ["super-admin", "orders"] });
      return;
    }
    if (section === "audit") {
      await queryClient.invalidateQueries({ queryKey: ["super-admin", "audit"] });
      return;
    }
    if (section === "settings") {
      await queryClient.invalidateQueries({ queryKey: ["super-admin", "settings"] });
      return;
    }
    if (section === "enhancement") {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["super-admin", "health"] }),
        queryClient.invalidateQueries({ queryKey: ["super-admin", "image-usage"] }),
        queryClient.invalidateQueries({ queryKey: ["super-admin", "image-audit"] }),
      ]);
      return;
    }
    if (section === "health" || section === "communications") {
      await queryClient.invalidateQueries({ queryKey: ["super-admin", "health"] });
    }
  }, [queryClient, section]);

  function requestRefresh() {
    if (section === "settings" && settingsDirty) {
      setPendingSettingsRefresh(true);
      return;
    }
    void load();
  }

  async function discardSettingsAndRefresh() {
    setPendingSettingsRefresh(false);
    setSettingsDirty(false);
    await load();
  }
  useEffect(() => {
    if (!settingsDirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [settingsDirty]);

  const runAction = async (input: api.Confirmation) => {
    if (!action || pending || actionConflict) return;
    setPending(true);
    setError("");
    setActionError("");
    try {
      const result = await action.run(input);
      const successMessage =
        action.successMessage?.(result) ?? t("privilegedActionSucceeded", { action: action.title });
      setAction(null);
      const cleanup =
        typeof result === "object" && result !== null && "cleanup_status" in result
          ? result.cleanup_status
          : null;
      setCleanupPending(cleanup === "cleanup_pending");
      const notificationFailed =
        typeof result === "object" &&
        result !== null &&
        "security_committed" in result &&
        result.security_committed === true &&
        "notification_sent" in result &&
        result.notification_sent === false;
      setSecurityWarning(notificationFailed ? "securityResetDeliveryPending" : null);
      if (cleanup !== "cleanup_pending" && !notificationFailed) showToast(successMessage);
      await load();
    } catch (cause) {
      if (cause instanceof RequestError && cause.status === 409 && action.versioned) {
        setActionConflict(true);
        setActionError(t("privilegedActionConflict", { action: action.title }));
        return;
      }
      if (cause instanceof RequestError && cause.code === "AUTH_SECURITY_OUTCOME_UNCONFIRMED") {
        if (action.securityTargetId)
          setUncertainResetTargets((current) => [...current, action.securityTargetId!]);
        setAction(null);
        setSecurityWarning("accessUnknown");
        await load();
        return;
      }
      if (
        cause instanceof RequestError &&
        [
          "SUPER_ADMIN_STEP_UP_REQUIRED",
          "SUPER_ADMIN_ELEVATION_EXPIRED",
          "SUPER_ADMIN_ELEVATION_REQUIRED",
        ].includes(cause.code || "")
      ) {
        onStepUpRequired();
      } else {
        const validationMessage = action.validationMessage?.(cause);
        if (validationMessage) {
          setActionError(validationMessage);
          if (
            action.blockRetryAfterUnknown &&
            cause instanceof RequestError &&
            cause.code === "IMAGE_DISPATCH_UNCERTAIN"
          )
            await load();
          return;
        }
        if (action.blockRetryAfterUnknown) {
          setActionRetryBlocked(true);
          setActionError(
            action.unknownOutcomeMessage ??
              t("privilegedActionOutcomeUnknown", { action: action.title }),
          );
          await load();
          return;
        }
        setActionError(
          (cause instanceof RequestError && localizeErrorCode("en", cause.code, cause.requestId)) ||
            t("privilegedActionOutcomeUnknown", { action: action.title }),
        );
      }
    } finally {
      setPending(false);
    }
  };
  async function reloadActionVersion() {
    if (!action?.versioned) return;
    const spec = action.versioned;
    const fresh = await usersQuery.refetch();
    const ids = spec.kind === "bulk" ? spec.ids : [spec.id];
    const rows = ids.map((id) => fresh.data?.items.find((row) => row.id === id));
    if (fresh.isError || rows.some((row) => !row || !row.access_version)) {
      setActionError(
        "The target or version is unavailable. Close this dialog and refresh the directory.",
      );
      return;
    }
    const versions = Object.fromEntries(rows.map((row) => [String(row!.id), row!.access_version!]));
    setAction({
      ...action,
      run: (input) =>
        spec.kind === "bulk"
          ? api.bulkStatusChange(ids, spec.value, input, versions)
          : spec.kind === "status"
            ? api.statusChange(spec.id, spec.value, input, versions[String(spec.id)])
            : api.roleChange(spec.id, spec.value, input, versions[String(spec.id)]),
    });
    setActionConflict(false);
    setActionError(
      "Current versions reloaded. Review your reason and confirmation before submitting.",
    );
  }
  const userConfirmation = (row: api.ManagedUser) => row.email || `USER ${row.id}`;
  const allowedUserStatusTargets = (row: api.ManagedUser): string[] => {
    if (row.role !== "buyer") {
      return ["active", "suspended", "disabled"].filter((value) => value !== row.status);
    }
    const transitions: Record<string, string[]> = {
      email_unverified: ["active", "rejected"],
      pending: ["active", "rejected"],
      pending_approval: ["active", "rejected"],
      active: ["suspended", "disabled"],
      rejected: ["active"],
      suspended: ["active", "disabled"],
      disabled: ["active"],
    };
    return transitions[row.status || ""] || [];
  };
  const selectedUsers = users.filter((row) => row.id != null && selected.includes(row.id));
  const bulkStatusTargets = ["active", "rejected", "suspended", "disabled"].filter(
    (candidate) =>
      selectedUsers.length > 0 &&
      selectedUsers.every((row) => allowedUserStatusTargets(row).includes(candidate)),
  );
  const healthCheckLabel = (value: string) =>
    value === "database"
      ? t("healthDatabase")
      : value === "auth_service"
        ? t("healthAuthService")
        : value === "object_storage"
          ? t("healthObjectStorage")
          : value === "logs"
            ? t("healthLogs")
            : value === "gemini"
              ? t("healthGemini")
              : value;
  const healthChecks = displayedSystem?.checks ?? {};
  const missingHealthChecks = [
    "database",
    "auth_service",
    "object_storage",
    "logs",
    "gemini",
  ].filter((key) => !(key in healthChecks));
  const healthValueLabel = (value: string) =>
    value === "ok"
      ? t("healthy")
      : value === "configured"
        ? t("configured")
        : value === "disabled"
          ? t("disabled")
          : value === "timeout"
            ? t("timedOut")
            : value === "unavailable"
              ? t("unavailable")
              : value === "not_configured"
                ? t("notConfigured")
                : value;
  const commitNavigation = (params: URLSearchParams, replace: boolean) => {
    setSearchParams(params, { replace });
    setMobileNavOpen(false);
  };
  const requestNavigation = (params: URLSearchParams, replace: boolean) => {
    if (section === "settings" && settingsDirty && params.toString() !== searchParams.toString()) {
      setPendingNavigation({ params, replace });
      return;
    }
    commitNavigation(params, replace);
  };
  const navigate = (next: Section) => {
    const params = new URLSearchParams(searchParams);
    if (next === "overview") params.delete("section");
    else params.set("section", next);
    requestNavigation(params, false);
  };
  const handleNotificationNavigate = (destination: NotificationDestination) => {
    if (destination.kind === "feedback") {
      const params = new URLSearchParams(searchParams);
      params.set("section", "feedback");
      params.set("feedbackId", String(destination.feedbackId));
      requestNavigation(params, false);
      return;
    }

    const target = new URL(resolvePortalUrl("admin"));
    const params = new URLSearchParams();
    switch (destination.kind) {
      case "order":
        params.set("section", "orders");
        params.set("orderNumber", destination.orderNumber);
        break;
      case "buyer":
        params.set("section", "buyers");
        params.set("buyerId", String(destination.buyerId));
        break;
      case "claim":
        params.set("section", "orders");
        params.set("claimId", String(destination.claimId));
        break;
      case "product":
        params.set("section", "catalog");
        params.set("productId", String(destination.productId));
        break;
      case "productImage":
        params.set("section", "catalog");
        params.set("productId", String(destination.productId));
        if (destination.imageId) params.set("reviewImageId", String(destination.imageId));
        break;
      case "mediaAsset":
        params.set("section", "media");
        params.set("mediaAssetId", String(destination.assetId));
        break;
      case "orders":
        params.set("section", "orders");
        break;
      case "buyers":
        params.set("section", "buyers");
        break;
    }
    const query = params.toString();
    const url = `${target.origin}${target.pathname}${query ? `?${query}` : ""}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };
  const navigation: Array<[Section, typeof Activity, string]> = [
    ["overview", Activity, t("overview")],
    ["users", Users, t("allUsers")],
    ["access-roles", ShieldCheck, "Access roles"],
    ["account-security", LockKeyhole, "My account security"],
    ["mcp-access", KeyRound, "MCP access"],
    ["orders", ShoppingCart, t("orders")],
    ["database", Database, t("databaseOperations")],
    ["logs", ScrollText, t("liveLogs")],
    ["audit", ShieldAlert, t("auditLogs")],
    ["enhancement", ImagePlus, t("imageEnhancement")],
    ["communications", MessagesSquare, t("communicationUsage")],
    ["settings", Settings, t("systemSettings")],
    ["health", ClipboardList, t("systemHealth")],
    ["recovery", Archive, t("backupRecovery")],
    ["feedback", MessagesSquare, t("feedback")],
  ];

  return (
    <div className="min-h-dvh bg-surface-subtle text-ink">
      <a
        href="#super-admin-main"
        className="sr-only focus-visible:not-sr-only focus-visible:fixed focus-visible:left-4 focus-visible:top-4 focus-visible:z-[100] focus-visible:rounded-lg focus-visible:bg-brand-black focus-visible:px-4 focus-visible:py-3 focus-visible:text-sm focus-visible:font-bold focus-visible:text-white focus-visible:shadow-lg"
      >
        {t("skipToContent")}
      </a>
      <header className="relative h-[76px] px-[clamp(12px,3vw,44px)] flex items-center justify-between gap-2 sm:gap-3 border-b border-border bg-white sticky top-0 z-25">
        <SuperAdminNavTrigger
          mobileNavOpen={mobileNavOpen}
          triggerRef={navTriggerRef}
          onToggle={() => setMobileNavOpen((value) => !value)}
        />
        <a
          href="/"
          aria-label={t("superAdminPortal")}
          className="flex min-w-0 items-center gap-3 text-ink no-underline"
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-border bg-white p-1.5 shadow-xs">
            <BrandLogo />
          </span>
          <span className="hidden min-w-0 sm:grid">
            <strong className="truncate font-display text-xs font-extrabold tracking-[0.08em]">
              ALPHA TRADE CENTRE
            </strong>
            <small className="truncate text-[10px] font-extrabold uppercase tracking-[0.14em] text-ink-muted">
              {t("superAdminPortal")}
            </small>
          </span>
          <span className="max-w-[58px] text-[10px] font-extrabold leading-tight text-ink sm:hidden">
            Super Admin
          </span>
        </a>
        <div className="ml-auto flex items-center gap-1.5 sm:gap-[18px]">
          <span className="flex min-h-8 items-center gap-1 rounded-full bg-success-soft px-1.5 py-1 text-[9px] font-extrabold text-success-text sm:gap-[7px] sm:px-2.5 sm:text-[11px]">
            <ShieldCheck size={15} aria-hidden="true" />
            <span className="sm:hidden">Elevated</span>
            <span className="hidden sm:inline">{t("elevatedSession")}</span>
          </span>
          <button
            ref={notificationTriggerRef}
            type="button"
            aria-label={
              typeof notificationUnreadCount === "number" && notificationUnreadCount > 0
                ? t("notificationsWithCount", { count: notificationUnreadCount })
                : t("notifications")
            }
            aria-controls={notificationMenuId(user.id)}
            aria-expanded={notificationsOpen}
            onClick={() => setNotificationsOpen((value) => !value)}
            className="relative inline-flex size-11 items-center justify-center rounded-lg border border-border bg-white text-ink-muted hover:text-brand hover:border-brand/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
          >
            <Bell size={17} aria-hidden="true" />
            {typeof notificationUnreadCount === "number" && notificationUnreadCount > 0 && (
              <span
                aria-hidden="true"
                className="absolute -right-1 -top-1 min-w-[18px] rounded-full bg-brand px-1 text-center text-[10px] font-extrabold leading-[18px] text-white shadow-xs ring-2 ring-white"
              >
                {notificationUnreadCount > 9 ? "9+" : notificationUnreadCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              if (!securityDirty || window.confirm("Discard unsaved access changes and sign out?"))
                void logout();
            }}
            className="min-h-11 border-0 bg-transparent px-2 text-slate-500 flex items-center gap-1.5 text-xs font-bold hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
          >
            <LogOut size={16} aria-hidden="true" />
            {t("logout")}
          </button>
        </div>
        {notificationsOpen && (
          <Suspense fallback={null}>
            <NotificationMenu
              user={user}
              onClose={() => setNotificationsOpen(false)}
              onNavigate={handleNotificationNavigate}
              triggerRef={notificationTriggerRef}
              surface="super_admin"
            />
          </Suspense>
        )}
      </header>
      <NotificationIntentPrompt
        user={user}
        surface="super_admin"
        onContinue={handleNotificationNavigate}
      />
      <div
        className={`min-h-[calc(100dvh-76px)] grid transition-[grid-template-columns] duration-220 ease-out grid-cols-1 ${sidebarCollapsed ? "md:grid-cols-[76px_minmax(0,1fr)]" : "md:grid-cols-[252px_minmax(0,1fr)]"}`}
      >
        <SuperAdminNavigation
          section={section}
          onOpenAs={setOpenAsPortal}
          navigation={navigation}
          baseDomain={window.location.hostname.replace(/^superadmin\./, "")}
          mobileNavOpen={mobileNavOpen}
          onClose={() => setMobileNavOpen(false)}
          triggerRef={navTriggerRef}
          onNavigate={(value) => isSection(value) && navigate(value)}
          onPrefetch={(value) => {
            if (isSection(value)) void sectionPreload[value]?.();
          }}
          collapsed={sidebarCollapsed}
          onToggleCollapsed={() =>
            setSidebarCollapsed((value) => {
              const next = !value;
              window.localStorage.setItem("atc.superadmin.sidebarCollapsed", next ? "1" : "0");
              return next;
            })
          }
        />
        <main
          id="super-admin-main"
          className="min-w-0 w-full max-w-[1600px] justify-self-center px-[clamp(16px,4vw,64px)] py-[clamp(28px,4vw,42px)] pb-[72px]"
          tabIndex={-1}
        >
          <Suspense
            fallback={
              <div
                className="min-h-48 grid place-items-center text-sm font-semibold text-ink-muted"
                role="status"
                aria-live="polite"
                aria-busy="true"
              >
                {t("loadingPortal")}
              </div>
            }
          >
            {section !== "overview" && (
              <div className="mb-[26px] flex items-end justify-between gap-4">
                <div>
                  <span className="mb-2.5 block text-[11px] font-extrabold uppercase tracking-[0.14em] text-brand-dark">
                    {t("superAdminPortal")}
                  </span>
                  <h1 className="mt-[7px] mb-[5px] font-display text-[clamp(28px,3vw,38px)] font-extrabold leading-[1.1] tracking-[-0.03em]">
                    {navigation.find((item) => item[0] === section)?.[2]}
                  </h1>
                  <p className="m-0 text-[13px] text-ink-muted">{t("secureOpsDesc")}</p>
                </div>
                <IconButton
                  pending={loading}
                  pendingLabel={t("refreshing")}
                  label={t("refreshData")}
                  icon={<RefreshCw size={18} />}
                  onClick={requestRefresh}
                />
              </div>
            )}
            {(error || queryError) && (
              <div
                className="m-0 mb-5 px-4 py-3.5 rounded-xl border border-error/20 bg-error-soft text-error-text flex items-center justify-between gap-4"
                role="alert"
              >
                {error || queryError}
              </div>
            )}
            {section === "overview" && (
              <CockpitOverview
                onStepUpRequired={onStepUpRequired}
                onNavigate={(_destination, href) => {
                  const target = new URL(href, window.location.origin);
                  requestNavigation(new URLSearchParams(target.search), false);
                }}
              />
            )}
            {securityWarning && (
              <p
                role="alert"
                className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950"
              >
                {t(securityWarning)}
              </p>
            )}
            {cleanupPending && (
              <p
                role="status"
                className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950"
              >
                {t("sessionCleanupPending")}
              </p>
            )}
            {section === "access-roles" && (
              <AccessRolesSection onDirtyChange={updateSecurityDirty} />
            )}
            {section === "account-security" && <AccountSecurityPanel />}
            {section === "mcp-access" && <McpAccessPanel onStepUpRequired={onStepUpRequired} />}
            {section === "users" && (
              <>
                <section className="overflow-hidden rounded-xl border border-border bg-white shadow-sm">
                  <form
                    className="flex flex-wrap items-center gap-2.5 p-4 border-b border-border"
                    onSubmit={(event) => {
                      event.preventDefault();
                      updateRouteParams({ userPage: 1 });
                      void load();
                    }}
                  >
                    <label className="flex min-h-11 items-center gap-2.5 min-w-[280px] max-w-[470px] flex-1 px-3 rounded-lg border border-border text-ink-muted focus-within:border-brand focus-within:shadow-[0_0_0_3px_rgba(237,28,36,.12)]">
                      <Search size={16} aria-hidden="true" />
                      <input
                        name="user-search"
                        autoComplete="off"
                        aria-label={t("searchUsers")}
                        value={userFilters.search}
                        onChange={(event) =>
                          updateRouteParams({ userSearch: event.target.value, userPage: 1 })
                        }
                        placeholder={`${t("searchUsers")}…`}
                        className="w-full border-0 outline-none bg-transparent text-ink text-[13px]"
                      />
                    </label>
                    <select
                      name="user-role-filter"
                      autoComplete="off"
                      aria-label={t("role")}
                      value={userFilters.role}
                      onChange={(event) =>
                        updateRouteParams({ userRole: event.target.value, userPage: 1 })
                      }
                      className="min-h-11 border border-border rounded-lg px-3 bg-white text-ink focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/20"
                    >
                      <option value="">{t("role")}</option>
                      <option value="buyer">{t("buyer")}</option>
                      <option value="admin">{t("administrator")}</option>
                      <option value="catalog_staff">{t("catalogStaff")}</option>
                      <option value="super_admin">{t("superAdminPortal")}</option>
                    </select>
                    <select
                      name="user-status-filter"
                      autoComplete="off"
                      aria-label={t("status")}
                      value={userFilters.status}
                      onChange={(event) =>
                        updateRouteParams({ userStatus: event.target.value, userPage: 1 })
                      }
                      className="min-h-11 border border-border rounded-lg px-3 bg-white text-ink focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/20"
                    >
                      <option value="">{t("allStatuses")}</option>
                      <option value="active">{t("active")}</option>
                      <option value="email_unverified">{t("pending")}</option>
                      <option value="pending">{t("pending")}</option>
                      <option value="pending_approval">{t("pending")}</option>
                      <option value="rejected">{t("rejected")}</option>
                      <option value="suspended">{t("suspended")}</option>
                      <option value="disabled">{t("disabled")}</option>
                    </select>
                    <button
                      type="submit"
                      className="border border-border bg-white rounded-lg px-3 flex items-center gap-1.5 text-ink-muted text-xs font-bold min-h-11 hover:border-border-dark hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                    >
                      <Search size={15} aria-hidden="true" />
                      {t("searchUsers")}
                    </button>
                  </form>
                  {selected.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2.5 p-4 border-b border-border">
                      <b className="text-xs">
                        {selected.length} {t("selectedUsers")}
                      </b>
                      {bulkStatusTargets.map((status) => (
                        <button
                          key={status}
                          disabled={
                            selectedUsers.length !== selected.length ||
                            selectedUsers.some((row) => !row.access_version)
                          }
                          onClick={() =>
                            setAction({
                              title: t("bulkUpdate"),
                              confirmation: `UPDATE ${selected.length} USERS`,
                              versioned: { kind: "bulk", ids: [...selected], value: status },
                              run: (input) =>
                                api.bulkStatusChange(
                                  selected,
                                  status,
                                  input,
                                  Object.fromEntries(
                                    selectedUsers.map((row) => [
                                      String(row.id),
                                      row.access_version!,
                                    ]),
                                  ),
                                ),
                            })
                          }
                          className="min-h-11 px-2.5 rounded-lg border border-border bg-white text-ink-muted text-xs font-extrabold hover:border-border-dark hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 flex items-center gap-1.5"
                        >
                          {status === "active" ? (
                            <CircleCheck size={15} aria-hidden="true" />
                          ) : status === "suspended" ? (
                            <Ban size={15} aria-hidden="true" />
                          ) : (
                            <Archive size={15} aria-hidden="true" />
                          )}
                          {status === "active"
                            ? t("active")
                            : status === "suspended"
                              ? t("suspended")
                              : status === "rejected"
                                ? t("rejected")
                                : t("disabled")}
                        </button>
                      ))}
                    </div>
                  )}
                  <ResponsiveTable
                    rows={queryDenied ? [] : users}
                    getRowKey={(row) => row.auth_user_id}
                    loading={loading}
                    loadingLabel={t("loadingUsers")}
                    empty={usersQuery.isSuccess ? <span>{t("noUsersMatch")}</span> : null}
                    columns={[
                      {
                        key: "select",
                        label: "",
                        render: (row) =>
                          row.id ? (
                            <input
                              aria-label={`Select ${row.email || row.name}`}
                              type="checkbox"
                              disabled={!row.access_version}
                              checked={selected.includes(row.id)}
                              onChange={(event) =>
                                setSelected((current) =>
                                  event.target.checked
                                    ? [...current, row.id!]
                                    : current.filter((id) => id !== row.id),
                                )
                              }
                            />
                          ) : null,
                      },
                      {
                        key: "identity",
                        label: t("contact"),
                        render: (row) => (
                          <div className="min-w-0 max-w-[280px]">
                            <b className="block truncate">{row.name || row.email}</b>
                            <small className="block truncate">{row.email}</small>
                            <small className="block truncate">
                              {row.email_verified ? t("emailVerified") : t("emailUnverified")} ·{" "}
                              {row.active_session_count == null
                                ? t("securityUnavailable")
                                : `${row.active_session_count} ${t("sessionsLabel")}`}
                            </small>
                            <small className="block">
                              {row.verification_method === "email_otp"
                                ? "Email OTP login"
                                : row.verification_method === "buyer_login"
                                  ? "Buyer login"
                                  : "Verification method unavailable"}
                              {row.sessions_as_of
                                ? ` · As of ${formatDateTime(row.sessions_as_of)}`
                                : ""}
                            </small>
                            {row.status_reason && (
                              <small className="block text-error">{row.status_reason}</small>
                            )}
                          </div>
                        ),
                      },
                      {
                        key: "role",
                        label: t("role"),
                        render: (row) =>
                          row.role === "super_admin"
                            ? t("superAdminPortal")
                            : row.role === "admin"
                              ? t("administrator")
                              : row.role === "catalog_staff"
                                ? t("catalogStaff")
                                : t("buyer"),
                      },
                      {
                        key: "status",
                        label: t("status"),
                        render: (row) =>
                          row.status === "active"
                            ? t("active")
                            : row.status === "suspended"
                              ? t("suspended")
                              : row.status === "disabled"
                                ? t("disabled")
                                : row.status === "rejected"
                                  ? t("rejected")
                                  : row.status === "pending" ||
                                      row.status === "pending_approval" ||
                                      row.status === "email_unverified"
                                    ? t("pending")
                                    : row.status,
                      },
                      {
                        key: "mfa",
                        label: "Legacy TOTP enrollment",
                        render: (row) => (row.mfa_enabled ? t("enabled") : t("notEnrolled")),
                      },
                      {
                        key: "actions",
                        label: t("actions"),
                        render: (row) =>
                          row.id ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                className="min-h-11 rounded-lg border border-border px-3 font-bold"
                                onClick={() => updateRouteParams({ securityUserId: row.id! })}
                              >
                                User details
                              </button>
                              {allowedUserStatusTargets(row).map((status) => (
                                <button
                                  key={status}
                                  disabled={!row.access_version}
                                  onClick={() =>
                                    setAction({
                                      title: `${t("status")}: ${status}`,
                                      confirmation: userConfirmation(row),
                                      versioned: { kind: "status", id: row.id!, value: status },
                                      run: (input) =>
                                        api.statusChange(
                                          row.id!,
                                          status,
                                          input,
                                          row.access_version!,
                                        ),
                                    })
                                  }
                                  type="button"
                                  className="min-h-11 px-2.5 rounded-md border border-border bg-white text-ink-muted text-[11px] font-extrabold hover:border-border-dark hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 flex items-center gap-1"
                                >
                                  {status === "active" ? (
                                    <CircleCheck size={15} aria-hidden="true" />
                                  ) : status === "suspended" ? (
                                    <Ban size={15} aria-hidden="true" />
                                  ) : (
                                    <Archive size={15} aria-hidden="true" />
                                  )}
                                  {status === "active"
                                    ? t("active")
                                    : status === "suspended"
                                      ? t("suspended")
                                      : status === "rejected"
                                        ? t("rejected")
                                        : t("disabled")}
                                </button>
                              ))}
                              {row.role === "admin" && (
                                <button
                                  type="button"
                                  disabled={!row.access_version}
                                  onClick={() =>
                                    setAction({
                                      title: t("promoteSuperAdmin"),
                                      confirmation: userConfirmation(row),
                                      versioned: {
                                        kind: "role",
                                        id: row.id!,
                                        value: "super_admin",
                                      },
                                      run: (input) =>
                                        api.roleChange(
                                          row.id!,
                                          "super_admin",
                                          input,
                                          row.access_version!,
                                        ),
                                    })
                                  }
                                  className="min-h-11 px-2.5 rounded-md border border-border bg-white text-ink-muted text-[11px] font-extrabold hover:border-border-dark hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 flex items-center gap-1"
                                >
                                  <ShieldPlus size={15} aria-hidden="true" />
                                  {t("promoteSuperAdmin")}
                                </button>
                              )}
                              {row.role === "super_admin" && (
                                <button
                                  type="button"
                                  disabled={!row.access_version}
                                  onClick={() =>
                                    setAction({
                                      title: t("demoteAdmin"),
                                      confirmation: userConfirmation(row),
                                      versioned: { kind: "role", id: row.id!, value: "admin" },
                                      run: (input) =>
                                        api.roleChange(
                                          row.id!,
                                          "admin",
                                          input,
                                          row.access_version!,
                                        ),
                                    })
                                  }
                                  className="min-h-11 px-2.5 rounded-md border border-border bg-white text-ink-muted text-[11px] font-extrabold hover:border-border-dark hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 flex items-center gap-1"
                                >
                                  <ShieldMinus size={15} aria-hidden="true" />
                                  {t("demoteAdmin")}
                                </button>
                              )}
                              <button
                                disabled={uncertainResetTargets.includes(row.id!)}
                                onClick={() =>
                                  setAction({
                                    title: t("resetMfa"),
                                    securityTargetId: row.id!,
                                    confirmation: userConfirmation(row),
                                    run: (input) => api.mfaReset(row.id!, input),
                                  })
                                }
                                type="button"
                                className="min-h-11 px-2.5 rounded-md border border-border bg-white text-ink-muted text-[11px] font-extrabold hover:border-border-dark hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 flex items-center gap-1"
                              >
                                <ShieldOff size={15} aria-hidden="true" />
                                {t("resetMfa")}
                              </button>
                              <button
                                disabled={uncertainResetTargets.includes(row.id!)}
                                onClick={() =>
                                  setAction({
                                    title: t("resetPassword"),
                                    securityTargetId: row.id!,
                                    confirmation: userConfirmation(row),
                                    run: (input) => api.passwordReset(row.id!, input),
                                  })
                                }
                                type="button"
                                className="min-h-11 px-2.5 rounded-md border border-border bg-white text-ink-muted text-[11px] font-extrabold hover:border-border-dark hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 flex items-center gap-1"
                              >
                                <KeyRound size={15} aria-hidden="true" />
                                {t("resetPassword")}
                              </button>
                            </div>
                          ) : (
                            <span>{t("securityNoProfile")}</span>
                          ),
                      },
                    ]}
                  />
                </section>
                <Pagination
                  page={userPage}
                  pageSize={10}
                  totalCount={userTotal}
                  onPageChange={(value) => updateRouteParams({ userPage: value })}
                  disabled={loading}
                />
              </>
            )}
            {section === "orders" && (
              <>
                <section className="overflow-hidden rounded-xl border border-border bg-white shadow-sm">
                  <form
                    className="flex flex-wrap items-center gap-2.5 p-4 border-b border-border"
                    onSubmit={(event) => {
                      event.preventDefault();
                      updateRouteParams({ orderPage: 1 });
                      void load();
                    }}
                  >
                    <input
                      name="order-search"
                      autoComplete="off"
                      aria-label={t("searchOrders")}
                      value={orderFilters.search}
                      onChange={(event) =>
                        updateRouteParams({ orderSearch: event.target.value, orderPage: 1 })
                      }
                      placeholder={`${t("searchOrders")}…`}
                      className="min-h-11 flex-1 min-w-[280px] max-w-[470px] px-3 rounded-lg border border-border text-ink text-[13px] focus-visible:border-brand focus-visible:shadow-[0_0_0_3px_rgba(237,28,36,.12)] focus-visible:outline-none"
                    />
                    <select
                      name="order-decision-filter"
                      autoComplete="off"
                      aria-label={t("status")}
                      value={orderFilters.decision}
                      onChange={(event) =>
                        updateRouteParams({ orderDecision: event.target.value, orderPage: 1 })
                      }
                      className="min-h-11 border border-border rounded-lg px-3 bg-white text-ink focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/20"
                    >
                      <option value="">{t("allStatuses")}</option>
                      {(
                        [
                          "submitted",
                          "approved",
                          "rejected",
                          "processing",
                          "dispatched",
                          "delivered",
                          "cancelled",
                        ] as api.OrderStatus[]
                      ).map((status) => (
                        <option key={status} value={status}>
                          {localizeStatus(status, language)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="submit"
                      className="border border-border bg-white rounded-lg px-3 flex items-center gap-1.5 text-ink-muted text-xs font-bold min-h-11 hover:border-border-dark hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                    >
                      <Search size={15} aria-hidden="true" />
                      {t("searchOrders")}
                    </button>
                  </form>
                  <ResponsiveTable
                    rows={queryDenied ? [] : orders}
                    getRowKey={(row) => row.id}
                    loading={loading}
                    loadingLabel={t("loadingOrders")}
                    empty={ordersQuery.isSuccess ? <span>{t("noOrders")}</span> : null}
                    columns={[
                      {
                        key: "order",
                        label: t("order"),
                        render: (row) => (
                          <div className="min-w-0 max-w-[280px]">
                            <b className="block truncate">{row.order_number}</b>
                            <small className="block truncate">{row.business}</small>
                          </div>
                        ),
                      },
                      {
                        key: "status",
                        label: t("status"),
                        render: (row) => localizeStatus(row.status, language),
                      },
                      {
                        key: "impact",
                        label: t("orderOverride"),
                        render: (row) =>
                          row.impact ? (
                            <small>
                              {t("inventoryImpact", {
                                impact: row.impact.inventory,
                              })}{" "}
                              · Invoice: {row.impact.invoice.replaceAll("_", " ")}·{" "}
                              {t("buyerNotification")} · {t("emailOutbox")} · SMS outbox
                            </small>
                          ) : (
                            <small className="text-ink-subtle">{t("notAvailable")}</small>
                          ),
                      },
                      {
                        key: "action",
                        label: t("actions"),
                        render: (row) =>
                          row.impact ? (
                            <button
                              type="button"
                              onClick={() =>
                                setAction({
                                  title: t("orderOverride"),
                                  confirmation: row.order_number,
                                  run: (input) =>
                                    api.overrideOrder(
                                      row.id,
                                      row.status === "approved" ? "rejected" : "approved",
                                      input,
                                    ),
                                })
                              }
                              className="min-h-11 px-2.5 rounded-md border border-border bg-white text-ink-muted text-[11px] font-extrabold hover:border-border-dark hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 flex items-center gap-1"
                            >
                              <RotateCcw size={15} aria-hidden="true" />
                              {t("orderOverride")}
                            </button>
                          ) : (
                            <small className="text-ink-subtle">{t("notAvailable")}</small>
                          ),
                      },
                    ]}
                  />
                </section>
                <Pagination
                  page={orderPage}
                  pageSize={10}
                  totalCount={orderTotal}
                  onPageChange={(value) => updateRouteParams({ orderPage: value })}
                  disabled={loading}
                />
              </>
            )}
            {section === "database" && (
              <DatabasePanel
                baseDomain={window.location.hostname.replace(/^superadmin\./, "")}
                onNavigate={(value) => navigate(value)}
              />
            )}
            {section === "logs" && <LogsPanel />}
            {section === "audit" && (
              <>
                <section className="overflow-hidden rounded-xl border border-border bg-white shadow-sm">
                  <form
                    className="flex flex-wrap items-center gap-2.5 p-4 border-b border-border"
                    onSubmit={(event) => {
                      event.preventDefault();
                      updateRouteParams({ auditPage: 1 });
                      void load();
                    }}
                  >
                    <select
                      name="audit-source-filter"
                      autoComplete="off"
                      aria-label={t("source")}
                      value={auditFilters.source}
                      onChange={(event) =>
                        updateRouteParams({ auditSource: event.target.value, auditPage: 1 })
                      }
                      className="min-h-11 border border-border rounded-lg px-3 bg-white text-ink focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/20"
                    >
                      <option value="">{t("allSources")}</option>
                      <option value="business">{t("businessAudit")}</option>
                      <option value="auth">{t("authAudit")}</option>
                    </select>
                    <input
                      name="audit-event-type"
                      autoComplete="off"
                      aria-label={t("eventType")}
                      value={auditFilters.event_type}
                      onChange={(event) =>
                        updateRouteParams({ auditEventType: event.target.value, auditPage: 1 })
                      }
                      placeholder={`${t("eventType")}…`}
                      className="min-h-11 px-3 rounded-lg border border-border text-ink text-[13px] focus-visible:border-brand focus-visible:shadow-[0_0_0_3px_rgba(237,28,36,.12)] focus-visible:outline-none"
                    />
                    <input
                      name="audit-actor"
                      autoComplete="off"
                      aria-label={t("actorId")}
                      value={auditFilters.actor}
                      onChange={(event) =>
                        updateRouteParams({ auditActor: event.target.value, auditPage: 1 })
                      }
                      placeholder={`${t("actorId")}…`}
                      className="min-h-11 px-3 rounded-lg border border-border text-ink text-[13px] focus-visible:border-brand focus-visible:shadow-[0_0_0_3px_rgba(237,28,36,.12)] focus-visible:outline-none"
                    />
                    <input
                      name="audit-target"
                      autoComplete="off"
                      aria-label={t("target")}
                      value={auditFilters.target}
                      onChange={(event) =>
                        updateRouteParams({ auditTarget: event.target.value, auditPage: 1 })
                      }
                      placeholder={`${t("target")}…`}
                      className="min-h-11 px-3 rounded-lg border border-border text-ink text-[13px] focus-visible:border-brand focus-visible:shadow-[0_0_0_3px_rgba(237,28,36,.12)] focus-visible:outline-none"
                    />
                    <input
                      name="audit-date-from"
                      autoComplete="off"
                      aria-label={t("fromDate")}
                      type="datetime-local"
                      value={auditFilters.date_from}
                      onChange={(event) =>
                        updateRouteParams({ auditFrom: event.target.value, auditPage: 1 })
                      }
                      className="min-h-11 px-3 rounded-lg border border-border text-ink text-[13px] focus-visible:border-brand focus-visible:shadow-[0_0_0_3px_rgba(237,28,36,.12)] focus-visible:outline-none"
                    />
                    <input
                      name="audit-date-to"
                      autoComplete="off"
                      aria-label={t("toDate")}
                      type="datetime-local"
                      value={auditFilters.date_to}
                      onChange={(event) =>
                        updateRouteParams({ auditTo: event.target.value, auditPage: 1 })
                      }
                      className="min-h-11 px-3 rounded-lg border border-border bg-white text-ink text-[13px] focus-visible:border-brand focus-visible:shadow-[0_0_0_3px_rgba(237,28,36,.12)] focus-visible:outline-none"
                    />
                    <button
                      type="submit"
                      className="border border-border bg-white rounded-lg px-3 flex items-center gap-1.5 text-ink-muted text-xs font-bold min-h-11 hover:border-border-dark hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                    >
                      <SlidersHorizontal size={15} aria-hidden="true" />
                      {t("filters")}
                    </button>
                    <button
                      type="button"
                      onClick={() => void runAuditExport("csv")}
                      className="border border-border bg-white rounded-lg px-3 flex items-center gap-1.5 text-ink-muted text-xs font-bold min-h-11 hover:border-border-dark hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                    >
                      <Download size={15} aria-hidden="true" />
                      {t("exportCsv")}
                    </button>
                    <button
                      type="button"
                      onClick={() => void runAuditExport("json")}
                      className="border border-border bg-white rounded-lg px-3 flex items-center gap-1.5 text-ink-muted text-xs font-bold min-h-11 hover:border-border-dark hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                    >
                      <Download size={15} aria-hidden="true" />
                      {t("exportJson")}
                    </button>
                  </form>
                  {auditExportError && (
                    <p role="alert" className="px-4 pt-3 text-sm text-red-700">
                      {auditExportError}
                    </p>
                  )}
                  <ResponsiveTable
                    rows={queryDenied ? [] : audits}
                    getRowKey={(row, index) => `${row.event_type}-${row.created_at}-${index}`}
                    loading={loading}
                    loadingLabel={t("loadingPortal")}
                    empty={auditQuery.isSuccess ? <span>{t("noOrderUpdates")}</span> : null}
                    columns={[
                      {
                        key: "date",
                        label: t("date"),
                        render: (row) =>
                          row.created_at ? (
                            <time dateTime={row.created_at}>{formatDateTime(row.created_at)}</time>
                          ) : (
                            ""
                          ),
                      },
                      {
                        key: "event",
                        label: t("eventType"),
                        render: (row) => row.event_type,
                      },
                      {
                        key: "source",
                        label: t("source"),
                        render: (row) => row.source,
                      },
                      {
                        key: "outcome",
                        label: t("outcome"),
                        render: (row) => row.outcome || "—",
                      },
                      {
                        key: "reason",
                        label: t("superAdminReason"),
                        render: (row) => row.reason || "—",
                      },
                    ]}
                  />
                </section>
                <Pagination
                  page={auditPage}
                  pageSize={10}
                  totalCount={auditTotal}
                  onPageChange={(value) => updateRouteParams({ auditPage: value })}
                  disabled={loading}
                />
              </>
            )}
            {section === "settings" && settingsReady && !queryDenied && (
              <form
                className="grid gap-0 max-w-[700px] p-0 rounded-xl border border-border bg-white overflow-hidden"
                onSubmit={(event) => {
                  event.preventDefault();
                  setAction({
                    title: t("saveSettings"),
                    confirmation: "APPLY SETTINGS",
                    validationMessage: settingsValidationMessage,
                    run: async (input) => {
                      await api.saveSettings(editableSettings(settings), input);
                      setSettingsDirty(false);
                    },
                  });
                }}
              >
                {["buyer_maintenance_mode", "enable_inventory", "outbox_flush_enabled"].map(
                  (key) => (
                    <label
                      key={key}
                      className="flex items-start gap-3.5 px-[22px] py-[17px] border-b border-border-subtle"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(settings[key])}
                        onChange={(event) => {
                          setSettingsDirty(true);
                          setSettings((current) => ({
                            ...current,
                            [key]: event.target.checked,
                          }));
                        }}
                        className="size-[18px] mt-[1px] accent-brand"
                      />
                      <span className="grid gap-[3px]">
                        <b className="text-[13px]">
                          {t(
                            key === "buyer_maintenance_mode"
                              ? "runtimeBuyerMaintenance"
                              : key === "enable_inventory"
                                ? "inventoryEnforcement"
                                : "outboxDelivery",
                          )}
                        </b>
                      </span>
                    </label>
                  ),
                )}
                <div className="grid gap-2 border-b border-border-subtle px-[22px] py-[17px]">
                  <label htmlFor="order-webhook-receiver" className="text-[13px] font-bold">
                    Order webhook receiver URL
                  </label>
                  <p id="order-webhook-help" className="m-0 text-xs leading-relaxed text-ink-muted">
                    Delivery is disabled. Save an HTTPS receiver address for future setup; this does
                    not send events or enable delivery. Do not include credentials or query
                    parameters.
                  </p>
                  <input
                    id="order-webhook-receiver"
                    type="url"
                    maxLength={2048}
                    aria-describedby="order-webhook-help"
                    value={String(settings.order_webhook_receiver_url ?? "")}
                    onChange={(event) => {
                      setSettingsDirty(true);
                      setSettings((current) => ({
                        ...current,
                        order_webhook_receiver_url: event.target.value,
                      }));
                    }}
                    className="min-h-11 rounded-lg border border-border bg-white px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                  />
                </div>
                <div className="grid gap-2 border-b border-border-subtle px-[22px] py-[17px]">
                  <label
                    htmlFor="default-image-enhancement-model"
                    className="text-[13px] font-bold"
                  >
                    Default image enhancement model
                  </label>
                  <p className="m-0 text-xs leading-relaxed text-ink-muted">
                    Newly queued jobs use this model. Existing queued jobs keep the model selected
                    when they were created.
                  </p>
                  <select
                    id="default-image-enhancement-model"
                    name="default-image-enhancement-model"
                    value={String(settings.image_enhancement_model ?? "")}
                    onChange={(event) => {
                      setSettingsDirty(true);
                      setSettings((current) => ({
                        ...current,
                        image_enhancement_model: event.target.value,
                      }));
                    }}
                    className="min-h-11 rounded-lg border border-border bg-white px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                  >
                    {(
                      (settings.image_enhancement_providers as ImageProviderOption[] | undefined) ??
                      []
                    ).map((provider) => (
                      <optgroup
                        key={provider.id}
                        label={`${provider.label}${provider.configured ? "" : " — not configured"}`}
                      >
                        {provider.models.map((model) => (
                          <option key={model.id} value={model.id} disabled={!provider.configured}>
                            {model.label}
                            {provider.requestIntervalSeconds
                              ? ` — 1 request / ${provider.requestIntervalSeconds}s`
                              : provider.supportsBatch
                                ? " — Batch supported"
                                : ""}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <span className="text-[11px] text-ink-muted" role="status">
                    Provider credentials remain deployment secrets and are never returned to this
                    portal.
                  </span>
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-2 min-h-11 px-3.5 rounded-lg border border-brand bg-brand text-white text-xs font-extrabold hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 w-max m-[18px_22px]"
                >
                  <Save size={16} aria-hidden="true" />
                  {t("saveSettings")}
                </button>
              </form>
            )}
            {section === "settings" && settingsReady && !queryDenied && (
              <>
                <FacebookPageSettings key={"fb-" + user.id} onStepUpRequired={onStepUpRequired} />
                <WhatsAppSettingsPanel key={user.id} onStepUpRequired={onStepUpRequired} />
              </>
            )}
            {section === "settings" && !settingsReady && !queryDenied && (
              <p role="status" aria-live="polite" className="mb-5 text-sm text-ink-muted">
                {settingsQuery.isFetching
                  ? "Loading system settings…"
                  : settingsQuery.isSuccess
                    ? "System settings are incomplete. Refresh data before editing."
                    : "System settings are unavailable. Refresh data to try again."}
              </p>
            )}
            {section === "enhancement" && (
              <section className="overflow-hidden rounded-xl border border-border bg-white shadow-sm p-[22px]">
                <h2 className="m-0 mb-[5px] font-display font-extrabold text-lg">
                  {t("imageEnhancementControl")}
                </h2>
                <p className="m-0 text-ink-muted text-xs">{t("imageEnhancementControlDesc")}</p>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 my-5">
                  <article className="p-4 rounded-xl border border-border bg-surface-subtle">
                    <span className="block text-ink-muted text-[11px] font-bold">
                      {t("enhancementQueued")}
                    </span>
                    <strong className="block mt-2 font-display font-extrabold text-2xl leading-none tabular-nums">
                      {displayedSystem?.imageEnhancement.queued ?? "—"}
                    </strong>
                  </article>
                  <article className="p-4 rounded-xl border border-border bg-surface-subtle">
                    <span className="block text-ink-muted text-[11px] font-bold">
                      {t("enhancementProcessing")}
                    </span>
                    <strong className="block mt-2 font-display font-extrabold text-2xl leading-none tabular-nums">
                      {displayedSystem?.imageEnhancement.processing ?? "—"}
                    </strong>
                  </article>
                  <article className="p-4 rounded-xl border border-border bg-surface-subtle">
                    <span className="block text-ink-muted text-[11px] font-bold">
                      {t("enhancementFailed")}
                    </span>
                    <strong className="block mt-2 font-display font-extrabold text-2xl leading-none tabular-nums">
                      {displayedSystem?.imageEnhancement.failed ?? "—"}
                    </strong>
                  </article>
                </div>
                <button
                  type="button"
                  onClick={() => setReprocessDialogOpen(true)}
                  className="inline-flex items-center justify-center gap-2 min-h-11 px-3.5 rounded-lg border border-brand bg-brand text-white text-xs font-extrabold hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                >
                  <RefreshCw size={15} aria-hidden="true" />
                  {t("reprocessImageEnhancements")}
                </button>
              </section>
            )}
            {section === "enhancement" && <ImageEnhancementUsagePanel />}
            {section === "enhancement" && <ImageEnhancementAuditPanel />}
            {section === "communications" && (
              <>
                <CommunicationUsagePanel />
                <MailTransactionsPanel />
              </>
            )}
            {section === "recovery" && <RecoveryPanel onStepUpRequired={onStepUpRequired} />}
            {section === "feedback" && (
              <FeedbackPanel
                selectedFeedbackId={feedbackId}
                onSelectFeedback={(id) => {
                  updateRouteParams({ section: "feedback", feedbackId: id ?? undefined });
                }}
                onStepUpRequired={onStepUpRequired}
              />
            )}
            {section === "health" && (
              <section className="overflow-hidden rounded-xl border border-border bg-white shadow-sm p-[22px]">
                {displayedSystem && missingHealthChecks.length > 0 && (
                  <p
                    role="status"
                    className="mb-4 rounded-lg bg-warning-soft p-3 text-xs text-warning-text"
                  >
                    Health checks are incomplete. Not reported:{" "}
                    {missingHealthChecks.map(healthCheckLabel).join(", ")}.
                  </p>
                )}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-5">
                  {Object.entries(healthChecks).map(([key, value]) => (
                    <article
                      key={key}
                      className="p-4 rounded-xl border border-border flex items-center gap-[11px]"
                    >
                      <span
                        className={`size-2.5 rounded-full ${value === "ok" ? "bg-success shadow-[0_0_0_4px_var(--color-success-soft)]" : ["configured", "disabled", "not_configured"].includes(value) ? "bg-slate-400" : value === "unknown" ? "bg-warning" : "bg-error shadow-[0_0_0_4px_var(--color-error-soft)]"}`}
                      />
                      <div className="grid gap-[3px]">
                        <b className="text-xs capitalize">{healthCheckLabel(key)}</b>
                        <small className="text-ink-muted capitalize">
                          {healthValueLabel(value)}
                        </small>
                      </div>
                    </article>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => void healthQuery.refetch()}
                  disabled={healthQuery.isFetching}
                  className="mr-2 inline-flex items-center justify-center gap-2 min-h-11 px-3.5 rounded-lg border border-border bg-white text-xs font-extrabold hover:border-brand disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                >
                  <RefreshCw size={15} aria-hidden="true" />
                  {healthQuery.isFetching ? t("refreshing") : "Refresh health"}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setAction({
                      title: t("retryFailedMail"),
                      confirmation: "RETRY OUTBOX",
                      run: api.outboxRetry,
                    })
                  }
                  className="inline-flex items-center justify-center gap-2 min-h-11 px-3.5 rounded-lg border border-brand bg-brand text-white text-xs font-extrabold hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                >
                  <RefreshCw size={15} aria-hidden="true" />
                  {t("retryFailedMail")}
                </button>
              </section>
            )}
          </Suspense>
        </main>
      </div>
      {openAsPortal && (
        <OpenAsDialog
          targetRole={openAsPortal}
          onClose={() => setOpenAsPortal(null)}
          onStepUpRequired={onStepUpRequired}
        />
      )}
      {action && (
        <ConfirmationDialog
          action={action}
          pending={pending}
          error={actionError}
          conflict={actionConflict}
          retryBlocked={actionRetryBlocked}
          onReload={action.versioned ? reloadActionVersion : undefined}
          onClose={() => {
            if (!pending) setAction(null);
          }}
          onConfirm={runAction}
        />
      )}
      {pendingSettingsRefresh && (
        <Dialog
          kicker={t("systemSettings")}
          title={t("unsavedSettingsChanges")}
          closeLabel={t("close")}
          onClose={() => setPendingSettingsRefresh(false)}
        >
          <div className="space-y-4">
            <p className="text-sm leading-6 text-ink-muted">{t("refreshSettingsWarning")}</p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                className="min-h-11 rounded-lg border border-border bg-white px-4 text-xs font-bold hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                onClick={() => setPendingSettingsRefresh(false)}
              >
                {t("cancel")}
              </button>
              <button
                type="button"
                className="min-h-11 rounded-lg border border-error/20 bg-error-soft px-4 text-xs font-bold text-error-text hover:bg-error-soft/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-error"
                onClick={() => void discardSettingsAndRefresh()}
              >
                {t("discardAndRefresh")}
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {selectedUserId !== null && (
        <Dialog
          title="User security and access"
          closeLabel={t("close")}
          onClose={() => updateRouteParams({ securityUserId: undefined })}
        >
          {roleOptions.hasNextPage && (
            <button
              className="min-h-11 border rounded-lg px-4"
              disabled={roleOptions.isFetchingNextPage}
              onClick={() => void roleOptions.fetchNextPage()}
            >
              Load more assignable roles
            </button>
          )}
          {roleOptions.isError && (
            <p role="alert">
              Access roles could not be loaded.{" "}
              <button className="min-h-11 underline" onClick={() => void roleOptions.refetch()}>
                Retry
              </button>
            </p>
          )}
          <UserSecurityDetails
            key={selectedUserId}
            target={{ kind: "super-admin", id: selectedUserId }}
            roles={roleOptions.data?.pages.flatMap((page) => page.items) ?? []}
            canEdit
            onDirtyChange={updateSecurityDirty}
          />
        </Dialog>
      )}
      {securityBlocker.state === "blocked" && (
        <Dialog
          title="Unsaved access changes"
          closeLabel={t("close")}
          onClose={() => securityBlocker.reset()}
        >
          <p>Your draft has unsaved changes.</p>
          <div className="flex gap-3">
            <button
              className="min-h-11 border rounded-lg px-4"
              onClick={() => securityBlocker.reset()}
            >
              {t("cancel")}
            </button>
            <button
              className="min-h-11 border rounded-lg px-4"
              onClick={() => {
                updateSecurityDirty(false);
                securityBlocker.proceed();
              }}
            >
              {t("discardChanges")}
            </button>
          </div>
        </Dialog>
      )}
      {pendingNavigation && (
        <Dialog
          kicker={t("systemSettings")}
          title={t("unsavedSettingsChanges")}
          closeLabel={t("close")}
          onClose={() => setPendingNavigation(null)}
        >
          <div className="space-y-4">
            <p className="text-xs text-ink-muted">{t("unsavedSettingsChanges")}</p>
            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                className="min-h-11 rounded-lg border border-border bg-white px-4 text-xs font-bold hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                onClick={() => setPendingNavigation(null)}
              >
                {t("cancel")}
              </button>
              <button
                type="button"
                className="min-h-11 rounded-lg bg-brand px-4 text-xs font-bold text-white hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                onClick={() => {
                  const next = pendingNavigation;
                  setPendingNavigation(null);
                  setSettingsDirty(false);
                  commitNavigation(next.params, next.replace);
                }}
              >
                {t("discardChanges")}
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {reprocessDialogOpen && (
        <ReprocessImageEnhancementsDialog
          onClose={() => setReprocessDialogOpen(false)}
          onConfirm={(ids) => {
            setReprocessDialogOpen(false);
            setAction({
              title: t("reprocessImageEnhancements"),
              confirmation: `REPROCESS ${ids.length} PRODUCTS`,
              validationMessage: (cause) => {
                if (
                  cause instanceof RequestError &&
                  cause.status === 409 &&
                  cause.code === "IMAGE_DISPATCH_UNCERTAIN"
                )
                  return "No jobs were queued because an earlier provider request may already have been accepted. Review the image audit before reprocessing.";
                if (cause instanceof RequestError && cause.status === 422)
                  return "The reprocess request was rejected before queuing. Check the product IDs, reason, and confirmation.";
                return undefined;
              },
              successMessage: (result) => {
                const queued =
                  typeof result === "object" && result !== null && "queued" in result
                    ? result.queued
                    : undefined;
                if (typeof queued !== "number")
                  return "Reprocess request accepted. Check the image audit for current status.";
                if (queued === 0)
                  return "No image enhancement jobs were queued. Review their current status before reprocessing.";
                return `${queued} image enhancement ${queued === 1 ? "job" : "jobs"} queued. Processing is not complete; review the audit status.`;
              },
              blockRetryAfterUnknown: true,
              unknownOutcomeMessage:
                "We could not confirm whether reprocessing queued work. Review the image audit before starting another request. This confirmation is disabled to prevent duplicate work.",
              run: (input) => api.reprocessImageEnhancements(ids, input),
            });
          }}
        />
      )}
      {toast && <Toast message={toast} />}
    </div>
  );
}

function Portal(props: { user: User; onStepUpRequired: () => void }) {
  const inRouter = useInRouterContext();
  if (inRouter) return <PortalContent {...props} />;
  return (
    <BrowserRouter>
      <PortalContent {...props} />
    </BrowserRouter>
  );
}

export default function App() {
  const [router, setRouter] = useState<ReturnType<typeof createBrowserRouter> | null>(null);
  useEffect(() => {
    const instance = createBrowserRouter([{ path: "*", element: <AppContent /> }]);
    setRouter(instance);
    return () => instance.dispose();
  }, []);
  return router ? <RouterProvider router={router} /> : null;
}
