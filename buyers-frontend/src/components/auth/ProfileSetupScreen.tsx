import { useState, useMemo, useRef, useEffect, useEffectEvent } from "react";
import { createOnboardingProfile, RequestError } from "@alphatrade/shared/api";
import {
  BrandLogo,
  LanguageSwitcher,
  useLanguage,
  getProvinces,
  getDistrictsForProvince,
  getCitiesForDistrict,
  useUpdateBlocker,
} from "@alphatrade/shared";
import { useAuth } from "@alphatrade/shared/auth";
import type { User } from "@alphatrade/shared";
import type { PromotionAttribution } from "@/analytics/usePromotionAttribution";
import PromotionConsentControl from "@/components/common/PromotionConsentControl";

import type { SignupNames } from "./LoginScreen";

type ProfileSetupScreenProps = {
  signupNames?: SignupNames;
  automatic?: boolean;
  onSwitchToSignIn: () => Promise<void>;
  promotionAttribution?: PromotionAttribution;
  promotionUser?: User;
};

export default function ProfileSetupScreen({
  automatic = false,
  signupNames,
  onSwitchToSignIn,
  promotionAttribution,
  promotionUser,
}: ProfileSetupScreenProps) {
  const { t, language } = useLanguage();
  const { refreshUser } = useAuth();

  const [details, setDetails] = useState(!automatic);
  const started = useRef(false);
  const verifiedNames =
    automatic && signupNames?.phone && signupNames.phone === promotionUser?.phone
      ? signupNames
      : undefined;
  const [form, setForm] = useState({
    business_name: verifiedNames?.business_name ?? "",
    contact_name: verifiedNames?.contact_name ?? "",
    province: "",
    district: "",
    city: "",
    street_address: "",
    business_type: "",
  });

  const [error, setError] = useState("");
  const [profileCreated, setProfileCreated] = useState(false);
  const [saving, setSaving] = useState(false);
  const [switchingToSignIn, setSwitchingToSignIn] = useState(false);
  useUpdateBlocker(
    Boolean(saving || Object.values(form).some((value) => value.trim())),
    "volatile_work",
    "buyer_onboarding",
  );

  const provinces = useMemo(() => getProvinces(), []);
  const districts = useMemo(() => getDistrictsForProvince(form.province), [form.province]);
  const cities = useMemo(() => getCitiesForDistrict(form.district), [form.district]);

  async function retryProfileRefresh() {
    setSaving(true);
    setError("");
    try {
      await refreshUser();
    } catch {
      setError(t("profileCreatedRefreshFailed"));
    } finally {
      setSaving(false);
    }
  }

  const getLocalizedName = (item: { name_en: string; name_si: string; name_ta: string }) => {
    if (language === "si" && item.name_si) return item.name_si;
    if (language === "ta" && item.name_ta) return item.name_ta;
    return item.name_en;
  };

  const handleProvinceChange = (province: string) => {
    setForm((prev) => ({
      ...prev,
      province,
      district: "",
      city: "",
    }));
  };

  const handleDistrictChange = (district: string) => {
    setForm((prev) => ({
      ...prev,
      district,
      city: "",
    }));
  };

  const businessNameRef = useRef<HTMLInputElement>(null);
  const contactNameRef = useRef<HTMLInputElement>(null);
  const provinceRef = useRef<HTMLSelectElement>(null);
  const districtRef = useRef<HTMLSelectElement>(null);
  const cityRef = useRef<HTMLSelectElement>(null);
  const pendingFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!saving) {
      pendingFocusRef.current?.focus();
      pendingFocusRef.current = null;
    }
  }, [saving]);

  const waitingForConsent = Boolean(
    promotionAttribution?.pending || promotionAttribution?.needsWithdrawal,
  );
  const onboard = useEffectEvent(() => void submit());
  useEffect(() => {
    if (!automatic || details || waitingForConsent || started.current) return;
    started.current = true;
    onboard();
  }, [automatic, details, waitingForConsent]);

  async function submit(event?: React.SubmitEvent<HTMLFormElement>) {
    event?.preventDefault();
    if (saving) return;
    started.current = true;
    setError("");

    if (details) {
      if (!form.business_name.trim()) {
        setError(t("businessNameRequired"));
        businessNameRef.current?.focus();
        return;
      }
      if (!form.contact_name.trim()) {
        setError(t("contactNameRequired"));
        contactNameRef.current?.focus();
        return;
      }
      if (!form.province) {
        setError(t("provinceRequired"));
        provinceRef.current?.focus();
        return;
      }
      if (!form.district) {
        setError(t("districtRequired"));
        districtRef.current?.focus();
        return;
      }
      if (!form.city) {
        setError(t("cityRequired"));
        cityRef.current?.focus();
        return;
      }
    }
    setSaving(true);
    let profileWasCreated = false;
    try {
      if (profileCreated) {
        await retryProfileRefresh();
        return;
      }
      if (promotionAttribution?.pending) {
        if (promotionAttribution.checked) {
          if (!(await promotionAttribution.confirm())) return;
        } else if (promotionAttribution.needsWithdrawal) {
          promotionAttribution.requireResolution();
          return;
        } else if (!(await promotionAttribution.dismiss())) return;
      } else if (promotionAttribution?.needsWithdrawal) {
        promotionAttribution.requireResolution();
        return;
      }
      await createOnboardingProfile({
        ...(details
          ? {
              business_name: form.business_name.trim(),
              contact_name: form.contact_name.trim(),
              province: form.province,
              district: form.district,
              city: form.city,
              street_address: form.street_address.trim() || undefined,
              business_type: form.business_type.trim() || undefined,
            }
          : {
              ...(form.business_name && { business_name: form.business_name }),
              ...(form.contact_name && { contact_name: form.contact_name }),
            }),
        language_preference: language,
      });
      profileWasCreated = true;
      setProfileCreated(true);
      await refreshUser();
    } catch (err) {
      if (profileWasCreated) {
        setError(t("profileCreatedRefreshFailed"));
      } else if (err instanceof RequestError && err.fieldErrors.length > 0) {
        const fields = new Set(err.fieldErrors.map(({ field }) => field.split(/[./]/).at(-1)));
        const invalidField = ["business_name", "contact_name", "province", "district", "city"].find(
          (field) => fields.has(field),
        );
        const fieldRef = {
          business_name: businessNameRef,
          contact_name: contactNameRef,
          province: provinceRef,
          district: districtRef,
          city: cityRef,
        }[invalidField ?? ""];
        setError(t("onboardingFieldRejected"));
        pendingFocusRef.current = fieldRef?.current ?? null;
      } else if (err instanceof RequestError && err.status === 422) {
        setError(t("onboardingLocationRejected"));
        pendingFocusRef.current = districtRef.current;
      } else if (err instanceof RequestError && err.code === "PROFILE_IDENTITY_CONFLICT") {
        setError(t("onboardingIdentityConflict"));
      } else {
        setError(t("unableSubmitProfile"));
      }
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
      <section className="w-full max-w-[520px] rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-xl">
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
          <h1 className="font-display font-extrabold text-2xl text-ink tracking-tight my-1">
            {details ? t("completeTradeProfile") : t("verifiedMobile")}
          </h1>
          <p className="text-sm text-slate-600 mb-4 leading-relaxed">
            {details ? t("buyerProfileSetupDesc") : t("onboardingQuick")}
          </p>
          {details && (
            <div
              className="p-3 rounded-xl border border-blue-200 bg-blue-50 text-blue-800 text-xs font-medium mb-4"
              role="status"
            >
              {t("verifiedMobile")}
            </div>
          )}

          <form onSubmit={submit} aria-busy={saving} className="space-y-3.5">
            <fieldset disabled={saving || profileCreated} className="contents">
              {!details && waitingForConsent && (
                <button
                  type="button"
                  className="text-brand-dark font-bold min-h-11"
                  onClick={() => setDetails(true)}
                >
                  {t("addTradeDetails")}
                </button>
              )}
              {details && (
                <>
                  <label className="block text-xs font-bold text-slate-700">
                    {t("businessName")} <span className="text-red-500">*</span>
                    <div className="h-11 border border-slate-300 bg-white rounded-xl flex items-center px-3.5 mt-1.5 focus-within:border-brand focus-within:ring-3 focus-within:ring-brand/20">
                      <input
                        ref={businessNameRef}
                        required
                        name="business-name"
                        autoComplete="organization"
                        value={form.business_name}
                        onChange={(e) => setForm({ ...form, business_name: e.target.value })}
                        className="w-full border-0 outline-none bg-transparent text-ink text-sm"
                        placeholder={t("businessNamePlaceholder")}
                      />
                    </div>
                  </label>

                  {/* Contact Name (Mandatory) */}
                  <label className="block text-xs font-bold text-slate-700">
                    {t("contactName")} <span className="text-red-500">*</span>
                    <div className="h-11 border border-slate-300 bg-white rounded-xl flex items-center px-3.5 mt-1.5 focus-within:border-brand focus-within:ring-3 focus-within:ring-brand/20">
                      <input
                        ref={contactNameRef}
                        required
                        name="contact-name"
                        autoComplete="name"
                        value={form.contact_name}
                        onChange={(e) => setForm({ ...form, contact_name: e.target.value })}
                        className="w-full border-0 outline-none bg-transparent text-ink text-sm"
                        placeholder={t("contactNamePlaceholder")}
                      />
                    </div>
                  </label>

                  {/* Billing Address Header */}
                  <div className="pt-2 border-t border-slate-100">
                    <span className="block text-xs font-extrabold tracking-wider uppercase text-slate-500 mb-2">
                      {t("billingAddress")}
                    </span>

                    {/* Province (Mandatory Dropdown) */}
                    <label className="block text-xs font-bold text-slate-700 mb-3">
                      {t("province")} <span className="text-red-500">*</span>
                      <div className="h-11 border border-slate-300 bg-white rounded-xl flex items-center px-3 mt-1.5 focus-within:border-brand focus-within:ring-3 focus-within:ring-brand/20">
                        <select
                          ref={provinceRef}
                          required
                          name="province"
                          autoComplete="address-level1"
                          value={form.province}
                          onChange={(e) => handleProvinceChange(e.target.value)}
                          className="w-full border-0 outline-none bg-transparent text-ink text-sm font-medium cursor-pointer"
                        >
                          <option value="">{t("selectProvince")}</option>
                          {provinces.map((prov) => (
                            <option key={prov.id} value={prov.name_en}>
                              {getLocalizedName(prov)} ({prov.name_en})
                            </option>
                          ))}
                        </select>
                      </div>
                    </label>

                    {/* District (Mandatory Dropdown) */}
                    <label className="block text-xs font-bold text-slate-700 mb-3">
                      {t("district")} <span className="text-red-500">*</span>
                      <div className="h-11 border border-slate-300 bg-white rounded-xl flex items-center px-3 mt-1.5 focus-within:border-brand focus-within:ring-3 focus-within:ring-brand/20">
                        <select
                          ref={districtRef}
                          required
                          name="district"
                          autoComplete="address-level2"
                          disabled={!form.province}
                          value={form.district}
                          onChange={(e) => handleDistrictChange(e.target.value)}
                          className="w-full border-0 outline-none bg-transparent text-ink text-sm font-medium cursor-pointer disabled:opacity-50"
                        >
                          <option value="">{t("selectDistrict")}</option>
                          {districts.map((dist) => (
                            <option key={dist.id} value={dist.name_en}>
                              {getLocalizedName(dist)} ({dist.name_en})
                            </option>
                          ))}
                        </select>
                      </div>
                    </label>

                    {/* City (Mandatory Dropdown) */}
                    <label className="block text-xs font-bold text-slate-700 mb-3">
                      {t("city")} <span className="text-red-500">*</span>
                      <div className="h-11 border border-slate-300 bg-white rounded-xl flex items-center px-3 mt-1.5 focus-within:border-brand focus-within:ring-3 focus-within:ring-brand/20">
                        <select
                          ref={cityRef}
                          required
                          name="city"
                          autoComplete="address-level3"
                          disabled={!form.district}
                          value={form.city}
                          onChange={(e) => setForm({ ...form, city: e.target.value })}
                          className="w-full border-0 outline-none bg-transparent text-ink text-sm font-medium cursor-pointer disabled:opacity-50"
                        >
                          <option value="">{t("selectCity")}</option>
                          {cities.map((city) => (
                            <option key={city.id} value={city.name_en}>
                              {getLocalizedName(city)} ({city.name_en})
                            </option>
                          ))}
                        </select>
                      </div>
                    </label>

                    {/* Street Address (Optional) */}
                    <label className="block text-xs font-bold text-slate-700 mb-3">
                      {t("streetAddress")}{" "}
                      <small className="text-slate-400 font-normal">({t("optional")})</small>
                      <div className="h-11 border border-slate-300 bg-white rounded-xl flex items-center px-3.5 mt-1.5 focus-within:border-brand focus-within:ring-3 focus-within:ring-brand/20">
                        <input
                          name="street-address"
                          autoComplete="street-address"
                          value={form.street_address}
                          onChange={(e) => setForm({ ...form, street_address: e.target.value })}
                          placeholder={t("streetAddressPlaceholder")}
                          className="w-full border-0 outline-none bg-transparent text-ink text-sm"
                        />
                      </div>
                    </label>
                  </div>

                  {/* Business Type (Optional) */}
                  <label className="block text-xs font-bold text-slate-700 pt-1">
                    {t("businessType")}{" "}
                    <small className="text-slate-400 font-normal">({t("optional")})</small>
                    <div className="h-11 border border-slate-300 bg-white rounded-xl flex items-center px-3.5 mt-1.5 focus-within:border-brand focus-within:ring-3 focus-within:ring-brand/20">
                      <input
                        name="business-type"
                        autoComplete="off"
                        value={form.business_type}
                        onChange={(e) => setForm({ ...form, business_type: e.target.value })}
                        placeholder={t("businessTypePlaceholder")}
                        className="w-full border-0 outline-none bg-transparent text-ink text-sm"
                      />
                    </div>
                  </label>
                </>
              )}
              {promotionAttribution && promotionUser && (
                <PromotionConsentControl
                  attribution={promotionAttribution}
                  user={promotionUser}
                  profile
                />
              )}

              {error && (
                <div
                  className="p-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs font-medium"
                  role="alert"
                  aria-live="assertive"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                className="w-full min-h-11 mt-3 border-0 bg-brand text-white rounded-xl font-bold text-sm flex items-center justify-center hover:bg-brand-dark transition-colors disabled:opacity-60 cursor-pointer shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                disabled={
                  profileCreated ||
                  saving ||
                  promotionAttribution?.busy ||
                  Boolean(
                    promotionAttribution?.pending &&
                    promotionAttribution.checked &&
                    promotionAttribution.consented === null,
                  )
                }
              >
                {saving ? t("submitting") : t("submitForApproval")}
              </button>
            </fieldset>
            {profileCreated && (
              <button
                type="button"
                onClick={() => void retryProfileRefresh()}
                disabled={saving}
                className="w-full min-h-11 border border-brand text-brand rounded-xl font-bold text-sm disabled:opacity-60"
              >
                {saving ? t("submitting") : t("reloadProfileStatus")}
              </button>
            )}
          </form>

          <div className="flex items-center justify-center gap-2 mt-6 pt-4 border-t border-slate-100 text-xs text-slate-600">
            <span>{t("alreadyRegistered")}</span>
            <button
              type="button"
              onClick={() => void switchToSignIn()}
              disabled={saving || switchingToSignIn}
              className="min-h-11 px-2 border-0 bg-transparent text-brand font-bold cursor-pointer hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-md disabled:opacity-50 inline-flex items-center"
            >
              {switchingToSignIn ? t("switchingToSignIn") : t("signIn")}
            </button>
          </div>
        </div>
      </section>
    </main>
  );
}
