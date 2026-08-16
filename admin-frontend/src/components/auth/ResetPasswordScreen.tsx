import { useState } from "react";
import { authClient, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@alphatrade/shared/auth";
import { AsyncButton, PasswordField, useLanguage } from "@alphatrade/shared";
import AdminAuthShell from "./AdminAuthShell";

export default function ResetPasswordScreen() {
  const { t } = useLanguage();
  const token = new URLSearchParams(window.location.search).get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    if (!token) return setError(t("resetLinkMissingToken"));
    if (password !== confirmation) return setError(t("passwordsDoNotMatch"));
    setSaving(true);
    try {
      const result = await authClient.resetPassword({ newPassword: password, token });
      if (result.error) setError(result.error.message || t("resetLinkInvalid"));
      else setMessage(t("passwordChangedSuccess"));
    } catch { setError(t("resetLinkInvalid")); }
    finally { setSaving(false); }
  }

  return (
    <AdminAuthShell eyebrow={t("passwordRecovery")} title={t("chooseNewPassword")} description={t("chooseNewPasswordDesc")}>
      <form className="space-y-4" onSubmit={submit}>
        <PasswordField id="admin-new-password" label={t("newPassword")} required minLength={PASSWORD_MIN_LENGTH} maxLength={PASSWORD_MAX_LENGTH} name="new-password" autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} />
        <PasswordField id="admin-confirm-password" label={t("confirmPassword")} required minLength={PASSWORD_MIN_LENGTH} maxLength={PASSWORD_MAX_LENGTH} name="confirm-password" autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value)} />
        {error && <div className="p-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs" role="alert">{error}</div>}
        {message && <div className="p-3 rounded-xl border border-blue-200 bg-blue-50 text-blue-800 text-xs" role="status">{message}</div>}
        <AsyncButton className="w-full min-h-[48px] rounded-xl font-bold text-sm cursor-pointer" type="submit" pending={saving} pendingLabel={t("saving")}>{t("updatePassword")}</AsyncButton>
      </form>
      <div className="flex justify-center mt-6 pt-4 border-t border-slate-100 text-xs">
        <button className="border-0 bg-transparent text-brand font-bold cursor-pointer hover:underline" type="button" onClick={() => { window.location.href = "/"; }}>{t("backToSignIn")}</button>
      </div>
    </AdminAuthShell>
  );
}
