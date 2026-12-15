import { productReturnPath } from "@/productIntent";
import { useState } from "react";
import {
  authClient,
  isAuthServiceUnavailable,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from "@alphatrade/shared/auth";
import {
  AsyncButton,
  BrandLogo,
  LanguageSwitcher,
  PasswordField,
  useLanguage,
  useUpdateBlocker,
} from "@alphatrade/shared";

export default function ResetPasswordScreen() {
  const { t } = useLanguage();
  const token = new URLSearchParams(window.location.search).get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useUpdateBlocker(Boolean(password || confirmation || saving), "volatile_work", "buyer_password");

  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    if (!token) return setError(t("resetLinkMissingToken"));
    if (password !== confirmation) return setError(t("passwordsDoNotMatch"));
    setSaving(true);
    try {
      const result = await authClient.resetPassword({
        newPassword: password,
        token,
      });
      if (result.error) setError(t("resetLinkInvalid"));
      else setMessage(t("passwordChangedSuccess"));
    } catch (cause) {
      setError(t(isAuthServiceUnavailable(cause) ? "authServiceUnavailable" : "resetLinkInvalid"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="min-h-dvh flex items-center justify-center p-4 sm:p-6 bg-surface-subtle">
      <section className="w-full max-w-[460px] rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-xl">
        <div>
          <div className="flex items-center justify-between mb-5">
            <a
              className="flex items-center gap-2.5 no-underline text-ink"
              href={productReturnPath()}
              aria-label="ALPHA TRADE CENTRE"
            >
              <BrandLogo />
            </a>
            <LanguageSwitcher />
          </div>
          <span className="block text-xs font-extrabold tracking-[0.14em] uppercase text-brand-dark mb-1">
            {t("passwordRecovery")}
          </span>
          <h1 className="font-display font-extrabold text-2xl text-ink tracking-tight my-1">
            {t("chooseNewPassword")}
          </h1>
          <p className="text-sm text-slate-600 mb-5 leading-relaxed">
            {t("chooseNewPasswordDesc")}
          </p>
          <form onSubmit={submit} className="space-y-4">
            <PasswordField
              label={t("newPassword")}
              required
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              name="new-password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <PasswordField
              label={t("confirmPassword")}
              required
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={PASSWORD_MAX_LENGTH}
              name="confirm-password"
              autoComplete="new-password"
              value={confirmation}
              onChange={(e) => setConfirmation(e.target.value)}
            />
            {error && (
              <div
                className="p-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs"
                role="alert"
              >
                {error}
              </div>
            )}
            {message && (
              <div
                className="p-3 rounded-xl border border-blue-200 bg-blue-50 text-blue-800 text-xs"
                role="status"
              >
                {message}
              </div>
            )}
            <AsyncButton
              className="w-full min-h-[48px] rounded-xl font-bold text-sm cursor-pointer"
              type="submit"
              pending={saving}
              pendingLabel={t("saving")}
            >
              {t("updatePassword")}
            </AsyncButton>
          </form>
          <div className="flex justify-center mt-6 pt-4 border-t border-slate-100 text-xs">
            <a
              href={productReturnPath()}
              className="min-h-11 inline-flex items-center text-brand font-bold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-md px-2"
            >
              {t("backToSignIn")}
            </a>
          </div>
        </div>
      </section>
    </main>
  );
}
