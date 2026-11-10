import { useState } from "react";
import {
  authClient,
  isAuthServiceUnavailable,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from "@alphatrade/shared/auth";
import { AsyncButton, PasswordField, useLanguage, useUpdateBlocker } from "@alphatrade/shared";
import AdminAuthShell from "./AdminAuthShell";

export default function ResetPasswordScreen() {
  const { t } = useLanguage();
  const token = new URLSearchParams(window.location.search).get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [confirmationError, setConfirmationError] = useState("");
  const [saving, setSaving] = useState(false);
  useUpdateBlocker(Boolean(password || confirmation || saving), "volatile_work", "admin_password");

  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setConfirmationError("");
    if (!token) return setError(t("resetLinkMissingToken"));
    if (password !== confirmation) {
      setConfirmationError(t("passwordsDoNotMatch"));
      requestAnimationFrame(() => document.getElementById("admin-confirm-password")?.focus());
      return;
    }
    setSaving(true);
    try {
      const result = await authClient.resetPassword({ newPassword: password, token });
      if (result.error) setError(t("resetLinkInvalid"));
      else setMessage(t("passwordChangedSuccess"));
    } catch (cause) {
      setError(t(isAuthServiceUnavailable(cause) ? "authServiceUnavailable" : "resetLinkInvalid"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminAuthShell
      eyebrow={t("passwordRecovery")}
      title={t("chooseNewPassword")}
      description={t("chooseNewPasswordDesc")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <PasswordField
          id="admin-new-password"
          label={t("newPassword")}
          required
          minLength={PASSWORD_MIN_LENGTH}
          maxLength={PASSWORD_MAX_LENGTH}
          name="new-password"
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <div className="space-y-1">
          <PasswordField
            id="admin-confirm-password"
            label={t("confirmPassword")}
            required
            minLength={PASSWORD_MIN_LENGTH}
            maxLength={PASSWORD_MAX_LENGTH}
            name="confirm-password"
            autoComplete="new-password"
            value={confirmation}
            onChange={(event) => {
              setConfirmation(event.target.value);
              if (confirmationError) setConfirmationError("");
            }}
            aria-invalid={Boolean(confirmationError)}
            aria-describedby={confirmationError ? "admin-confirm-password-error" : undefined}
          />
          {confirmationError && (
            <p
              id="admin-confirm-password-error"
              className="text-xs font-semibold text-red-700"
              role="alert"
            >
              {confirmationError}
            </p>
          )}
        </div>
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
          className="min-h-11 px-3 inline-flex items-center text-brand font-bold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-lg"
          href="/"
        >
          {t("backToSignIn")}
        </a>
      </div>
    </AdminAuthShell>
  );
}
