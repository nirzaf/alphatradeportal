import { useState } from "react";
import { useOptionalAuth } from "../../contexts/AuthContext";
import { useLanguage } from "../../i18n";
import AsyncButton from "./AsyncButton";
import { otpFeedback } from "../../auth/otp-feedback";
export default function SecurityStepUp({ onVerified }: { onVerified: () => void }) {
  const auth = useOptionalAuth();
  const { t } = useLanguage();
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      className="space-y-3 rounded-xl border border-amber-300 p-4"
      onSubmit={async (event) => {
        event.preventDefault();
        if (pending || !auth) return;
        setPending(true);
        setError("");
        try {
          if (!sent) {
            await (auth.user?.role === "super_admin"
              ? auth.requestSuperAdminOtp()
              : auth.requestAdminOtp());
            setSent(true);
          } else {
            await (auth.user?.role === "super_admin"
              ? auth.verifySuperAdminOtp(code)
              : auth.verifyAdminOtp(code));
            setCode("");
            onVerified();
          }
        } catch (cause) {
          const feedback = otpFeedback(cause, sent ? "verify" : "send", true);
          if (feedback.key === "authOtpSessionExpired") void auth.logout();
          setError(t(feedback.key));
        } finally {
          setPending(false);
        }
      }}
    >
      <p>{t("accessStepUp")}</p>
      {sent && (
        <label className="block">
          {t("verificationCode")}
          <input
            className="block min-h-11 border rounded-lg px-3"
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="[0-9]{6}"
            required
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
          />
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <AsyncButton type="submit" pending={pending} pendingLabel={t("submitting")}>
        {t(sent ? "verifyAndContinue" : "sendVerificationCode")}
      </AsyncButton>
    </form>
  );
}
