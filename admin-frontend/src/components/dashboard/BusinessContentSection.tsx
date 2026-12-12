import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  CalendarDays,
  ChartColumn,
  ChevronDown,
  History,
  LayoutGrid,
  Link2,
  Megaphone,
  MessageCircle,
  PanelsTopLeft,
  Plus,
  Save,
  Send,
} from "lucide-react";
import {
  AsyncButton,
  useLanguage,
  useEffectiveAccess,
  queryKeys,
  type BusinessContentLocalizedKey,
  type Language,
} from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { getAccessTokenClaims, useAuth } from "@alphatrade/shared/auth";
import { saveBusinessContent, type BusinessContentValues } from "@/api/businessContent";
import { useAdminBusinessContent } from "@/hooks/useAdminData";
import {
  MARKETING_TABS,
  WHATSAPP_VIEWS,
  readAdminQuery,
  updateAdminQuery,
  type MarketingTab,
} from "./adminDashboardQuery";
import PromotionWorkflowSection from "./PromotionWorkflowSection";
import WhatsAppCampaignPanel from "./WhatsAppCampaignPanel";
import WhatsAppConnectionPanel from "./WhatsAppConnectionPanel";
import WhatsAppInboxPanel from "./WhatsAppInboxPanel";

type Props = {
  onSaved?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  marketingRevisionId?: string | null;
  onReturnToMarketingHistory?: () => void;
};

const tabLabels = {
  overview: "overview",
  "quick-publish": "marketingQuickPublish",
  calendar: "promotionSchedule",
  history: "facebookHistoryTitle",
  performance: "promotionMetricsTitle",
  connections: "facebookConnectionCentreTitle",
  whatsapp: "whatsappChannelTitle",
  "website-content": "businessContent",
} as const;

const tabIcons = {
  overview: LayoutGrid,
  "quick-publish": Send,
  calendar: CalendarDays,
  history: History,
  performance: ChartColumn,
  connections: Link2,
  whatsapp: MessageCircle,
  "website-content": PanelsTopLeft,
};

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

export default function BusinessContentSection({
  onSaved,
  onDirtyChange,
  marketingRevisionId,
  onReturnToMarketingHistory,
}: Props) {
  const { t, formatCurrency } = useLanguage();
  const queryClient = useQueryClient();
  const location = useLocation();
  const navigate = useNavigate();
  const access = useEffectiveAccess();
  const { user } = useAuth();
  const claims = getAccessTokenClaims();
  const normalMarketingAccess =
    access.state === "ready" &&
    access.can("business.settings.manage") &&
    !claims.support_session_id;
  const whatsappScope = JSON.stringify([
    access.principalKey,
    access.data?.access_version,
    claims.super_admin_elevated_until,
  ]);
  const marketing = readAdminQuery(new URLSearchParams(location.search));
  const tab = marketing.marketingTab;
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsButton = useRef<HTMLButtonElement>(null);
  const toolsId = useId();
  const ActiveIcon = tabIcons[tab];
  useLayoutEffect(() => setToolsOpen(false), [tab]);
  const website = tab === "website-content";
  const contentQuery = useAdminBusinessContent(website);
  const tabDestination = (marketingTab: MarketingTab) => ({
    pathname: location.pathname,
    search: updateAdminQuery(location.search, {
      marketingTab,
      marketingView: undefined,
      ...(marketingTab !== tab && ["quick-publish", "calendar", "history"].includes(marketingTab)
        ? { marketingRevisionId: undefined, marketingProductId: undefined }
        : {}),
    }),
  });
  const [values, setValues] = useState<BusinessContentValues | null>(null);
  const [persistedValues, setPersistedValues] = useState<BusinessContentValues | null>(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [reasonInvalid, setReasonInvalid] = useState(false);
  const [whatsappDirty, setWhatsAppDirty] = useState(false);
  const [promotionDirty, setPromotionDirty] = useState(false);
  const [savedQuickRevision, setSavedQuickRevision] = useState<string | null>();
  const reasonErrorId = useId();
  const [editorLanguage, setEditorLanguage] = useState<Language>("en");
  const dirty = Boolean(
    values &&
    persistedValues &&
    (JSON.stringify(normalizedBusinessContent(values)) !==
      JSON.stringify(normalizedBusinessContent(persistedValues)) ||
      reason.trim()),
  );

  useLayoutEffect(() => {
    onDirtyChange?.(dirty || promotionDirty || whatsappDirty);
  }, [dirty, onDirtyChange, promotionDirty, whatsappDirty]);

  useLayoutEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  useEffect(() => {
    if (savedQuickRevision === undefined || dirty || promotionDirty) return;
    // Navigation can commit a render later. Retain the confirmed revision until
    // the URL matches, so the previous route cannot reset the editor or its review.
    if (
      tab !== "quick-publish" ||
      ((marketingRevisionId ?? null) === savedQuickRevision && !marketing.marketingProductId)
    ) {
      setSavedQuickRevision(undefined);
      return;
    }
    const search = updateAdminQuery(location.search, {
      marketingRevisionId: savedQuickRevision ?? undefined,
      marketingProductId: undefined,
    });
    navigate({ pathname: location.pathname, search }, { replace: true });
  }, [
    dirty,
    location.pathname,
    location.search,
    marketing.marketingProductId,
    marketingRevisionId,
    navigate,
    promotionDirty,
    savedQuickRevision,
    tab,
  ]);

  useEffect(() => {
    if (!dirty && !promotionDirty && !whatsappDirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [dirty, promotionDirty, whatsappDirty]);

  useEffect(() => {
    if (website && contentQuery.data) {
      setValues((current) => current ?? contentQuery.data.values);
      setPersistedValues((current) => current ?? contentQuery.data.values);
    }
  }, [contentQuery.data, website]);

  useEffect(() => {
    if (website) return;
    setValues(null);
    setPersistedValues(null);
    setReason("");
    setReasonInvalid(false);
    setError("");
    setSaved(false);
  }, [website]);

  function update(key: keyof BusinessContentValues, value: string | boolean) {
    setValues((current) =>
      current
        ? { ...current, [key]: key === "delivery_free_threshold" ? Number(value) : value }
        : current,
    );
    setSaved(false);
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
  }

  async function save() {
    if (!values || saving) return;
    const explanation = reason.trim();
    setError("");
    setSaved(false);
    const length = [...explanation].length;
    if (explanation.includes("\0") || length < 10 || length > 500) {
      setReasonInvalid(true);
      return;
    }
    setSaving(true);
    setReasonInvalid(false);
    try {
      const response = await saveBusinessContent(values, explanation);
      // A slow save must not replace edits made after this request was submitted.
      setValues((current) => (current === values ? response.values : current));
      setPersistedValues(response.values);
      queryClient.setQueryData(queryKeys.adminBusinessContent(), (current) =>
        current
          ? { ...current, values: response.values }
          : { values: response.values, defaults: response.values },
      );
      setReason((current) => (current === reason ? "" : current));
      setSaved(true);
      onSaved?.();
    } catch (cause) {
      if (
        cause instanceof RequestError &&
        cause.fieldErrors.some(({ field }) => field === "reason")
      ) {
        setReasonInvalid(true);
      } else {
        const key =
          cause instanceof RequestError && [401, 403].includes(cause.status)
            ? "accessForbidden"
            : cause instanceof RequestError && cause.status === 422
              ? "businessContentRejected"
              : "businessContentUnconfirmed";
        setError(t(key));
      }
    } finally {
      setSaving(false);
    }
  }

  const loading = contentQuery.isPending;
  const denied =
    contentQuery.error instanceof RequestError && [401, 403].includes(contentQuery.error.status);

  const websiteLoading = loading ? (
    <section
      className="rounded-2xl border border-slate-200 bg-white p-6 text-sm font-semibold text-slate-500"
      aria-busy="true"
      role="status"
      aria-live="polite"
    >
      {t("loadingPortal")}
    </section>
  ) : null;
  const websiteError =
    !loading && (!values || denied) ? (
      <section className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm font-semibold text-red-700">
        <p role="alert">{t(denied ? "accessForbidden" : "businessContentReadFailed")}</p>
        {!denied && (
          <button
            type="button"
            className="min-h-11 font-semibold"
            onClick={() => void contentQuery.refetch()}
          >
            {t("retry")}
          </button>
        )}
      </section>
    ) : null;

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

  const languageTabs: Array<[Language, string]> = [
    ["en", t("english")],
    ["si", t("sinhala")],
    ["ta", t("tamil")],
  ];

  return (
    <section
      className="min-w-0 space-y-5 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-6"
      aria-labelledby="marketing-hub-title"
    >
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 pb-4">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">
          <Megaphone size={20} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="marketing-hub-title" className="font-display text-xl font-black text-ink">
            {t("marketingHub")}
          </h2>
          {tab === "overview" && (
            <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">
              {t("businessContentDescription")}
            </p>
          )}
        </div>
        {tab === "overview" && normalMarketingAccess && (
          <Link
            to={tabDestination("quick-publish")}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand-btn px-4 py-2 text-sm font-bold text-white shadow-sm focus-visible:ring-2 focus-visible:ring-brand sm:w-auto"
          >
            <Plus size={18} aria-hidden="true" />
            {t("quickPostCreate")}
          </Link>
        )}
      </div>
      <nav
        className="min-w-0"
        aria-label={t("marketingHub")}
        onKeyDown={(event) => {
          if (event.key === "Escape" && toolsOpen) {
            event.preventDefault();
            setToolsOpen(false);
            toolsButton.current?.focus();
          }
        }}
      >
        <button
          ref={toolsButton}
          type="button"
          onClick={() => setToolsOpen(!toolsOpen)}
          aria-expanded={toolsOpen}
          aria-controls={toolsId}
          className="flex min-h-12 w-full items-center gap-2 rounded-xl border border-brand/20 bg-brand-soft px-3 py-2 text-left text-sm font-bold text-brand-dark focus-visible:outline-2 focus-visible:outline-brand lg:hidden"
        >
          <ActiveIcon size={18} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{t(tabLabels[tab])}</span>
          <span className="max-w-[40%] text-right text-xs [overflow-wrap:anywhere]">
            {t("marketingAllTools")}
          </span>
          <ChevronDown
            size={16}
            aria-hidden="true"
            className={`shrink-0 motion-safe:transition-transform ${toolsOpen ? "rotate-180" : ""}`}
          />
        </button>
        <div
          id={toolsId}
          className={`min-w-0 grid-cols-2 gap-1.5 sm:grid-cols-3 lg:mt-0 lg:grid lg:grid-cols-4 ${toolsOpen ? "mt-2 grid" : "hidden"}`}
        >
          {MARKETING_TABS.filter((item) => item !== "whatsapp" || normalMarketingAccess).map(
            (item) => {
              const Icon = tabIcons[item];
              return (
                <Link
                  key={item}
                  to={tabDestination(item)}
                  aria-current={item === tab ? "page" : undefined}
                  onClick={(event) => {
                    if (
                      toolsOpen &&
                      event.button === 0 &&
                      !event.metaKey &&
                      !event.ctrlKey &&
                      !event.shiftKey &&
                      !event.altKey
                    ) {
                      setToolsOpen(false);
                      toolsButton.current?.focus();
                    }
                  }}
                  className="flex min-h-12 min-w-0 items-center gap-2 rounded-xl border border-transparent bg-surface-muted px-2.5 py-2 text-[13px] font-semibold leading-snug text-slate-700 hover:border-brand/30 hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-brand aria-[current=page]:border-brand/30 aria-[current=page]:bg-brand-soft aria-[current=page]:text-brand-dark motion-safe:transition-colors"
                >
                  <Icon size={17} aria-hidden="true" className="shrink-0" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{t(tabLabels[item])}</span>
                </Link>
              );
            },
          )}
        </div>
      </nav>
      {tab === "whatsapp" &&
        normalMarketingAccess &&
        (() => {
          const view = marketing.whatsappView;
          const canReadBuyers = access.can("buyers.read");
          const canViewAnalytics =
            canReadBuyers && access.can("orders.read") && access.can("reports.read");
          const labels = {
            overview: "overview",
            connection: "whatsappChannelCheck",
            inbox: "whatsappInboxTitle",
            templates: "whatsappChannelTemplates",
            campaigns: "whatsappCampaigns",
            analytics: "whatsappAnalyticsTitle",
          } as const;
          const allowedViews = WHATSAPP_VIEWS.filter((item) =>
            item === "analytics"
              ? canViewAnalytics
              : !["inbox", "campaigns"].includes(item) || canReadBuyers,
          );
          const destination = (updates: Parameters<typeof updateAdminQuery>[1]) =>
            `?${updateAdminQuery(location.search, updates)}`;
          return (
            <>
              <nav className="flex flex-wrap gap-2" aria-label={t("whatsappChannelTitle")}>
                {allowedViews.map((item) => (
                  <Link
                    key={item}
                    to={destination({ whatsappView: item })}
                    aria-current={item === view ? "page" : undefined}
                    className="btn-secondary inline-flex min-h-11 items-center aria-[current=page]:bg-brand-soft"
                  >
                    {t(labels[item])}
                  </Link>
                ))}
              </nav>
              {(view === "overview" ||
                view === "connection" ||
                view === "templates" ||
                (view === "analytics" && canViewAnalytics)) && (
                <WhatsAppConnectionPanel
                  key={whatsappScope}
                  canViewAnalytics={canViewAnalytics}
                  scope={whatsappScope}
                  view={view}
                />
              )}
              {view === "campaigns" && canReadBuyers && (
                <WhatsAppCampaignPanel
                  key={whatsappScope}
                  scope={whatsappScope}
                  page={marketing.whatsappCampaignPage}
                  selected={marketing.whatsappCampaignId ?? ""}
                  onPageChange={(page) =>
                    navigate(
                      destination({ whatsappCampaignPage: page, whatsappCampaignId: undefined }),
                    )
                  }
                  onSelectionChange={(id) => navigate(destination({ whatsappCampaignId: id }))}
                />
              )}
              {(view === "overview" || view === "inbox") && canReadBuyers && (
                <WhatsAppInboxPanel
                  key={`${whatsappScope}:${marketing.whatsappConversationId ?? ""}`}
                  actorId={user?.id}
                  canManage={access.can("orders.manage")}
                  canRecoverAssignment={access.can("staff.manage")}
                  scope={whatsappScope}
                  selection={marketing.whatsappConversationId}
                  onDirtyChange={setWhatsAppDirty}
                  assignment={marketing.whatsappAssignment}
                  onAssignmentChange={
                    view === "inbox"
                      ? (assignment) =>
                          navigate(
                            destination({
                              whatsappAssignment: assignment,
                              whatsappConversationId: undefined,
                            }),
                          )
                      : undefined
                  }
                  destination={(id) => destination({ whatsappConversationId: id })}
                />
              )}
              {!allowedViews.includes(view) && <p role="alert">{t("whatsappChannelPermission")}</p>}
            </>
          );
        })()}
      {tab === "calendar" && (
        <Link
          className="inline-flex min-h-11 items-center font-semibold text-brand underline"
          to={{
            pathname: location.pathname,
            search: updateAdminQuery(location.search, {
              marketingView: marketing.campaignDrafts ? undefined : "campaigns",
              marketingRevisionId: undefined,
              marketingProductId: undefined,
            }),
          }}
        >
          {t(marketing.campaignDrafts ? "promotionSchedule" : "promotionWorkflow")}
        </Link>
      )}
      <PromotionWorkflowSection
        tab={marketing.campaignDrafts ? "campaigns" : tab}
        requestedProductId={
          savedQuickRevision === undefined ? (marketing.marketingProductId ?? undefined) : undefined
        }
        requestedRevisionId={
          tab === "quick-publish" && savedQuickRevision !== undefined
            ? (savedQuickRevision ?? undefined)
            : (marketingRevisionId ?? undefined)
        }
        publishingLanguage={marketing.marketingLanguage}
        onPublishingLanguageChange={(marketingLanguage) => {
          // Keep the same editor and saved selection when changing caption language.
          const search = updateAdminQuery(location.search, { marketingLanguage });
          navigate({ pathname: location.pathname, search });
        }}
        websiteDirty={dirty || saving}
        onNewQuickDraft={() => setSavedQuickRevision(null)}
        onRevisionSaved={
          tab === "quick-publish"
            ? (revision) => setSavedQuickRevision(revision.revisionId)
            : undefined
        }
        onDirtyChange={setPromotionDirty}
        onReturnToHistory={onReturnToMarketingHistory}
      />
      {website &&
        (websiteLoading ||
          websiteError ||
          (values && (
            <>
              {contentQuery.isError && (
                <p role="status" className="text-sm text-amber-900">
                  {t("businessContentReadFailed")}
                </p>
              )}
              <div className="grid gap-4 md:grid-cols-2">
                <div className="md:col-span-2 rounded-xl border border-brand/20 bg-brand-soft/30 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-ink">
                        {t("businessContentTranslations")}
                      </p>
                      <p className="text-xs text-slate-600">
                        {t("businessContentTranslationsHint")}
                      </p>
                    </div>
                    <div
                      className="flex rounded-lg border border-slate-200 bg-white p-1"
                      aria-label={t("businessContentTranslations")}
                    >
                      {languageTabs.map(([language, label]) => {
                        const missingCount = fields.filter(
                          ([key]) =>
                            !localizedValue(key as BusinessContentLocalizedKey) &&
                            language !== "en",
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
                {(["delivery_enabled", "free_delivery_enabled", "pickup_enabled"] as const).map(
                  (key) => (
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
                  ),
                )}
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
              <div className="grid gap-3 border-t border-slate-100 pt-5 sm:grid-cols-[1fr_auto] sm:items-end">
                <label className="space-y-1.5 text-sm font-bold text-ink">
                  <span>{t("contentChangeReason")}</span>
                  <textarea
                    name="content-change-reason"
                    autoComplete="off"
                    rows={2}
                    value={reason}
                    onChange={(event) => {
                      setReason(event.target.value);
                      setReasonInvalid(false);
                    }}
                    maxLength={500}
                    aria-invalid={reasonInvalid || undefined}
                    aria-describedby={reasonInvalid ? reasonErrorId : undefined}
                    placeholder={t("contentChangeReason")}
                    className="w-full resize-y rounded-xl border border-slate-200 px-3 py-2.5 font-normal text-ink outline-none transition focus-visible:border-brand focus-visible:ring-4 focus-visible:ring-brand/10"
                  />
                </label>
                <AsyncButton
                  type="button"
                  pending={saving}
                  pendingLabel={t("submitting")}
                  onClick={() => void save()}
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-btn px-5 text-sm font-extrabold text-white transition hover:bg-brand-btn-hover disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Save size={17} aria-hidden="true" />
                  {t("saveBusinessContent")}
                </AsyncButton>
              </div>
              {reasonInvalid && (
                <p id={reasonErrorId} role="alert" className="text-red-800">
                  {t("promotionReasonInvalid")}
                </p>
              )}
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
            </>
          )))}
    </section>
  );
}
