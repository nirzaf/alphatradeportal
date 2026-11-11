import { useCallback, useEffect, useRef, useState } from "react";
import { Mail } from "lucide-react";
import { AsyncButton, useLanguage, useUpdateBlocker } from "@alphatrade/shared";
import { otpFeedback, useAuth } from "@alphatrade/shared/auth";
import AdminAuthShell from "./AdminAuthShell";

export default function AdminEmailOtpScreen({ email }: { email: string }) {
  const { t } = useLanguage();
  const { requestAdminOtp, verifyAdminOtp, logout } = useAuth();
  const [code, setCode] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [working, setWorking] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState("");
  useUpdateBlocker(Boolean(code || working), "volatile_work", "admin_otp");
  const autoSendStarted = useRef(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(
      () => setCooldown((current) => Math.max(0, current - 1)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const sendCode = useCallback(async () => {
    if (working || cooldown > 0) return;
    setWorking(true);
    setError("");
    try {
      const result = await requestAdminOtp();
      setCode("");
      setCooldown(result.resendAfterSeconds);
    } catch (cause) {
      const feedback = otpFeedback(cause, "send", true);
      setCooldown(feedback.retryAfterSeconds ?? 0);
      setError(t(feedback.key));
      if (feedback.key === "authOtpSessionExpired") void logout();
    } finally {
      setWorking(false);
    }
  }, [cooldown, logout, requestAdminOtp, t, working]);

  useEffect(() => {
    if (autoSendStarted.current) return;
    autoSendStarted.current = true;
    void sendCode();
  }, [sendCode]);

  async function verifyCode(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setWorking(true);
    setError("");
    try {
      await verifyAdminOtp(code);
    } catch (cause) {
      const feedback = otpFeedback(cause, "verify", true);
      setError(t(feedback.key));
      if (feedback.key === "authOtpSessionExpired") void logout();
    } finally {
      setWorking(false);
    }
  }

  return (
    <AdminAuthShell
      eyebrow={t("adminMfaEyebrow")}
      title={t("checkYourEmail")}
      description={t("otpSentDesc")}
      footer={
        <AsyncButton
          className="min-h-11 px-3 border-0 bg-transparent text-slate-500 font-bold text-xs hover:text-ink cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-lg"
          type="button"
          pending={loggingOut}
          pendingLabel={t("submitting")}
          onClick={() => {
            if (loggingOut) return;
            setLoggingOut(true);
            void logout().finally(() => setLoggingOut(false));
          }}
        >
          {t("logout")}
        </AsyncButton>
      }
    >
      <div className="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 text-sm font-semibold text-slate-700 mb-5">
        <Mail size={16} aria-hidden="true" />
        <span>{email}</span>
      </div>
      <form className="space-y-4" onSubmit={verifyCode}>
        <div className="space-y-1.5">
          <label className="block text-xs font-bold text-slate-700" htmlFor="admin-email-otp">
            {t("verificationCode")}
          </label>
          <div className="h-11 border border-slate-300 bg-white rounded-xl flex items-center px-3.5 focus-within:border-brand focus-within:ring-3 focus-within:ring-brand/20">
            <input
              id="admin-email-otp"
              name="admin-email-otp"
              autoFocus
              required
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="off"
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))}
              className="w-full border-0 outline-none bg-transparent text-ink text-sm tracking-widest text-center font-bold"
            />
          </div>
        </div>
        <AsyncButton
          className="w-full min-h-[48px] rounded-xl font-bold text-sm cursor-pointer"
          type="submit"
          pending={working}
          pendingLabel={t("verifyingCode")}
        >
          {t("verifyAndContinue")}
        </AsyncButton>
        <div className="flex justify-center pt-2">
          <button
            className="min-h-11 px-3 border-0 bg-transparent text-brand text-xs font-bold cursor-pointer hover:underline disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-lg"
            type="button"
            disabled={working || cooldown > 0}
            onClick={() => void sendCode()}
          >
            {cooldown > 0 ? t("resendIn", { seconds: cooldown }) : t("resendCode")}
          </button>
        </div>
      </form>
      {error && (
        <div
          className="p-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs mt-3"
          role="alert"
        >
          {error}
        </div>
      )}
    </AdminAuthShell>
  );
}
