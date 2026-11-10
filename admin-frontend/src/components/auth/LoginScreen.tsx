import { useState } from "react";
import { authClient, isAuthServiceUnavailable, useAuth } from "@alphatrade/shared/auth";
import {
  AsyncButton,
  PasswordField,
  localizeErrorCode,
  useLanguage,
  useUpdateBlocker,
} from "@alphatrade/shared";
import AdminAuthShell from "./AdminAuthShell";

export default function LoginScreen() {
  const { t, language } = useLanguage();
  const { login, verifyTwoFactor, twoFactorRequired, loading } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [resetSent, setResetSent] = useState(false);
  const [resetting, setResetting] = useState(false);
  useUpdateBlocker(Boolean(email || password || code || resetting), "volatile_work", "admin_auth");

  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    try {
      await login(email, password);
    } catch (err) {
      const code = (err as { code?: string })?.code ?? (err instanceof Error ? err.message : "");
      setError(
        localizeErrorCode(language, code) ??
          t(isAuthServiceUnavailable(err) ? "authServiceUnavailable" : "invalidCredentials"),
      );
    }
  }

  async function submitCode(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    try {
      await verifyTwoFactor(code.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : t("invalidCredentials"));
    }
  }

  async function requestPasswordReset() {
    if (resetting) return;
    setError("");
    if (!email.trim()) {
      setError(t("businessEmailRequired"));
      document.getElementById("admin-email")?.focus();
      return;
    }
    setResetting(true);
    try {
      const result = await authClient.requestPasswordReset({
        email: email.trim().toLowerCase(),
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (result.error) setError(t("passwordResetRequestFailed"));
      else setResetSent(true);
    } catch (error) {
      setError(
        t(
          isAuthServiceUnavailable(error) ? "authServiceUnavailable" : "passwordResetRequestFailed",
        ),
      );
    } finally {
      setResetting(false);
    }
  }

  return (
    <AdminAuthShell
      eyebrow={twoFactorRequired ? t("adminMfaEyebrow") : t("adminSignInEyebrow")}
      title={twoFactorRequired ? t("adminMfaTitle") : t("welcomeBack")}
      description={twoFactorRequired ? t("adminMfaDesc") : t("issuedCredentials")}
    >
      {twoFactorRequired ? (
        <form className="space-y-4" onSubmit={submitCode}>
          <div className="space-y-1.5">
            <label
              className="block text-xs font-bold text-slate-700"
              htmlFor="admin-two-factor-code"
            >
              {t("authenticatorCode")}
            </label>
            <div className="h-11 border border-slate-300 bg-white rounded-xl flex items-center px-3.5 focus-within:border-brand focus-within:ring-3 focus-within:ring-brand/20">
              <input
                id="admin-two-factor-code"
                name="two-factor-code"
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                pattern="[0-9]{6}"
                maxLength={6}
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                className="w-full border-0 outline-none bg-transparent text-ink text-sm tracking-widest text-center font-bold"
              />
            </div>
          </div>
          {error && (
            <div
              className="p-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs"
              role="alert"
            >
              {error}
            </div>
          )}
          <AsyncButton
            className="w-full min-h-[48px] rounded-xl font-bold text-sm cursor-pointer"
            type="submit"
            pending={loading}
            pendingLabel={t("verifyingCode")}
          >
            {t("verifyAndContinue")}
          </AsyncButton>
        </form>
      ) : (
        <form className="space-y-4" onSubmit={submit}>
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-700" htmlFor="admin-email">
              {t("businessEmail")}
            </label>
            <div className="h-11 border border-slate-300 bg-white rounded-xl flex items-center px-3.5 focus-within:border-brand focus-within:ring-3 focus-within:ring-brand/20">
              <input
                id="admin-email"
                name="email"
                required
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                spellCheck={false}
                placeholder="admin@alphatrade.lk"
                className="w-full border-0 outline-none bg-transparent text-ink text-sm"
              />
            </div>
          </div>
          <PasswordField
            id="admin-password"
            label={t("password")}
            required
            name="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
          {error && (
            <div
              className="p-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs"
              role="alert"
            >
              {error}
            </div>
          )}
          {resetSent && (
            <div
              className="p-3 rounded-xl border border-blue-200 bg-blue-50 text-blue-800 text-xs"
              role="status"
            >
              {t("passwordResetSentNotice")}
            </div>
          )}
          <AsyncButton
            className="w-full min-h-[48px] rounded-xl font-bold text-sm cursor-pointer"
            type="submit"
            pending={loading}
            pendingLabel={t("signingIn")}
          >
            {t("signInToPortal")}
          </AsyncButton>
          <div className="flex justify-end pt-2">
            <button
              className="min-h-11 px-3 border-0 bg-transparent text-brand text-xs font-bold cursor-pointer hover:underline disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-lg"
              type="button"
              disabled={resetting || loading}
              onClick={() => void requestPasswordReset()}
            >
              {resetting ? t("sendingLink") : t("forgotPassword")}
            </button>
          </div>
        </form>
      )}
    </AdminAuthShell>
  );
}
