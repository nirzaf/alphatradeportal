import { useState } from "react";
import { createOnboardingProfile } from "@alphatrade/shared/api";
import { BrandLogo, LanguageSwitcher, useLanguage } from "@alphatrade/shared";
import { useAuth } from "@alphatrade/shared/auth";

type ProfileSetupScreenProps = {
  onSwitchToSignIn: () => Promise<void>;
};

export default function ProfileSetupScreen({ onSwitchToSignIn }: ProfileSetupScreenProps) {
  const { t, language } = useLanguage();
  const { refreshUser } = useAuth();
  const [form, setForm] = useState({ business_name: "", contact_name: "", district: "", business_type: "" });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [switchingToSignIn, setSwitchingToSignIn] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setSaving(true);
    try {
      await createOnboardingProfile({ ...form, language_preference: language });
      await refreshUser();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to submit your profile");
    } finally {
      setSaving(false);
    }
  }

  async function switchToSignIn() {
    if (saving || switchingToSignIn) return;
    setError("");
    setSwitchingToSignIn(true);
    try {
      await onSwitchToSignIn();
    } catch {
      setError(t("switchToSignInFailed"));
    } finally {
      setSwitchingToSignIn(false);
    }
  }

  return (
    <main className="loginPage">
      <section className="loginPanel profileSetupPanel">
        <div className="loginBox">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
            <a className="brand loginBrandCol" href="/" aria-label="ALPHA TRADE CENTRE" style={{ marginBottom: 0 }}>
              <BrandLogo variant="white" />
            </a>
            <LanguageSwitcher />
          </div>
          <span className="dashEyebrow">{t("buyerRegistration")}</span>
          <h2>{t("completeTradeProfile")}</h2>
          <p>{t("buyerProfileSetupDesc")}</p>
          <div className="loginMessage" role="status">{t("verifiedMobile")}</div>
          <form onSubmit={submit} aria-busy={saving}>
            {([
              ["business_name", t("businessName"), true],
              ["contact_name", t("contactName"), true],
              ["district", t("district"), false],
              ["business_type", t("businessType"), false],
            ] as const).map(([key, label, required]) => (
              <label key={key}>{label}
                <div className="loginInput"><input required={required} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></div>
              </label>
            ))}
            {error && <div className="loginError" role="alert" aria-live="assertive">{error}</div>}
            <button className="loginSubmit" disabled={saving}>{saving ? t("submitting") : t("submitForApproval")}</button>
          </form>
          <div className="profileSigninPrompt">
            <span>{t("alreadyRegistered")}</span>
            <button type="button" onClick={() => void switchToSignIn()} disabled={saving || switchingToSignIn}>
              {switchingToSignIn ? t("switchingToSignIn") : t("signIn")}
            </button>
          </div>
        </div>
      </section>
    </main>
  );
}
