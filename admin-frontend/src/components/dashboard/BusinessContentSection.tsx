import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Image as ImageIcon, Radio, Save, Trash2, Truck } from "lucide-react";
import {
  AsyncButton,
  Dialog,
  useLanguage,
  queryKeys,
  type BusinessContentLocalizedKey,
  type Language,
} from "@alphatrade/shared";
import { useAuth } from "@alphatrade/shared/auth";
import { RequestError } from "@alphatrade/shared/api";
import {
  broadcastPromo,
  getPromoBroadcastJob,
  previewPromo,
  saveBusinessContent,
  type BusinessContentValues,
  type CampaignBroadcastIntent,
  type CampaignAudience,
  type CampaignJobResponse,
} from "@/api/businessContent";
import { useAdminBusinessContent } from "@/hooks/useAdminData";
import MediaPickerModal from "./MediaPickerModal";
import PromotionWorkflowSection from "./PromotionWorkflowSection";

type Props = { onSaved?: () => void; onDirtyChange?: (dirty: boolean) => void };

type BroadcastCampaignState = {
  promo_banner_url: string;
  promo_banner_link_url: string;
  promo_banner_active: boolean;
  campaign_type: "new_products" | "promotional_offers";
};

function campaignIntentKey(userId: number) {
  return ["admin", "campaign-broadcast-intent", userId] as const;
}

function campaignReloadMarkerKey(userId: number) {
  return `atc:admin:campaign-broadcast-review:${userId}`;
}

function readCampaignReloadMarker(userId: number): boolean {
  try {
    return window.sessionStorage.getItem(campaignReloadMarkerKey(userId)) === "pending";
  } catch {
    return false;
  }
}

function writeCampaignReloadMarker(userId: number, pending: boolean): void {
  try {
    const key = campaignReloadMarkerKey(userId);
    if (pending) window.sessionStorage.setItem(key, "pending");
    else window.sessionStorage.removeItem(key);
  } catch {
    // Same-page retry still uses the in-memory query cache when storage is unavailable.
  }
}

function broadcastCampaignState(values: BusinessContentValues): BroadcastCampaignState {
  return {
    promo_banner_url: values.promo_banner_url ?? values.promoBannerUrl ?? "",
    promo_banner_link_url: values.promo_banner_link_url ?? "",
    promo_banner_active: Boolean(values.promo_banner_active),
    campaign_type: values.campaign_type === "new_products" ? "new_products" : "promotional_offers",
  };
}

function campaignStateEqual(left: BroadcastCampaignState, right: BroadcastCampaignState): boolean {
  return (
    left.promo_banner_url === right.promo_banner_url &&
    left.promo_banner_link_url === right.promo_banner_link_url &&
    left.promo_banner_active === right.promo_banner_active &&
    left.campaign_type === right.campaign_type
  );
}

function normalizedBusinessContent(values: BusinessContentValues): BusinessContentValues {
  const localized = { ...values.localized };
  for (const [key, text] of Object.entries(localized) as [
    BusinessContentLocalizedKey,
    NonNullable<BusinessContentValues["localized"]>[BusinessContentLocalizedKey],
  ][]) {
    const fallback = String(values[key] ?? "");
    if ((text?.en ?? fallback) === fallback && !text?.si && !text?.ta) {
      delete localized[key];
    }
  }
  const normalized = { ...values };
  if (Object.keys(localized).length > 0) normalized.localized = localized;
  else delete normalized.localized;
  return normalized;
}

export default function BusinessContentSection({ onSaved, onDirtyChange }: Props) {
  const { t, formatCurrency } = useLanguage();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const actorId = user?.id ?? 0;
  const intentQueryKey = useMemo(() => campaignIntentKey(actorId), [actorId]);
  const contentQuery = useAdminBusinessContent();
  const [values, setValues] = useState<BusinessContentValues | null>(null);
  const [persistedValues, setPersistedValues] = useState<BusinessContentValues | null>(null);
  const [persistedCampaign, setPersistedCampaign] = useState<BroadcastCampaignState | null>(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [showMediaPicker, setShowMediaPicker] = useState(false);
  const [showBroadcastConfirm, setShowBroadcastConfirm] = useState(false);
  const [broadcasting, setBroadcasting] = useState(false);
  const [broadcastIntent, setBroadcastIntent] = useState<CampaignBroadcastIntent | null>(() =>
    actorId > 0
      ? (queryClient.getQueryData<CampaignBroadcastIntent>(intentQueryKey) ?? null)
      : null,
  );
  const [reloadNeedsReview, setReloadNeedsReview] = useState(
    () =>
      actorId > 0 && !queryClient.getQueryData(intentQueryKey) && readCampaignReloadMarker(actorId),
  );
  const [broadcastResult, setBroadcastResult] = useState<CampaignJobResponse | null>(null);
  const [broadcastError, setBroadcastError] = useState("");
  const [audience, setAudience] = useState<CampaignAudience>({});
  const [audiencePreview, setAudiencePreview] = useState<{
    audience_count: number;
    audience_criteria: CampaignAudience | null;
  } | null>(null);
  const [audiencePreviewing, setAudiencePreviewing] = useState(false);
  const audienceGeneration = useRef(0);
  const [editorLanguage, setEditorLanguage] = useState<Language>("en");
  const broadcastJobId = broadcastResult?.job_id;
  const broadcastStatus = broadcastResult?.status;
  const currentCampaign = values ? broadcastCampaignState(values) : null;
  const campaignHasUnsavedChanges = Boolean(
    persistedCampaign && currentCampaign && !campaignStateEqual(currentCampaign, persistedCampaign),
  );
  const dirty = Boolean(
    values &&
    persistedValues &&
    (JSON.stringify(normalizedBusinessContent(values)) !==
      JSON.stringify(normalizedBusinessContent(persistedValues)) ||
      reason.trim()),
  );

  useEffect(() => {
    queryClient.setQueryDefaults(intentQueryKey, { gcTime: Infinity });
    const retained =
      actorId > 0
        ? (queryClient.getQueryData<CampaignBroadcastIntent>(intentQueryKey) ?? null)
        : null;
    setBroadcastIntent(retained);
    setReloadNeedsReview(actorId > 0 && !retained && readCampaignReloadMarker(actorId));
  }, [actorId, intentQueryKey, queryClient]);

  useEffect(() => {
    if (
      broadcastIntent &&
      contentQuery.error instanceof RequestError &&
      (contentQuery.error.status === 401 || contentQuery.error.status === 403)
    ) {
      queryClient.removeQueries({ queryKey: intentQueryKey, exact: true });
      writeCampaignReloadMarker(actorId, false);
      setBroadcastIntent(null);
      setReloadNeedsReview(false);
    }
  }, [actorId, broadcastIntent, contentQuery.error, intentQueryKey, queryClient]);

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  useEffect(() => {
    if (!dirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [dirty]);

  useEffect(() => {
    if (contentQuery.data) {
      setValues((current) => current ?? contentQuery.data.values);
      setPersistedValues((current) => current ?? contentQuery.data.values);
      setPersistedCampaign(
        (current) => current ?? broadcastCampaignState(contentQuery.data.values),
      );
    }
  }, [contentQuery.data]);

  useEffect(() => {
    if (!broadcastJobId || !broadcastStatus || !["queued", "processing"].includes(broadcastStatus))
      return;
    let active = true;
    let timeoutId: number | undefined;
    const poll = async () => {
      if (!active) return;
      if (document.visibilityState !== "visible") {
        timeoutId = window.setTimeout(poll, 2000);
        return;
      }
      try {
        const next = await getPromoBroadcastJob(broadcastJobId);
        if (!active) return;
        setBroadcastResult(next);
        if (next.status === "failed") setBroadcastError(next.last_error || t("unableLoad"));
        if (["queued", "processing"].includes(next.status))
          timeoutId = window.setTimeout(poll, 1500);
      } catch (cause) {
        if (!active) return;
        setBroadcastError(cause instanceof Error ? cause.message : t("unableLoad"));
        timeoutId = window.setTimeout(poll, 5000);
      }
    };
    timeoutId = window.setTimeout(poll, 800);
    return () => {
      active = false;
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };
  }, [broadcastJobId, broadcastStatus, t]);

  function update(key: keyof BusinessContentValues, value: string | boolean) {
    if (
      broadcastIntent &&
      [
        "promo_banner_url",
        "promoBannerUrl",
        "promo_banner_link_url",
        "campaign_type",
        "promo_banner_active",
      ].includes(key)
    )
      return;
    setValues((current) =>
      current
        ? { ...current, [key]: key === "delivery_free_threshold" ? Number(value) : value }
        : current,
    );
    setSaved(false);
    setBroadcastResult(null);
  }

  function localizedValue(key: BusinessContentLocalizedKey): string {
    if (!values) return "";
    return (
      values.localized?.[key]?.[editorLanguage] ??
      (editorLanguage === "en" ? String(values[key] ?? "") : "")
    );
  }

  function updateLocalized(key: BusinessContentLocalizedKey, value: string) {
    setValues((current) => {
      if (!current) return current;
      const existing = current.localized?.[key] ?? {
        en: String(current[key] ?? ""),
        si: "",
        ta: "",
      };
      return {
        ...current,
        ...(editorLanguage === "en" ? { [key]: value } : {}),
        localized: {
          ...current.localized,
          [key]: { ...existing, [editorLanguage]: value },
        },
      };
    });
    setSaved(false);
    setBroadcastResult(null);
  }

  async function save() {
    if (!values || reason.trim().length < 10 || saving) return;
    setSaving(true);
    setError("");
    try {
      const response = await saveBusinessContent(values, reason.trim());
      // A slow save must not replace edits made after this request was submitted.
      setValues((current) => (current === values ? response.values : current));
      setPersistedValues(response.values);
      setPersistedCampaign(broadcastCampaignState(response.values));
      queryClient.setQueryData(queryKeys.adminBusinessContent(), (current) =>
        current
          ? { ...current, values: response.values }
          : { values: response.values, defaults: response.values },
      );
      setReason((current) => (current === reason ? "" : current));
      setSaved(true);
      onSaved?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("unableLoad"));
    } finally {
      setSaving(false);
    }
  }

  async function broadcast() {
    if (broadcasting || reloadNeedsReview || campaignHasUnsavedChanges) return;
    if (!broadcastIntent && !audiencePreview) return;
    setBroadcasting(true);
    setBroadcastError("");
    setBroadcastResult(null);
    setShowBroadcastConfirm(false);
    try {
      const intent =
        broadcastIntent ??
        ({
          idempotencyKey: crypto.randomUUID(),
          ...(Object.keys(audience).length ? { audience: { ...audience } } : {}),
          expectedAudienceCount: audiencePreview!.audience_count,
        } satisfies CampaignBroadcastIntent);
      if (!broadcastIntent) {
        queryClient.setQueryDefaults(intentQueryKey, { gcTime: Infinity });
        queryClient.setQueryData(intentQueryKey, intent);
        setBroadcastIntent(intent);
        writeCampaignReloadMarker(actorId, true);
      }
      const result = await broadcastPromo(intent);
      queryClient.removeQueries({ queryKey: intentQueryKey, exact: true });
      setBroadcastIntent(null);
      setReloadNeedsReview(false);
      writeCampaignReloadMarker(actorId, false);
      setBroadcastResult(result);
    } catch (cause) {
      if (cause instanceof RequestError && (cause.status === 401 || cause.status === 403)) {
        queryClient.removeQueries({ queryKey: intentQueryKey, exact: true });
        setBroadcastIntent(null);
        setReloadNeedsReview(false);
        writeCampaignReloadMarker(actorId, false);
      }
      setBroadcastError(cause instanceof Error ? cause.message : t("unableLoad"));
    } finally {
      setBroadcasting(false);
    }
  }

  function updateAudience(key: keyof CampaignAudience, value: string) {
    if (broadcastIntent) return;
    ++audienceGeneration.current;
    setShowBroadcastConfirm(false);
    setAudience((current) => {
      const next = { ...current };
      const trimmed = value.trim();
      if (!trimmed) delete next[key];
      else if (key === "purchasedWithinDays" || key === "inactiveDays") {
        const parsed = Number(trimmed);
        if (Number.isInteger(parsed) && parsed > 0) next[key] = parsed;
        else delete next[key];
      } else next[key] = value;
      return next;
    });
    setAudiencePreview(null);
  }

  async function previewAudience() {
    if (audiencePreviewing || broadcastIntent) return;
    setAudiencePreviewing(true);
    const generation = audienceGeneration.current;
    try {
      const result = await previewPromo(Object.keys(audience).length ? audience : undefined);
      if (generation === audienceGeneration.current) setAudiencePreview(result);
    } catch (cause) {
      setBroadcastError(cause instanceof Error ? cause.message : t("unableLoad"));
    } finally {
      setAudiencePreviewing(false);
    }
  }

  const loading = contentQuery.isPending;
  const loadError =
    contentQuery.error instanceof Error
      ? contentQuery.error.message
      : contentQuery.error
        ? t("unableLoad")
        : "";

  if (loading)
    return (
      <section
        className="rounded-2xl border border-slate-200 bg-white p-6 text-sm font-semibold text-slate-500"
        aria-busy="true"
        role="status"
        aria-live="polite"
      >
        {t("loadingPortal")}
      </section>
    );
  if (!values)
    return (
      <section
        className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm font-semibold text-red-700"
        role="alert"
      >
        {error || loadError}
      </section>
    );

  const fields: Array<[keyof BusinessContentValues, string]> = [
    ["delivery_coverage", t("deliveryCoverage")],
    ["delivery_metro_dispatch", t("deliveryMetroDispatch")],
    ["delivery_outstation_dispatch", t("deliveryOutstationDispatch")],
    ["delivery_self_pickup", t("deliverySelfPickup")],
    ["warehouse_quality_message", t("warehouseQualityMessage")],
    ["supplier_assurance_description", t("supplierAssuranceDescription")],
    ["damaged_replacement_description", t("damagedReplacementDescription")],
    ["batch_traceability_description", t("batchTraceabilityDescription")],
    ["payment_disclaimer", t("paymentDisclaimer")],
    ["finance_contact_message", t("financeContactMessage")],
  ];

  const bannerUrl = currentCampaign?.promo_banner_url ?? "";
  const isBannerActive = Boolean(values.promo_banner_active);
  const languageTabs: Array<[Language, string]> = [
    ["en", t("english")],
    ["si", t("sinhala")],
    ["ta", t("tamil")],
  ];

  return (
    <section
      className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
      aria-labelledby="business-content-title"
    >
      <div className="flex items-start gap-3 border-b border-slate-100 pb-5">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">
          <Truck size={20} aria-hidden="true" />
        </span>
        <div>
          <h2 id="business-content-title" className="font-display text-xl font-black text-ink">
            {t("businessContent")}
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">
            {t("businessContentDescription")}
          </p>
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="md:col-span-2 rounded-xl border border-brand/20 bg-brand-soft/30 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-bold text-ink">{t("businessContentTranslations")}</p>
              <p className="text-xs text-slate-600">{t("businessContentTranslationsHint")}</p>
            </div>
            <div
              className="flex rounded-lg border border-slate-200 bg-white p-1"
              aria-label={t("businessContentTranslations")}
            >
              {languageTabs.map(([language, label]) => {
                const missingCount = fields.filter(
                  ([key]) =>
                    !localizedValue(key as BusinessContentLocalizedKey) && language !== "en",
                ).length;
                return (
                  <button
                    key={language}
                    type="button"
                    aria-pressed={editorLanguage === language}
                    onClick={() => setEditorLanguage(language)}
                    className={`min-h-11 rounded-md px-3 text-xs font-bold transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${editorLanguage === language ? "bg-brand-btn hover:bg-brand-btn-hover text-white" : "text-slate-600 hover:bg-slate-50"}`}
                  >
                    {label}
                    {language !== "en" && missingCount > 0 ? ` · ${missingCount}` : ""}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        {/* Promotional Hero Banner Control */}
        <div
          hidden
          aria-hidden="true"
          className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/50 p-4 md:col-span-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="text-xs font-bold text-ink">{t("promoBanner")}</label>
            <button
              type="button"
              onClick={() => setShowMediaPicker(true)}
              disabled={Boolean(broadcastIntent)}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-bold text-slate-700 shadow-2xs hover:bg-slate-50 hover:text-brand transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              <ImageIcon size={14} aria-hidden="true" />
              <span>{t("selectFromMedia")}</span>
            </button>
          </div>

          <p className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs leading-5 text-blue-800">
            {t("promoBannerUploadNote")}
          </p>

          {/* Banner Image URL */}
          <div>
            <label
              htmlFor="promo-banner-url"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              {t("promoBannerUrl")}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="promo-banner-url"
                type="text"
                value={bannerUrl}
                onChange={(event) => update("promo_banner_url", event.target.value)}
                name="promo-banner-url"
                autoComplete="url"
                placeholder="https://example.com/banner.webp"
                aria-label={t("promoBannerUrl")}
                disabled={Boolean(broadcastIntent)}
                className="min-h-11 flex-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-normal text-ink outline-none transition-[background-color,border-color,color,box-shadow] focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/10 disabled:cursor-not-allowed disabled:bg-slate-100"
              />
              {Boolean(bannerUrl) && (
                <button
                  type="button"
                  onClick={() => update("promo_banner_url", "")}
                  aria-label={t("removeBanner")}
                  disabled={Boolean(broadcastIntent)}
                  className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 text-xs font-bold text-red-700 hover:bg-red-100 transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                >
                  <Trash2 size={14} aria-hidden="true" />
                  <span>{t("removeBanner")}</span>
                </button>
              )}
            </div>
          </div>

          {/* Landing Page URL */}
          <div>
            <label
              htmlFor="promo-banner-link-url"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              {t("promoBannerLinkUrl")}
            </label>
            <input
              id="promo-banner-link-url"
              type="url"
              name="promo-banner-link-url"
              autoComplete="url"
              value={values.promo_banner_link_url ?? ""}
              onChange={(event) => update("promo_banner_link_url", event.target.value)}
              placeholder="https://alphatradecentre.com"
              aria-label={t("promoBannerLinkUrl")}
              disabled={Boolean(broadcastIntent)}
              className="min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-normal text-ink outline-none transition focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/10 disabled:cursor-not-allowed disabled:bg-slate-100"
            />
            <p className="mt-1 text-xs text-slate-400">{t("promoBannerLinkUrlHint")}</p>
          </div>

          {/* Campaign Type */}
          <div>
            <label
              htmlFor="promo-banner-campaign-type"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              {t("campaignType")}
            </label>
            <select
              id="promo-banner-campaign-type"
              name="promo-banner-campaign-type"
              autoComplete="off"
              value={values.campaign_type ?? "promotional_offers"}
              onChange={(event) => update("campaign_type", event.target.value)}
              aria-label={t("campaignType")}
              disabled={Boolean(broadcastIntent)}
              className="min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-ink outline-none transition focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/10 disabled:cursor-not-allowed disabled:bg-slate-100"
            >
              <option value="new_products">{t("campaignTypeNewProducts")}</option>
              <option value="promotional_offers">{t("campaignTypePromoOffers")}</option>
            </select>
          </div>

          <fieldset
            disabled={Boolean(broadcastIntent)}
            className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 disabled:opacity-70"
          >
            <legend className="px-1 text-sm font-extrabold text-ink">
              {t("campaignAudience")}
            </legend>
            <p className="text-xs text-slate-500">{t("campaignAudienceHint")}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  ["province", "audienceProvince"],
                  ["district", "audienceDistrict"],
                  ["businessType", "audienceBusinessType"],
                  ["purchasedCategory", "audiencePurchasedCategory"],
                  ["purchasedWithinDays", "audiencePurchasedWithinDays"],
                  ["inactiveDays", "audienceInactiveDays"],
                ] as const
              ).map(([key, labelKey]) => (
                <label key={key} className="block text-xs font-semibold text-slate-700">
                  {t(labelKey)}
                  <input
                    type={key.endsWith("Days") ? "number" : "text"}
                    min={key.endsWith("Days") ? 1 : undefined}
                    className="mt-1 block min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm font-normal text-ink outline-none focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand/10"
                    value={audience[key] ?? ""}
                    onChange={(event) => updateAudience(key, event.target.value)}
                  />
                </label>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                disabled={audiencePreviewing}
                onClick={() => void previewAudience()}
              >
                {audiencePreviewing ? t("submitting") : t("previewAudience")}
              </button>
              {audiencePreview && (
                <span className="text-xs font-semibold text-slate-700" role="status">
                  {t("audiencePreviewCount", { count: audiencePreview.audience_count })}
                </span>
              )}
            </div>
          </fieldset>

          {/* Active Toggle */}
          <label className="flex min-h-11 items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-bold text-ink cursor-pointer">
            <span>{t("promoBannerActive")}</span>
            <input
              type="checkbox"
              checked={isBannerActive}
              onChange={(event) => update("promo_banner_active", event.target.checked)}
              disabled={Boolean(broadcastIntent)}
              className="size-5 accent-brand"
            />
          </label>

          {/* Banner Preview */}
          {Boolean(bannerUrl) && (
            <div className="relative aspect-21/9 max-h-48 w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
              <img
                src={bannerUrl}
                alt={t("promoBanner")}
                className="size-full object-cover"
                width={1200}
                height={514}
              />
            </div>
          )}

          {/* Broadcast Button */}
          <div className="flex flex-col gap-3 border-t border-slate-100 pt-4">
            {broadcastIntent && (
              <p
                className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold text-amber-900"
                role="status"
              >
                {t("campaignBroadcastPending")}
              </p>
            )}
            {reloadNeedsReview && !broadcastIntent && (
              <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold text-amber-900">
                <p role="alert">{t("campaignBroadcastReloadWarning")}</p>
                <button
                  type="button"
                  onClick={() => {
                    writeCampaignReloadMarker(actorId, false);
                    setReloadNeedsReview(false);
                  }}
                  className="min-h-11 rounded-lg border border-amber-300 bg-white px-3 font-bold text-amber-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600"
                >
                  {t("campaignBroadcastConfirmNoPriorJob")}
                </button>
              </div>
            )}
            <div className="flex items-start gap-3">
              <div className="flex-1">
                <p className="text-sm font-bold text-ink">{t("broadcastSelectedBuyers")}</p>
                <p className="text-xs text-slate-500 mt-0.5">
                  {broadcastIntent
                    ? t("campaignBroadcastPending")
                    : campaignHasUnsavedChanges
                      ? t("saveCampaignBeforeBroadcast")
                      : isBannerActive
                        ? values.campaign_type === "new_products"
                          ? t("campaignTypeNewProducts")
                          : t("campaignTypePromoOffers")
                        : t("broadcastInactiveBanner")}
                </p>
              </div>
              <button
                type="button"
                disabled={
                  reloadNeedsReview ||
                  (!broadcastIntent && (!isBannerActive || !bannerUrl || !audiencePreview)) ||
                  broadcasting ||
                  campaignHasUnsavedChanges
                }
                onClick={() => {
                  setBroadcastResult(null);
                  setBroadcastError("");
                  setShowBroadcastConfirm(true);
                }}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-brand-btn px-4 text-xs font-extrabold text-white transition hover:bg-brand-btn-hover disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
              >
                <Radio size={14} aria-hidden="true" />
                <span>
                  {broadcastIntent ? t("retryCampaignBroadcast") : t("broadcastSelectedBuyers")}
                </span>
              </button>
            </div>

            {broadcastResult && broadcastResult.status === "completed" && (
              <p
                className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-semibold text-emerald-800"
                role="status"
              >
                {t("broadcastSuccess")
                  .replace("{sms}", String(broadcastResult.sms_queued))
                  .replace("{email}", String(broadcastResult.emails_queued))
                  .replace("{notifications}", String(broadcastResult.notifications_created))}
              </p>
            )}
            {broadcastResult && ["queued", "processing"].includes(broadcastResult.status) && (
              <p
                className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs font-semibold text-blue-800"
                role="status"
              >
                {t("broadcastQueued").replace("{count}", String(broadcastResult.processed_count))}
              </p>
            )}
            {broadcastError && (
              <p
                className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700"
                role="alert"
              >
                {broadcastError}
              </p>
            )}
          </div>
        </div>

        {(["delivery_enabled", "free_delivery_enabled", "pickup_enabled"] as const).map((key) => (
          <label
            key={key}
            className="flex min-h-11 items-center justify-between gap-4 rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-bold text-ink"
          >
            <span>
              {t(
                key === "delivery_enabled"
                  ? "deliveryEnabled"
                  : key === "free_delivery_enabled"
                    ? "freeDeliveryEnabled"
                    : "pickupEnabled",
              )}
            </span>
            <input
              type="checkbox"
              checked={values[key]}
              onChange={(event) => update(key, event.target.checked)}
              className="size-5 accent-brand"
            />
          </label>
        ))}
        <label className="space-y-1.5 text-sm font-bold text-ink md:col-span-2">
          <span>{t("deliveryHeadline")}</span>
          <input
            name="delivery-headline"
            autoComplete="off"
            value={localizedValue("delivery_headline")}
            onChange={(event) => updateLocalized("delivery_headline", event.target.value)}
            className="min-h-11 w-full rounded-xl border border-slate-200 px-3 font-normal text-ink outline-none transition focus-visible:border-brand focus-visible:ring-4 focus-visible:ring-brand/10"
          />
        </label>
        <label className="flex min-h-11 items-center justify-between gap-4 rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-bold text-ink md:col-span-2">
          <span>{t("supportMobileEnabled")}</span>
          <input
            type="checkbox"
            checked={values.support_mobile_enabled}
            onChange={(event) => update("support_mobile_enabled", event.target.checked)}
            className="size-5 accent-brand"
          />
        </label>
        <label className="space-y-1.5 text-sm font-bold text-ink md:col-span-2">
          <span>{t("supportMobileNumber")}</span>
          <input
            name="support-mobile-number"
            autoComplete="tel"
            type="tel"
            inputMode="tel"
            value={values.support_mobile_number}
            onChange={(event) => update("support_mobile_number", event.target.value)}
            className="min-h-11 w-full rounded-xl border border-slate-200 px-3 font-normal text-ink outline-none transition focus-visible:border-brand focus-visible:ring-4 focus-visible:ring-brand/10"
          />
        </label>
        <label className="space-y-1.5 text-sm font-bold text-ink md:col-span-2">
          <span>{t("deliveryFreeThreshold")}</span>
          <input
            name="delivery-free-threshold"
            autoComplete="off"
            type="number"
            min="0"
            step="1000"
            value={values.delivery_free_threshold}
            onChange={(event) => update("delivery_free_threshold", event.target.value)}
            className="min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3 font-normal text-ink outline-none transition focus-visible:border-brand focus-visible:ring-4 focus-visible:ring-brand/10"
          />
          <small className="block font-normal text-slate-500">
            {formatCurrency(values.delivery_free_threshold)} {t("freeDelivery")}
          </small>
        </label>
        {fields.map(([key, label]) => (
          <label key={key} className="space-y-1.5 text-sm font-bold text-ink md:col-span-2">
            <span>{label}</span>
            <textarea
              name={key}
              autoComplete="off"
              rows={key === "delivery_coverage" ? 3 : 2}
              value={localizedValue(key as BusinessContentLocalizedKey)}
              onChange={(event) =>
                updateLocalized(key as BusinessContentLocalizedKey, event.target.value)
              }
              className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2.5 font-normal leading-6 text-ink outline-none transition focus-visible:border-brand focus-visible:ring-4 focus-visible:ring-brand/10"
            />
          </label>
        ))}
      </div>
      <PromotionWorkflowSection />
      <div className="grid gap-3 border-t border-slate-100 pt-5 sm:grid-cols-[1fr_auto] sm:items-end">
        <label className="space-y-1.5 text-sm font-bold text-ink">
          <span>{t("contentChangeReason")}</span>
          <textarea
            name="content-change-reason"
            autoComplete="off"
            rows={2}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={t("contentChangeReason")}
            className="w-full resize-y rounded-xl border border-slate-200 px-3 py-2.5 font-normal text-ink outline-none transition focus-visible:border-brand focus-visible:ring-4 focus-visible:ring-brand/10"
          />
        </label>
        <AsyncButton
          type="button"
          pending={saving}
          pendingLabel={t("submitting")}
          disabled={reason.trim().length < 10}
          onClick={() => void save()}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-btn px-5 text-sm font-extrabold text-white transition hover:bg-brand-btn-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Save size={17} aria-hidden="true" />
          {t("saveBusinessContent")}
        </AsyncButton>
      </div>
      {error && (
        <p
          className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700"
          role="alert"
        >
          {error}
        </p>
      )}
      {saved && !dirty && (
        <p
          className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-800"
          role="status"
        >
          {t("businessContentSaved")}
        </p>
      )}

      {showMediaPicker && (
        <MediaPickerModal
          multiple={false}
          selectedUrls={bannerUrl ? [bannerUrl] : []}
          onSelect={(urls) => {
            if (urls[0]) update("promo_banner_url", urls[0]);
            setShowMediaPicker(false);
          }}
          onClose={() => setShowMediaPicker(false)}
        />
      )}

      {/* Broadcast Confirmation Dialog */}
      {showBroadcastConfirm && (
        <Dialog
          kicker={t("businessContent")}
          title={t("broadcastConfirmTitle")}
          closeLabel={t("close")}
          onClose={() => !broadcasting && setShowBroadcastConfirm(false)}
        >
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">
                <Radio size={18} aria-hidden="true" />
              </span>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              {broadcastIntent ? t("campaignBroadcastRetryDesc") : t("campaignDeliveryEligibility")}
            </p>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1 text-xs text-slate-700">
              <div>
                <span className="font-bold">{t("campaignType")}:</span>{" "}
                {persistedCampaign?.campaign_type === "new_products"
                  ? t("campaignTypeNewProducts")
                  : t("campaignTypePromoOffers")}
              </div>
              {persistedCampaign?.promo_banner_link_url && (
                <div>
                  <span className="font-bold">{t("landingUrl")}</span>{" "}
                  {persistedCampaign.promo_banner_link_url}
                </div>
              )}
              <div>
                <span className="font-bold">{t("campaignAudience")}:</span>{" "}
                {broadcastIntent
                  ? t("audiencePreviewCount", { count: broadcastIntent.expectedAudienceCount })
                  : audiencePreview
                    ? t("audiencePreviewCount", { count: audiencePreview.audience_count })
                    : t("audienceAllActive")}
                {Object.entries(broadcastIntent?.audience ?? audience).map(([key, value]) => (
                  <div key={key}>
                    {t(
                      (
                        {
                          province: "audienceProvince",
                          district: "audienceDistrict",
                          businessType: "audienceBusinessType",
                          purchasedCategory: "audiencePurchasedCategory",
                          purchasedWithinDays: "audiencePurchasedWithinDays",
                          inactiveDays: "audienceInactiveDays",
                        } as const
                      )[key as keyof CampaignAudience],
                    )}
                    : {value}
                  </div>
                ))}
              </div>
            </div>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setShowBroadcastConfirm(false)}
                className="flex-1 min-h-11 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                {t("cancel")}
              </button>
              <AsyncButton
                type="button"
                pending={broadcasting}
                pendingLabel={t("submitting")}
                onClick={() => void broadcast()}
                className="flex-1 min-h-11 rounded-xl bg-brand-btn text-xs font-extrabold text-white hover:bg-brand-btn-hover transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
              >
                {broadcastIntent ? t("retryCampaignBroadcast") : t("broadcastSelectedBuyers")}
              </AsyncButton>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  );
}
