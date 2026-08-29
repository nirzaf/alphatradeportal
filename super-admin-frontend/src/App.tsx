import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState } from "react";
import type { SubmitEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BrowserRouter, useInRouterContext, useLocation, useSearchParams } from "react-router-dom";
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
  Mail,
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
  BrandLogo,
  Dialog,
  IconButton,
  Pagination,
  PasswordField,
  ResponsiveTable,
  Toast,
  localizeStatus,
  useLanguage,
  useToast,
} from "@alphatrade/shared";
import { NotificationMenu, RequestError } from "@alphatrade/shared/api";
import type { PortalData, User } from "@alphatrade/shared";
import {
  authClient,
  getAccessTokenClaims,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  useAuth,
} from "@alphatrade/shared/auth";
import * as api from "@/api/superAdmin";
import SuperAdminNavigation, { SuperAdminNavTrigger } from "@/components/SuperAdminNavigation";
import {
  useSuperAdminAudit,
  useSuperAdminHealth,
  useSuperAdminOrders,
  useSuperAdminSettings,
  useSuperAdminUsers,
} from "@/hooks/useSuperAdminData";

const loadDatabasePanel = () => import("@/components/DatabasePanel");
const loadLogsPanel = () => import("@/components/LogsPanel");
const loadImageEnhancementUsagePanel = () => import("@/components/ImageEnhancementUsagePanel");
const loadImageEnhancementAuditPanel = () => import("@/components/ImageEnhancementAuditPanel");
const loadCommunicationUsagePanel = () => import("@/components/CommunicationUsagePanel");
const loadMailTransactionsPanel = () => import("@/components/MailTransactionsPanel");
const loadRecoveryPanel = () => import("@/components/RecoveryPanel");
const loadFeedbackPanel = () => import("@/components/FeedbackPanel");
const loadCockpitOverview = () => import("@/components/cockpit/CockpitOverview");
const DatabasePanel = lazy(loadDatabasePanel);
const LogsPanel = lazy(loadLogsPanel);
const ImageEnhancementUsagePanel = lazy(loadImageEnhancementUsagePanel);
const ImageEnhancementAuditPanel = lazy(loadImageEnhancementAuditPanel);
const CommunicationUsagePanel = lazy(loadCommunicationUsagePanel);
const MailTransactionsPanel = lazy(loadMailTransactionsPanel);
const RecoveryPanel = lazy(loadRecoveryPanel);
const FeedbackPanel = lazy(loadFeedbackPanel);
const CockpitOverview = lazy(loadCockpitOverview);

type Section =
  | "overview"
  | "users"
  | "orders"
  | "database"
  | "logs"
  | "audit"
  | "settings"
  | "health"
  | "enhancement"
  | "communications"
  | "recovery"
  | "feedback";
const sectionPreload: Partial<Record<Section, () => Promise<unknown>>> = {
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
};
type PrivilegedAction = {
  title: string;
  confirmation: string;
  run: (input: api.Confirmation) => Promise<unknown>;
};
const sections: Section[] = [
  "overview",
  "users",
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
];
const isSection = (value: string | null): value is Section => sections.includes(value as Section);
const editableSettingKeys = new Set([
  "buyer_maintenance_mode",
  "enable_inventory",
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

type ImageProviderOption = {
  id: string;
  label: string;
  configured: boolean;
  supportsBatch: boolean;
  requestIntervalSeconds: number;
  models: Array<{ id: string; label: string }>;
};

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
  if (!auth.user) return <LoginScreen />;
  if (auth.user.role !== "super_admin" || !auth.user.email) return <Denied />;
  const claims = getAccessTokenClaims();
  const readElevationExpired =
    claims.super_admin_elevated !== true ||
    Number(claims.super_admin_elevated_until || 0) <= Date.now() / 1000;
  if (readElevationExpired || stepUpRequired)
    return <EmailOtpGate email={auth.user.email} onVerified={() => setStepUpRequired(false)} />;
  return <Portal user={auth.user} onStepUpRequired={() => setStepUpRequired(true)} />;
}

function LoginScreen() {
  const { t } = useLanguage();
  const { login } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);
  const [resetSent, setResetSent] = useState(false);

  const requestReset = async () => {
    if (!email.trim()) return setError(t("businessEmail"));
    setWorking(true);
    setError("");
    try {
      const result = await authClient.requestPasswordReset({
        email: email.trim().toLowerCase(),
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (result.error) throw new Error(result.error.message);
      setResetSent(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("otpSendFailed"));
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
                setError(cause instanceof Error ? cause.message : t("invalidCredentials"));
              } finally {
                setWorking(false);
              }
            }}
          >
            <label className="block text-sm font-bold text-ink">
              {t("businessEmail")}
              <input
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
                if (result.error) throw new Error(result.error.message);
                setMessage(t("passwordChangedSuccess"));
              } catch {
                setError(t("resetLinkInvalid"));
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

function EmailOtpGate({ email, onVerified }: { email: string; onVerified: () => void }) {
  const { t } = useLanguage();
  const { requestSuperAdminOtp, verifySuperAdminOtp, logout } = useAuth();
  const codeInputId = useId();
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [working, setWorking] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => setCooldown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const send = async () => {
    if (working || cooldown > 0) return;
    setWorking(true);
    setError("");
    try {
      await requestSuperAdminOtp();
      setSent(true);
      setCooldown(60);
    } catch (cause) {
      setCooldown(0);
      setError(cause instanceof Error ? cause.message : t("otpSendFailed"));
    } finally {
      setWorking(false);
    }
  };

  const maskedEmail = email.replace(/^(.{2}).*(@.*)$/, "$1••••$2");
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
            {sent ? t("otpSentDesc") : t("superAdminVerificationDesc")}
          </p>
          <div className="min-w-0 px-4 py-3.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center gap-3 text-slate-600">
            <Mail size={18} aria-hidden="true" className="text-slate-400 shrink-0" />
            <div className="min-w-0 grid gap-0.5">
              <small className="text-slate-500 text-[11px] font-bold">
                {t("codeDeliveryAddress")}
              </small>
              <b className="break-words text-slate-800 text-sm font-semibold">{maskedEmail}</b>
            </div>
            {sent && (
              <CircleCheck
                size={18}
                aria-label={t("codeSent")}
                className="ml-auto text-emerald-600 shrink-0"
              />
            )}
          </div>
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
                  setError(cause instanceof Error ? cause.message : t("otpInvalid"));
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
              <AsyncButton
                className="w-full min-h-[48px] rounded-xl font-bold text-sm"
                type="button"
                pending={working}
                pendingLabel={t("sendingCode")}
                onClick={() => void send()}
              >
                {t("sendVerificationCode")}
              </AsyncButton>
              {error && (
                <div
                  className="p-3 rounded-lg border border-error/20 bg-error-soft text-error-text text-xs leading-relaxed"
                  role="alert"
                >
                  {error}
                </div>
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
  const querySection = searchParams.get("section");
  const [section, setSection] = useState<Section>(
    isSection(querySection) ? querySection : "overview",
  );
  const pageFromQuery = (key: string) => Math.max(1, Number(searchParams.get(key)) || 1);
  const [userPage, setUserPage] = useState(() => pageFromQuery("userPage"));
  const [orderPage, setOrderPage] = useState(() => pageFromQuery("orderPage"));
  const [auditPage, setAuditPage] = useState(() => pageFromQuery("auditPage"));
  const [feedbackId, setFeedbackId] = useState<number | null>(() => {
    const value = Number(searchParams.get("feedbackId"));
    return Number.isInteger(value) && value > 0 ? value : null;
  });
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState<Section | null>(null);
  const [userFilters, setUserFilters] = useState({
    search: searchParams.get("userSearch") ?? "",
    role: searchParams.get("userRole") ?? "",
    status: searchParams.get("userStatus") ?? "",
  });
  const [orderFilters, setOrderFilters] = useState({
    search: searchParams.get("orderSearch") ?? "",
    decision: searchParams.get("orderDecision") ?? "",
  });
  const [auditFilters, setAuditFilters] = useState({
    source: searchParams.get("auditSource") ?? "",
    event_type: searchParams.get("auditEventType") ?? "",
    actor: searchParams.get("auditActor") ?? "",
    target: searchParams.get("auditTarget") ?? "",
    date_from: searchParams.get("auditFrom") ?? "",
    date_to: searchParams.get("auditTo") ?? "",
  });
  const [selected, setSelected] = useState<number[]>([]);
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [action, setAction] = useState<PrivilegedAction | null>(null);
  const [reprocessDialogOpen, setReprocessDialogOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [cockpitRefreshKey, setCockpitRefreshKey] = useState(0);
  const [error, setError] = useState("");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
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
  const queryError = activeQueryError
    ? activeQueryError instanceof Error
      ? activeQueryError.message
      : t("unableLoad")
    : "";
  useEffect(() => {
    const next = new URLSearchParams(searchParams);
    next.set("section", section);
    next.set("userPage", String(userPage));
    next.set("orderPage", String(orderPage));
    next.set("auditPage", String(auditPage));
    next.set("userSearch", userFilters.search);
    next.set("userRole", userFilters.role);
    next.set("userStatus", userFilters.status);
    next.set("orderSearch", orderFilters.search);
    next.set("orderDecision", orderFilters.decision);
    next.set("auditSource", auditFilters.source);
    next.set("auditEventType", auditFilters.event_type);
    next.set("auditActor", auditFilters.actor);
    next.set("auditTarget", auditFilters.target);
    next.set("auditFrom", auditFilters.date_from);
    next.set("auditTo", auditFilters.date_to);
    if (feedbackId) next.set("feedbackId", String(feedbackId));
    else next.delete("feedbackId");
    if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true });
  }, [
    section,
    userPage,
    orderPage,
    auditPage,
    userFilters,
    orderFilters,
    auditFilters,
    feedbackId,
    searchParams,
    setSearchParams,
  ]);
  useEffect(() => {
    const value = Number(searchParams.get("feedbackId"));
    const next = Number.isInteger(value) && value > 0 ? value : null;
    setFeedbackId((current) => (current === next ? current : next));
  }, [searchParams]);
  const navTriggerRef = useRef<HTMLButtonElement>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => window.localStorage.getItem("atc.superadmin.sidebarCollapsed") === "1",
  );

  useEffect(() => {
    if (!settingsDirty && settingsQuery.data) setSettings(settingsQuery.data.values);
  }, [settingsDirty, settingsQuery.data]);
  useEffect(() => {
    if (!settingsDirty && healthQuery.data?.settings) setSettings(healthQuery.data.settings);
  }, [healthQuery.data, settingsDirty]);

  const load = useCallback(async () => {
    setError("");
    if (section === "overview") {
      setCockpitRefreshKey((current) => current + 1);
      return;
    }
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
      setSettingsDirty(false);
      await queryClient.invalidateQueries({ queryKey: ["super-admin", "settings"] });
      return;
    }
    if (section === "health" || section === "enhancement" || section === "communications") {
      await queryClient.invalidateQueries({ queryKey: ["super-admin", "health"] });
    }
  }, [queryClient, section]);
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
    if (!action || pending) return;
    setPending(true);
    setError("");
    try {
      await action.run(input);
      setAction(null);
      showToast(t("profileSaved"));
      await load();
    } catch (cause) {
      if (
        cause instanceof RequestError &&
        [
          "SUPER_ADMIN_STEP_UP_REQUIRED",
          "SUPER_ADMIN_ELEVATION_EXPIRED",
          "SUPER_ADMIN_ELEVATION_REQUIRED",
        ].includes(cause.code || "")
      ) {
        onStepUpRequired();
      } else setError(cause instanceof Error ? cause.message : t("unableLoad"));
    } finally {
      setPending(false);
    }
  };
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
  const navigate = (next: Section) => {
    if (section === "settings" && settingsDirty && next !== "settings") {
      setPendingNavigation(next);
      return;
    }
    setSection(next);
    if (next !== "feedback") setFeedbackId(null);
    setSearchParams({ section: next }, { replace: true });
    setMobileNavOpen(false);
  };
  const handleNotificationNavigate = (queryOrSection: string) => {
    const params = new URLSearchParams(queryOrSection.replace(/^\?/, ""));
    const nextSection = params.get("section");
    if (nextSection && isSection(nextSection)) {
      setSection(nextSection);
      const feedbackQuery = Number(params.get("feedbackId"));
      setFeedbackId(
        nextSection === "feedback" && Number.isInteger(feedbackQuery) && feedbackQuery > 0
          ? feedbackQuery
          : null,
      );
      setSearchParams(params, { replace: false });
      setMobileNavOpen(false);
    }
  };
  const notificationPortalData: PortalData = {
    products: [],
    categories: [],
    retention: [],
    userRetention: [],
    orders: [],
    stats: null,
    unreadNotifications: 0,
  };
  const navigation: Array<[Section, typeof Activity, string]> = [
    ["overview", Activity, t("overview")],
    ["users", Users, t("allUsers")],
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
      <header className="relative h-[76px] px-[clamp(20px,3vw,44px)] flex items-center justify-between gap-3 border-b border-border bg-white sticky top-0 z-25">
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
          <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-white p-1.5 shadow-xs">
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
        </a>
        <div className="flex items-center gap-[18px] ml-auto">
          <span className="hidden md:flex items-center gap-[7px] px-2.5 py-[7px] rounded-full bg-success-soft text-success-text text-[11px] font-extrabold">
            <ShieldCheck size={15} aria-hidden="true" />
            {t("elevatedSession")}
          </span>
          <button
            type="button"
            aria-label={t("notifications")}
            aria-expanded={notificationsOpen}
            onClick={() => setNotificationsOpen((value) => !value)}
            className="relative inline-flex size-11 items-center justify-center rounded-lg border border-border bg-white text-ink-muted hover:text-brand hover:border-brand/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
          >
            <Bell size={17} aria-hidden="true" />
            <span className="sr-only">{t("notifications")}</span>
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="min-h-11 border-0 bg-transparent px-2 text-slate-500 flex items-center gap-1.5 text-xs font-bold hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
          >
            <LogOut size={16} aria-hidden="true" />
            {t("logout")}
          </button>
        </div>
        {notificationsOpen && (
          <NotificationMenu
            user={user}
            portalData={notificationPortalData}
            onClose={() => setNotificationsOpen(false)}
            onNavigate={handleNotificationNavigate}
          />
        )}
      </header>
      <div
        className={`min-h-[calc(100dvh-76px)] grid transition-[grid-template-columns] duration-220 ease-out grid-cols-1 ${sidebarCollapsed ? "md:grid-cols-[76px_minmax(0,1fr)]" : "md:grid-cols-[252px_minmax(0,1fr)]"}`}
      >
        <SuperAdminNavigation
          section={section}
          navigation={navigation}
          baseDomain={window.location.hostname.replace(/^superadmin\./, "")}
          mobileNavOpen={mobileNavOpen}
          onClose={() => setMobileNavOpen(false)}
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
          className="min-w-0 w-full max-w-[1600px] justify-self-center overflow-x-clip px-[clamp(16px,4vw,64px)] py-[clamp(28px,4vw,42px)] pb-[72px]"
          tabIndex={-1}
        >
          <Suspense
            fallback={
              <div
                className="min-h-48 grid place-items-center text-sm font-semibold text-ink-muted"
                aria-live="polite"
              >
                {t("loadingPortal")}
              </div>
            }
          >
            <div className="flex items-end justify-between gap-4 mb-[26px]">
              <div>
                <span className="block mb-2.5 text-brand-dark font-extrabold text-[11px] tracking-[0.14em] uppercase">
                  {t("superAdminPortal")}
                </span>
                <h1 className="mt-[7px] mb-[5px] font-display font-extrabold text-[clamp(28px,3vw,38px)] leading-[1.1] tracking-[-0.03em]">
                  {navigation.find((item) => item[0] === section)?.[2]}
                </h1>
                <p className="m-0 text-ink-muted text-[13px]">{t("secureOpsDesc")}</p>
              </div>
              <IconButton
                pending={loading}
                pendingLabel={t("refreshing")}
                label={t("refreshData")}
                icon={<RefreshCw size={18} />}
                onClick={() => void load()}
              />
            </div>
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
                refreshKey={cockpitRefreshKey}
                onNavigate={(value) => {
                  const target = value === "catalog" ? "database" : value;
                  if (isSection(target)) navigate(target);
                }}
              />
            )}
            {section === "users" && (
              <>
                <section className="overflow-hidden rounded-xl border border-border bg-white shadow-sm">
                  <form
                    className="flex flex-wrap items-center gap-2.5 p-4 border-b border-border"
                    onSubmit={(event) => {
                      event.preventDefault();
                      setUserPage(1);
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
                          setUserFilters((current) => ({
                            ...current,
                            search: event.target.value,
                          }))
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
                        setUserFilters((current) => ({
                          ...current,
                          role: event.target.value,
                        }))
                      }
                      className="min-h-11 border border-border rounded-lg px-3 bg-white text-ink focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/20"
                    >
                      <option value="">{t("role")}</option>
                      <option value="buyer">{t("buyer")}</option>
                      <option value="admin">{t("administrator")}</option>
                      <option value="super_admin">{t("superAdminPortal")}</option>
                    </select>
                    <select
                      name="user-status-filter"
                      autoComplete="off"
                      aria-label={t("status")}
                      value={userFilters.status}
                      onChange={(event) =>
                        setUserFilters((current) => ({
                          ...current,
                          status: event.target.value,
                        }))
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
                          onClick={() =>
                            setAction({
                              title: t("bulkUpdate"),
                              confirmation: `UPDATE ${selected.length} USERS`,
                              run: (input) => api.bulkStatusChange(selected, status, input),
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
                    rows={users}
                    getRowKey={(row) => row.auth_user_id}
                    loading={loading}
                    loadingLabel={t("loadingUsers")}
                    empty={<span>{t("noUsersMatch")}</span>}
                    columns={[
                      {
                        key: "select",
                        label: "",
                        render: (row) =>
                          row.id ? (
                            <input
                              aria-label={`Select ${row.email || row.name}`}
                              type="checkbox"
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
                              {row.session_count} {t("sessionsLabel")}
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
                        label: t("mfa"),
                        render: (row) => (row.mfa_enabled ? t("enabled") : t("notEnrolled")),
                      },
                      {
                        key: "actions",
                        label: t("actions"),
                        render: (row) =>
                          row.id ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {allowedUserStatusTargets(row).map((status) => (
                                <button
                                  key={status}
                                  onClick={() =>
                                    setAction({
                                      title: `${t("status")}: ${status}`,
                                      confirmation: userConfirmation(row),
                                      run: (input) => api.statusChange(row.id!, status, input),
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
                                  onClick={() =>
                                    setAction({
                                      title: t("promoteSuperAdmin"),
                                      confirmation: userConfirmation(row),
                                      run: (input) => api.roleChange(row.id!, "super_admin", input),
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
                                  onClick={() =>
                                    setAction({
                                      title: t("demoteAdmin"),
                                      confirmation: userConfirmation(row),
                                      run: (input) => api.roleChange(row.id!, "admin", input),
                                    })
                                  }
                                  className="min-h-11 px-2.5 rounded-md border border-border bg-white text-ink-muted text-[11px] font-extrabold hover:border-border-dark hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 flex items-center gap-1"
                                >
                                  <ShieldMinus size={15} aria-hidden="true" />
                                  {t("demoteAdmin")}
                                </button>
                              )}
                              <button
                                onClick={() =>
                                  setAction({
                                    title: t("resetMfa"),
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
                                onClick={() =>
                                  setAction({
                                    title: t("resetPassword"),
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
                              <button
                                onClick={() =>
                                  setAction({
                                    title: t("revokeSessions"),
                                    confirmation: userConfirmation(row),
                                    run: (input) => api.sessionsRevoke(row.id!, input),
                                  })
                                }
                                type="button"
                                className="min-h-11 px-2.5 rounded-md border border-border bg-white text-ink-muted text-[11px] font-extrabold hover:border-border-dark hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 flex items-center gap-1"
                              >
                                <LogOut size={15} aria-hidden="true" />
                                {t("revokeSessions")}
                              </button>
                            </div>
                          ) : null,
                      },
                    ]}
                  />
                </section>
                <Pagination
                  page={userPage}
                  pageSize={10}
                  totalCount={userTotal}
                  onPageChange={setUserPage}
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
                      setOrderPage(1);
                      void load();
                    }}
                  >
                    <input
                      name="order-search"
                      autoComplete="off"
                      aria-label={t("searchOrders")}
                      value={orderFilters.search}
                      onChange={(event) =>
                        setOrderFilters((current) => ({
                          ...current,
                          search: event.target.value,
                        }))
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
                        setOrderFilters((current) => ({
                          ...current,
                          decision: event.target.value,
                        }))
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
                    rows={orders}
                    getRowKey={(row) => row.id}
                    loading={loading}
                    loadingLabel={t("loadingOrders")}
                    empty={<span>{t("noOrders")}</span>}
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
                  onPageChange={setOrderPage}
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
                      setAuditPage(1);
                      void load();
                    }}
                  >
                    <select
                      name="audit-source-filter"
                      autoComplete="off"
                      aria-label={t("source")}
                      value={auditFilters.source}
                      onChange={(event) =>
                        setAuditFilters((current) => ({
                          ...current,
                          source: event.target.value,
                        }))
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
                        setAuditFilters((current) => ({
                          ...current,
                          event_type: event.target.value,
                        }))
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
                        setAuditFilters((current) => ({
                          ...current,
                          actor: event.target.value,
                        }))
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
                        setAuditFilters((current) => ({
                          ...current,
                          target: event.target.value,
                        }))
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
                        setAuditFilters((current) => ({
                          ...current,
                          date_from: event.target.value,
                        }))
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
                        setAuditFilters((current) => ({
                          ...current,
                          date_to: event.target.value,
                        }))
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
                      onClick={() => void api.exportAudit(auditFilters)}
                      className="border border-border bg-white rounded-lg px-3 flex items-center gap-1.5 text-ink-muted text-xs font-bold min-h-11 hover:border-border-dark hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                    >
                      <Download size={15} aria-hidden="true" />
                      {t("exportCsv")}
                    </button>
                    <button
                      type="button"
                      onClick={() => void api.exportAudit(auditFilters, "json")}
                      className="border border-border bg-white rounded-lg px-3 flex items-center gap-1.5 text-ink-muted text-xs font-bold min-h-11 hover:border-border-dark hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                    >
                      <Download size={15} aria-hidden="true" />
                      {t("exportJson")}
                    </button>
                  </form>
                  <ResponsiveTable
                    rows={audits}
                    getRowKey={(row, index) => `${row.event_type}-${row.created_at}-${index}`}
                    loading={loading}
                    loadingLabel={t("loadingPortal")}
                    empty={<span>{t("noOrderUpdates")}</span>}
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
                  onPageChange={setAuditPage}
                  disabled={loading}
                />
              </>
            )}
            {section === "settings" && (
              <form
                className="grid gap-0 max-w-[700px] p-0 rounded-xl border border-border bg-white overflow-hidden"
                onSubmit={(event) => {
                  event.preventDefault();
                  setAction({
                    title: t("saveSettings"),
                    confirmation: "APPLY SETTINGS",
                    run: (input) => api.saveSettings(editableSettings(settings), input),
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
                      {system?.imageEnhancement.queued ?? "—"}
                    </strong>
                  </article>
                  <article className="p-4 rounded-xl border border-border bg-surface-subtle">
                    <span className="block text-ink-muted text-[11px] font-bold">
                      {t("enhancementProcessing")}
                    </span>
                    <strong className="block mt-2 font-display font-extrabold text-2xl leading-none tabular-nums">
                      {system?.imageEnhancement.processing ?? "—"}
                    </strong>
                  </article>
                  <article className="p-4 rounded-xl border border-border bg-surface-subtle">
                    <span className="block text-ink-muted text-[11px] font-bold">
                      {t("enhancementFailed")}
                    </span>
                    <strong className="block mt-2 font-display font-extrabold text-2xl leading-none tabular-nums">
                      {system?.imageEnhancement.failed ?? "—"}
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
                  setFeedbackId(id);
                  const next = new URLSearchParams(searchParams);
                  next.set("section", "feedback");
                  if (id) next.set("feedbackId", String(id));
                  else next.delete("feedbackId");
                  setSearchParams(next, { replace: true });
                }}
                onStepUpRequired={onStepUpRequired}
              />
            )}
            {section === "health" && (
              <section className="overflow-hidden rounded-xl border border-border bg-white shadow-sm p-[22px]">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-5">
                  {Object.entries(system?.checks ?? {}).map(([key, value]) => (
                    <article
                      key={key}
                      className="p-4 rounded-xl border border-border flex items-center gap-[11px]"
                    >
                      <span
                        className={`size-2.5 rounded-full ${value === "ok" || value === "configured" || value === "disabled" ? "bg-success shadow-[0_0_0_4px_var(--color-success-soft)]" : "bg-error shadow-[0_0_0_4px_var(--color-error-soft)]"}`}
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
      {action && (
        <ConfirmationDialog
          action={action}
          pending={pending}
          onClose={() => !pending && setAction(null)}
          onConfirm={runAction}
        />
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
                  setSection(next);
                  setSearchParams({ section: next }, { replace: true });
                  setMobileNavOpen(false);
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

function ReprocessImageEnhancementsDialog({
  onClose,
  onConfirm,
}: {
  onClose: () => void;
  onConfirm: (ids: number[]) => void;
}) {
  const { t } = useLanguage();
  const [rawIds, setRawIds] = useState("");
  const [validationError, setValidationError] = useState("");

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = rawIds
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    const ids = values.map(Number);
    const valid =
      values.length > 0 &&
      values.every(
        (value, index) => /^\d+$/.test(value) && Number.isSafeInteger(ids[index]) && ids[index] > 0,
      );
    const uniqueIds = [...new Set(ids)];
    if (!valid || uniqueIds.length > 100) {
      setValidationError(t("invalidProductIds"));
      return;
    }
    onConfirm(uniqueIds);
  }

  return (
    <Dialog
      kicker={t("superAdminPortal")}
      title={t("reprocessImageEnhancements")}
      closeLabel={t("close")}
      onClose={onClose}
    >
      <form className="space-y-5" onSubmit={submit}>
        <div className="grid gap-1.5">
          <label htmlFor="reprocess-product-ids" className="text-sm font-bold text-ink">
            {t("productIds")}
          </label>
          <input
            id="reprocess-product-ids"
            name="reprocess-product-ids"
            autoComplete="off"
            inputMode="numeric"
            value={rawIds}
            onChange={(event) => {
              setRawIds(event.target.value);
              setValidationError("");
            }}
            placeholder={t("productIdsPlaceholder")}
            aria-describedby="reprocess-product-ids-hint reprocess-product-ids-error"
            aria-invalid={Boolean(validationError)}
            className="min-h-11 w-full rounded-lg border border-border bg-white px-3 text-ink focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/20 aria-invalid:border-error"
          />
          <p id="reprocess-product-ids-hint" className="text-xs leading-5 text-ink-muted">
            {t("productIdsHint")}
          </p>
          {validationError && (
            <p
              id="reprocess-product-ids-error"
              className="text-xs font-semibold text-error-text"
              role="alert"
            >
              {validationError}
            </p>
          )}
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 rounded-lg border border-border bg-white px-4 text-xs font-bold text-ink-muted hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
          >
            {t("cancel")}
          </button>
          <AsyncButton type="submit" className="min-h-11">
            {t("continue")}
          </AsyncButton>
        </div>
      </form>
    </Dialog>
  );
}

function ConfirmationDialog({
  action,
  pending,
  onClose,
  onConfirm,
}: {
  action: PrivilegedAction;
  pending: boolean;
  onClose: () => void;
  onConfirm: (input: api.Confirmation) => Promise<void>;
}) {
  const { t } = useLanguage();
  const [reason, setReason] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const valid =
    reason.trim().length >= 10 &&
    reason.trim().length <= 500 &&
    confirmation.trim().toLocaleLowerCase() === action.confirmation.toLocaleLowerCase();
  return (
    <Dialog
      kicker={t("superAdminPortal")}
      title={action.title}
      closeLabel={t("close")}
      onClose={onClose}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (valid)
            void onConfirm({
              reason: reason.trim(),
              confirmation: confirmation.trim(),
            });
        }}
      >
        <p>{t("confirmAction")}</p>
        <label className="grid gap-1.5 text-sm font-bold text-ink">
          {t("superAdminReason")}
          <textarea
            name="confirmation-reason"
            autoComplete="off"
            minLength={10}
            maxLength={500}
            required
            disabled={pending}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            className="w-full resize-y rounded-lg border border-border p-2.5 text-ink bg-white focus-visible:border-brand focus-visible:shadow-[0_0_0_3px_var(--color-brand-soft)] focus-visible:outline-none"
          />
        </label>
        <label className="mt-4 grid gap-1.5 text-sm font-bold text-ink">
          {t("typeConfirmation", { phrase: action.confirmation })}
          <input
            name="typed-confirmation"
            autoComplete="off"
            required
            disabled={pending}
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            className="w-full h-11 rounded-lg border border-border p-2.5 text-ink bg-white focus-visible:border-brand focus-visible:shadow-[0_0_0_3px_var(--color-brand-soft)] focus-visible:outline-none"
          />
        </label>
        <div className="flex justify-end gap-2 border-t border-border pt-[15px]">
          <button
            type="button"
            disabled={pending}
            onClick={onClose}
            className="min-h-11 border border-border bg-white text-ink-muted rounded-md px-3.5 py-2.5 text-xs hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:opacity-60"
          >
            {t("cancel")}
          </button>
          <AsyncButton
            className="bg-error-soft text-error-text border border-error/20 rounded-md hover:bg-error-soft/80"
            type="submit"
            disabled={!valid}
            pending={pending}
          >
            {t("confirm")}
          </AsyncButton>
        </div>
      </form>
    </Dialog>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppContent />
    </BrowserRouter>
  );
}
