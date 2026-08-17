import { useState } from "react";
import { createOnboardingProfile } from "@alphatrade/shared/api";
import { BrandLogo, LanguageSwitcher, useLanguage } from "@alphatrade/shared";
import { useAuth } from "@alphatrade/shared/auth";

type ProfileSetupScreenProps = {
  onSwitchToSignIn: () => Promise<void>;
};

export default function ProfileSetupScreen({
  onSwitchToSignIn,
}: ProfileSetupScreenProps) {
  const { t, language } = useLanguage();
  const { refreshUser } = useAuth();
  const [form, setForm] = useState({
    business_name: "",
    contact_name: "",
    district: "",
    business_type: "",
  });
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
      setError(
        err instanceof Error ? err.message : "Unable to submit your profile",
      );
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
    <main className="min-h-dvh flex items-center justify-center p-4 sm:p-6 bg-surface-subtle">
      <section className="w-full max-w-[480px] rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-xl">
        <div>
          <div className="flex items-center justify-between mb-5">
            <a
              className="flex items-center gap-2.5 no-underline text-ink"
              href="/"
              aria-label="ALPHA TRADE CENTRE"
            >
              <BrandLogo />
            </a>
            <LanguageSwitcher />
          </div>
          <span className="block text-xs font-extrabold tracking-[0.14em] uppercase text-brand-dark mb-1">
            {t("buyerRegistration")}
          </span>
          <h2 className="font-display font-extrabold text-2xl text-ink tracking-tight my-1">
            {t("completeTradeProfile")}
          </h2>
          <p className="text-sm text-slate-600 mb-4 leading-relaxed">
            {t("buyerProfileSetupDesc")}
          </p>
          <div
            className="p-3 rounded-xl border border-blue-200 bg-blue-50 text-blue-800 text-xs font-medium mb-4"
            role="status"
          >
            {t("verifiedMobile")}
          </div>
          <form onSubmit={submit} aria-busy={saving} className="space-y-3.5">
            {(
              [
                ["business_name", t("businessName"), true],
                ["contact_name", t("contactName"), true],
                ["district", t("district"), false],
                ["business_type", t("businessType"), false],
              ] as const
            ).map(([key, label, required]) => (
              <label
                key={key}
                className="block text-xs font-bold text-slate-700"
              >
                {label}
                <div className="h-11 border border-slate-300 bg-white rounded-xl flex items-center px-3.5 mt-1.5 focus-within:border-brand focus-within:ring-3 focus-within:ring-brand/20">
                  <input
                    required={required}
                    value={form[key]}
                    onChange={(e) =>
                      setForm({ ...form, [key]: e.target.value })
                    }
                    className="w-full border-0 outline-none bg-transparent text-ink text-sm"
                  />
                </div>
              </label>
            ))}
            {error && (
              <div
                className="p-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs"
                role="alert"
                aria-live="assertive"
              >
                {error}
              </div>
            )}
            <button
              className="w-full min-h-[48px] mt-2 border-0 bg-brand text-white rounded-xl font-bold text-sm flex items-center justify-center hover:bg-brand-dark transition-colors disabled:opacity-60 cursor-pointer"
              disabled={saving}
            >
              {saving ? t("submitting") : t("submitForApproval")}
            </button>
          </form>
          <div className="flex items-center justify-center gap-2 mt-6 pt-4 border-t border-slate-100 text-xs text-slate-600">
            <span>{t("alreadyRegistered")}</span>
            <button
              type="button"
              onClick={() => void switchToSignIn()}
              disabled={saving || switchingToSignIn}
              className="border-0 bg-transparent text-brand font-bold cursor-pointer hover:underline disabled:opacity-50"
            >
              {switchingToSignIn ? t("switchingToSignIn") : t("signIn")}
            </button>
          </div>
        </div>
      </section>
    </main>
  );
}
