import { useState } from "react";
import { AsyncButton, PasswordField, useLanguage, useUpdateBlocker } from "@alphatrade/shared";
import {
  completeStaffPassword,
  useAuth,
  PASSWORD_MIN_LENGTH,
  PASSWORD_MAX_LENGTH,
} from "@alphatrade/shared/auth";
import AdminAuthShell from "./AdminAuthShell";

export default function StaffPasswordScreen() {
  const { t } = useLanguage();
  const { refreshUser, logout } = useAuth();
  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  useUpdateBlocker(
    Boolean(currentPassword || password || confirmation || pending),
    "volatile_work",
    "catalog_staff_password",
  );
  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError("");
    if (password !== confirmation) return setError(t("passwordsDoNotMatch"));
    if (password === currentPassword) return setError(t("staffPasswordMustDiffer"));
    setPending(true);
    try {
      await completeStaffPassword(currentPassword, password);
      setCurrentPassword("");
      setPassword("");
      setConfirmation("");
      await refreshUser();
    } catch {
      setError(t("staffPasswordSetupFailed"));
    } finally {
      setPending(false);
    }
  }
  return (
    <AdminAuthShell
      eyebrow={t("catalogStaff")}
      title={t("chooseNewPassword")}
      description={t("staffFirstLoginDescription")}
    >
      <form className="space-y-4" onSubmit={submit}>
        <PasswordField
          id="staff-temporary-password"
          label={t("staffInitialPassword")}
          value={currentPassword}
          onChange={(event) => setCurrentPassword(event.target.value)}
          required
          autoComplete="current-password"
          minLength={PASSWORD_MIN_LENGTH}
          maxLength={PASSWORD_MAX_LENGTH}
        />
        <PasswordField
          id="staff-new-password"
          label={t("newPassword")}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
          autoComplete="new-password"
          minLength={PASSWORD_MIN_LENGTH}
          maxLength={PASSWORD_MAX_LENGTH}
        />
        <PasswordField
          id="staff-confirm-password"
          label={t("confirmPassword")}
          value={confirmation}
          onChange={(event) => setConfirmation(event.target.value)}
          required
          autoComplete="new-password"
          minLength={PASSWORD_MIN_LENGTH}
          maxLength={PASSWORD_MAX_LENGTH}
        />
        {error && (
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
        )}
        <AsyncButton
          type="submit"
          pending={pending}
          pendingLabel={t("submitting")}
          className="w-full min-h-11"
        >
          {t("staffSetPassword")}
        </AsyncButton>
        <button
          type="button"
          disabled={pending}
          className="w-full min-h-11"
          onClick={() => void logout()}
        >
          {t("logout")}
        </button>
      </form>
    </AdminAuthShell>
  );
}
