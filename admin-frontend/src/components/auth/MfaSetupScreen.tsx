import { useState } from "react";
import QRCode from "react-qr-code";
import { AsyncButton, PasswordField, useLanguage } from "@alphatrade/shared";
import { authClient, clearAccessToken, useAuth } from "@alphatrade/shared/auth";
import AdminAuthShell from "./AdminAuthShell";

export default function MfaSetupScreen() {
  const { t } = useLanguage();
  const { refreshUser, logout } = useAuth();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [uri, setUri] = useState("");
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [showManualKey, setShowManualKey] = useState(false);
  const [working, setWorking] = useState(false);

  // Google Authenticator manual entry accepts only the base32 secret,
  // not the full otpauth:// URI, so extract it for the fallback display.
  const manualKey = (() => {
    try {
      return new URL(uri).searchParams.get("secret") ?? "";
    } catch {
      return "";
    }
  })();

  async function enable(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working) return;
    setError("");
    setWorking(true);
    try {
      const result = await authClient.twoFactor.enable({ password, issuer: "ALPHA TRADE CENTRE" });
      if (result.error) setError(result.error.message || t("mfaSetupFailed"));
      else {
        const data = result.data as {
          method?: string;
          totpURI?: string;
          backupCodes?: string[];
        };
        if (data.totpURI) setUri(data.totpURI);
        if (data.backupCodes) setBackupCodes(data.backupCodes);
      }
    } catch {
      setError(t("mfaSetupFailed"));
    } finally {
      setWorking(false);
    }
  }

  async function verify(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working) return;
    setError("");
    setWorking(true);
    try {
      const result = await authClient.twoFactor.verifyTotp({ code });
      if (result.error) setError(result.error.message || t("invalidAuthenticatorCode"));
      else {
        clearAccessToken();
        await refreshUser();
      }
    } catch {
      setError(t("invalidAuthenticatorCode"));
    } finally {
      setWorking(false);
    }
  }

  return (
    <AdminAuthShell
      eyebrow={t("mfaSetupEyebrow")}
      title={t("mfaSetupTitle")}
      description={t("mfaSetupDesc")}
      footer={
        <AsyncButton
          className="min-h-11 px-3 border-0 bg-transparent text-slate-500 font-bold text-xs hover:text-ink cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-lg"
          type="button"
          pending={working}
          pendingLabel={t("signingOut")}
          onClick={() => {
            if (working) return;
            setWorking(true);
            void logout().finally(() => setWorking(false));
          }}
        >
          {t("signOut")}
        </AsyncButton>
      }
    >
      {!uri ? (
        <form className="space-y-4" onSubmit={enable}>
          <PasswordField
            id="admin-mfa-current-password"
            label={t("currentPassword")}
            required
            name="current-password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <AsyncButton
            className="w-full min-h-[48px] rounded-xl font-bold text-sm cursor-pointer"
            type="submit"
            pending={working}
            pendingLabel={t("generatingSetupCode")}
          >
            {t("generateSetupCode")}
          </AsyncButton>
        </form>
      ) : (
        <form className="space-y-4" onSubmit={verify}>
          <p className="text-sm text-slate-600 leading-relaxed">{t("mfaScanDesc")}</p>
          <div className="flex justify-center p-4 bg-white rounded-xl border border-slate-200">
            <QRCode value={uri} size={180} aria-label={t("mfaQrLabel")} />
          </div>
          <div className="flex justify-center">
            <button
              className="min-h-11 px-3 border-0 bg-transparent text-brand text-xs font-bold cursor-pointer hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-lg"
              type="button"
              onClick={() => setShowManualKey((v) => !v)}
            >
              {showManualKey ? t("hideSetupKey") : t("manualSetupKey")}
            </button>
          </div>
          {showManualKey && manualKey && (
            <div className="p-3 rounded-xl border border-blue-200 bg-blue-50 text-blue-800 text-xs font-mono break-all">
              <b>{t("setupKey")}:</b> {manualKey}
            </div>
          )}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-700" htmlFor="admin-mfa-code">
              {t("authenticatorCode")}
            </label>
            <div className="h-11 border border-slate-300 bg-white rounded-xl flex items-center px-3.5 focus-within:border-brand focus-within:ring-3 focus-within:ring-brand/20">
              <input
                id="admin-mfa-code"
                name="mfa-code"
                required
                inputMode="numeric"
                autoComplete="one-time-code"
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
          <AsyncButton
            className="w-full min-h-[48px] rounded-xl font-bold text-sm cursor-pointer"
            type="submit"
            pending={working}
            pendingLabel={t("verifyingCode")}
          >
            {t("verifyAndContinue")}
          </AsyncButton>
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 text-slate-700 text-xs font-mono">
            <b>{t("saveBackupCodes")}:</b>
            <br />
            {backupCodes.join(" · ")}
          </div>
        </form>
      )}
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
