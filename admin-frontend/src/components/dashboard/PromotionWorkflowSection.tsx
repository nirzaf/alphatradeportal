import ActionReason, { isValidActionReason } from "./ActionReason";
import { useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import { Copy, Image as ImageIcon, Megaphone, Send, ShieldCheck } from "lucide-react";
import { useAuth } from "@alphatrade/shared/auth";
import { Dialog, resolvePortalUrl, useLanguage, type TranslationKey } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { notificationDestinationHref } from "@alphatrade/shared/api/notification-destinations";
import type { CampaignAudience } from "@/api/businessContent";
import { getPromoBroadcastJob, type CampaignJobResponse } from "@/api/businessContent";
import type { MarketingTab } from "./adminDashboardQuery";
import { QuickPostPreview, QuickPublishEditor } from "./QuickPublishEditor";
import FacebookPagePublishing, { type QuickReview } from "./FacebookPagePublishing";
import PromotionOutcomesPanel from "./PromotionOutcomesPanel";
import {
  buildMarketingCaptionTemplate,
  MARKETING_CAPTION_TEMPLATE_IDS,
  marketingCaptionTemplateNameKey,
  type MarketingCaptionTemplateId,
} from "./marketingCaptionTemplates";
import { colomboInputToUtc } from "./scheduledOfferForm";
import {
  broadcastPromotion,
  cancelPromotionSchedule,
  createPromotionRevision,
  getPromotionRevision,
  getPromotionProduct,
  listPromotionProducts,
  listPromotions,
  previewPromotionAudience,
  reviewPromotionRevision,
  schedulePromotionBanner,
  submitPromotionRevision,
  updatePromotionRevision,
  type PromotionBroadcastIntent,
  type PromotionList,
  type PromotionProductOption,
  type PromotionRevision,
  type PromotionRevisionDraft,
} from "@/api/promotions";

type AudiencePreview = {
  revisionId: string;
  contentHash: string;
  count: number;
};

const audienceFields = [
  ["province", "audienceProvince"],
  ["district", "audienceDistrict"],
  ["businessType", "audienceBusinessType"],
  ["purchasedCategory", "audiencePurchasedCategory"],
  ["purchasedWithinDays", "audiencePurchasedWithinDays"],
  ["inactiveDays", "audienceInactiveDays"],
] as const;
type AudienceField = (typeof audienceFields)[number][0];
type AudienceInputs = Record<AudienceField, string>;

function buyerPromotionUrl(revision: PromotionRevision): string {
  const path = notificationDestinationHref(
    { kind: "product", productId: revision.productId },
    "buyer",
  );
  const url = new URL(path, resolvePortalUrl("buyer"));
  url.hash = new URLSearchParams({ promotion: revision.revisionId }).toString();
  return url.toString();
}

const emptyAudienceInputs: AudienceInputs = {
  province: "",
  district: "",
  businessType: "",
  purchasedCategory: "",
  purchasedWithinDays: "",
  inactiveDays: "",
};

function audienceInputs(value: CampaignAudience = {}): AudienceInputs {
  return {
    province: value.province ?? "",
    district: value.district ?? "",
    businessType: value.businessType ?? "",
    purchasedCategory: value.purchasedCategory ?? "",
    purchasedWithinDays: value.purchasedWithinDays?.toString() ?? "",
    inactiveDays: value.inactiveDays?.toString() ?? "",
  };
}

function normalizeAudience(value: AudienceInputs): {
  audience: CampaignAudience;
  invalid: AudienceField | null;
} {
  const result: CampaignAudience = {};
  for (const [key] of audienceFields) {
    const entry = value[key].trim();
    if (!entry) continue;
    if (key === "purchasedWithinDays" || key === "inactiveDays") {
      const days = Number(entry);
      if (!Number.isSafeInteger(days) || days < 1 || days > 3650)
        return { audience: result, invalid: key };
      result[key] = days;
    } else {
      const maximumLength = key === "purchasedCategory" ? 100 : 80;
      if ([...entry].length > maximumLength) return { audience: result, invalid: key };
      result[key] = entry;
    }
  }
  return { audience: result, invalid: null };
}

function intentStorageKey(actorId: number) {
  return `atc:admin:promotion-broadcast:${actorId}`;
}

function readIntent(actorId: number): PromotionBroadcastIntent | null {
  try {
    const value = window.sessionStorage.getItem(intentStorageKey(actorId));
    if (!value) return null;
    const parsed = JSON.parse(value) as PromotionBroadcastIntent;
    if (
      !parsed.idempotencyKey ||
      !parsed.promotionRevisionId ||
      !Number.isInteger(parsed.expectedAudienceCount) ||
      parsed.expectedAudienceCount < 0
    )
      return null;
    return parsed;
  } catch {
    return null;
  }
}

function colomboInput(date: Date): string {
  const formatted = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
  return formatted.replace(" ", "T");
}

function formatColombo(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Colombo",
  }).format(new Date(value));
}

function promotionOperationStorageKey(actorId: number, scope: string): string {
  return `atc:admin:promotion-operation:${actorId}:${scope}`;
}

function getPromotionOperationId(actorId: number, scope: string): string {
  const key = promotionOperationStorageKey(actorId, scope);
  try {
    const existing = window.sessionStorage.getItem(key);
    if (existing && /^[0-9a-f-]{36}$/i.test(existing)) return existing;
    const operationId = crypto.randomUUID();
    window.sessionStorage.setItem(key, operationId);
    return operationId;
  } catch {
    return crypto.randomUUID();
  }
}

function clearPromotionOperation(actorId: number, scope: string): void {
  try {
    window.sessionStorage.removeItem(promotionOperationStorageKey(actorId, scope));
  } catch {
    // The server remains the source of truth when browser storage is unavailable.
  }
}

function hasDefinitiveClientResponse(cause: unknown): boolean {
  if (!cause || typeof cause !== "object" || !("status" in cause)) return false;
  const status = (cause as { status?: unknown }).status;
  return (
    typeof status === "number" && status >= 400 && status < 500 && status !== 408 && status !== 429
  );
}

const promotionRejections: Partial<Record<string, TranslationKey>> = {
  INDEPENDENT_REVIEW_REQUIRED: "promotionIndependentReviewRequired",
  PROMOTION_PRODUCT_NOT_FOUND: "promotionProductUnavailable",
  PROMOTION_PRODUCT_NOT_ACTIVE: "promotionProductUnavailable",
  PROMOTION_PRODUCT_IMAGE_REQUIRED: "promotionProductUnavailable",
  PROMOTION_VERSION_CONFLICT: "promotionRevisionChanged",
  PROMOTION_REVISION_NOT_DRAFT: "promotionRevisionChanged",
  PROMOTION_REVIEW_STATE_CONFLICT: "promotionRevisionChanged",
  PROMOTION_APPROVAL_REQUIRED: "promotionRevisionChanged",
  PROMOTION_REVISION_NOT_FOUND: "promotionRevisionChanged",
  PROMOTION_SCHEDULE_VERSION_CONFLICT: "promotionScheduleChanged",
  PROMOTION_SCHEDULE_OVERLAP: "promotionScheduleOverlap",
  PROMOTION_SCHEDULE_MUST_START_IN_FUTURE: "promotionScheduleFuture",
  PROMOTION_OPERATION_CONFLICT: "promotionRevisionChanged",
};

function promotionErrorKey(cause: unknown, fallback: TranslationKey): TranslationKey {
  if (!(cause instanceof RequestError)) return fallback;
  if (cause.code && Object.hasOwn(promotionRejections, cause.code))
    return promotionRejections[cause.code]!;
  if (cause.status === 401 || cause.status === 403) return "accessForbidden";
  return hasDefinitiveClientResponse(cause) ? "promotionActionRejected" : fallback;
}

type WorkflowProps = {
  onDirtyChange?: (dirty: boolean) => void;
  requestedRevisionId?: string;
  requestedProductId?: number;
  onReturnToHistory?: () => void;
  tab?: MarketingTab | "campaigns";
  publishingLanguage?: "en" | "ta" | "si";
  onPublishingLanguageChange?: (value: "en" | "ta" | "si") => void;
  websiteDirty?: boolean;
  onNewQuickDraft?: () => void;
  onRevisionSaved?: (revision: PromotionRevision) => void;
};

export default function PromotionWorkflowSection(props: WorkflowProps) {
  const { user } = useAuth();
  const actorId = user?.id ?? 0;
  const isAdmin = user?.role === "admin" || user?.role === "super_admin";
  return <PromotionWorkflow key={actorId} actorId={actorId} isAdmin={isAdmin} {...props} />;
}

function PromotionWorkflow({
  actorId,
  isAdmin,
  onDirtyChange,
  requestedRevisionId,
  requestedProductId,
  onReturnToHistory,
  tab,
  publishingLanguage,
  onPublishingLanguageChange,
  websiteDirty,
  onRevisionSaved,
  onNewQuickDraft,
}: WorkflowProps & { actorId: number; isAdmin: boolean }) {
  const { t } = useLanguage();
  const quick = tab === "quick-publish";
  const campaigns = !tab || tab === "campaigns";
  const editorVisible = campaigns || quick;
  const hasWorkflowHeader = editorVisible || tab === "calendar";
  const historyDetail = tab === "history" && Boolean(requestedRevisionId);
  const shouldLoadPromotions = hasWorkflowHeader || tab === "performance" || historyDetail;
  const [exactProduct, setExactProduct] = useState<{
    id: number;
    option: PromotionProductOption | null;
  }>();
  const [pendingDraftSave, setPendingDraftSave] = useState<{
    scope: string;
    operationId: string;
    draftId?: string;
    expectedVersion?: number;
    body: PromotionRevisionDraft;
  } | null>(null);
  const [pickedProduct, setPickedProduct] = useState<PromotionProductOption>();
  const [quickReview, setQuickReview] = useState<QuickReview>();
  const consumeQuickReview = useCallback(() => setQuickReview(undefined), []);
  const saveInFlight = useRef(false);
  const editVersion = useRef<number | null>(null);
  const [listProducts, setProducts] = useState<PromotionProductOption[]>([]);
  const [data, setData] = useState<PromotionList | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [readError, setReadError] = useState(false);
  const [confirmedRevision, setConfirmedRevision] = useState<PromotionRevision | null>(null);
  const [requestedRevisionState, setRequestedRevisionState] = useState<{
    revisionId: string;
    status: "loading" | "resolved" | "unavailable";
  } | null>(null);
  const [invalidField, setInvalidField] = useState<string | null>(null);
  const errorId = useId();
  const [notice, setNotice] = useState("");
  const [manualCopy, setManualCopy] = useState<{ revisionId: string; text: string } | null>(null);
  const [selectedRevisionId, setSelectedRevisionId] = useState("");
  const [productId, setProductId] = useState("");
  const [campaignType, setCampaignType] =
    useState<PromotionRevision["campaignType"]>("promotional_offers");
  const [audience, setAudience] = useState<AudienceInputs>(emptyAudienceInputs);
  const [captionEn, setCaptionEn] = useState("");
  const [captionTa, setCaptionTa] = useState("");
  const [captionSi, setCaptionSi] = useState("");
  const [captionTemplateId, setCaptionTemplateId] = useState<MarketingCaptionTemplateId | "">("");
  const [pendingTemplateId, setPendingTemplateId] = useState<MarketingCaptionTemplateId | null>(
    null,
  );
  const [localLanguage, setLocalLanguage] = useState<"en" | "ta" | "si">("en");
  const handoffLanguage = publishingLanguage ?? localLanguage;
  const setHandoffLanguage = onPublishingLanguageChange ?? setLocalLanguage;
  const [reason, setReason] = useState("");
  const [startsAt, setStartsAt] = useState(() => colomboInput(new Date(Date.now() + 5 * 60_000)));
  const [endsAt, setEndsAt] = useState(() => colomboInput(new Date(Date.now() + 24 * 60 * 60_000)));
  const [preview, setPreview] = useState<AudiencePreview | null>(null);
  const [broadcastIntent, setBroadcastIntent] = useState<PromotionBroadcastIntent | null>(null);
  const [broadcastJob, setBroadcastJob] = useState<CampaignJobResponse | null>(null);
  const [broadcastReadFailed, setBroadcastReadFailed] = useState(false);
  const [showBroadcastConfirm, setShowBroadcastConfirm] = useState(false);
  const hydratedRevisionId = useRef<string | null>(null);
  const lastRead = useRef(0);

  const exactOption = exactProduct?.id === requestedProductId ? exactProduct?.option : undefined;
  const exactProductRequired = quick && Boolean(requestedProductId) && !requestedRevisionId;
  const loadedRevisions = data?.revisions ?? [];
  const revisions = confirmedRevision
    ? [
        confirmedRevision,
        ...loadedRevisions.filter((row) => row.revisionId !== confirmedRevision.revisionId),
      ]
    : loadedRevisions;
  const selected = revisions.find((revision) => revision.revisionId === selectedRevisionId) ?? null;
  // The live editor owns the confirmed save while the URL catches up.
  const savedSelection = confirmedRevision && confirmedRevision.revisionId === selectedRevisionId;
  const requestedRevisionPending = Boolean(
    requestedRevisionId &&
    !(savedSelection && selectedRevisionId === requestedRevisionId) &&
    (requestedRevisionState?.revisionId !== requestedRevisionId ||
      requestedRevisionState.status === "loading"),
  );
  const requestedRevisionUnavailable = Boolean(
    requestedRevisionId &&
    requestedRevisionState?.revisionId === requestedRevisionId &&
    requestedRevisionState.status === "unavailable",
  );
  const snapshot = selected && {
    id: selected.productId,
    name: selected.productName,
    assetUrl: selected.assetUrl,
  };
  const products = [
    ...new Map(
      [quick && pickedProduct, exactOption, ...listProducts, snapshot]
        .filter((row): row is PromotionProductOption => Boolean(row))
        .map((row) => [row.id, row] as const),
    ).values(),
  ];
  const savedPosts =
    quick && !productId && !requestedProductId && !requestedRevisionId
      ? revisions.filter(
          (row) =>
            row.status === "approved" ||
            (row.status === "draft" &&
              row.createdBy === String(actorId) &&
              !revisions.some(
                (other) => other.draftId === row.draftId && other.version > row.version,
              )),
        )
      : [];
  const editorProducts = exactProductRequired && !exactOption ? [] : products;
  const selectedProduct = products.find((product) => String(product.id) === productId) ?? null;
  const openedFromHistory = Boolean(
    (!tab || historyDetail) && requestedRevisionId && selectedRevisionId === requestedRevisionId,
  );
  const canPublish = !openedFromHistory && selected?.status === "approved";
  const canReview = !openedFromHistory && selected?.createdBy !== String(actorId);
  const canEditSelected =
    !selected ||
    (!openedFromHistory && selected.status === "draft" && selected.createdBy === String(actorId));
  const revisionFormHydrated = !selected || hydratedRevisionId.current === selected.revisionId;
  const { audience: normalizedAudience, invalid: invalidAudienceField } =
    normalizeAudience(audience);
  const savedAudience = audienceInputs(selected?.audience);
  const audienceChanged = audienceFields.some(([key]) => audience[key] !== savedAudience[key]);
  const revisionHasUnsavedChanges = Boolean(
    selected &&
    (!revisionFormHydrated ||
      selected.productId !== Number(productId) ||
      selected.campaignType !== campaignType ||
      selected.captionEn !== captionEn.trim() ||
      selected.captionTa !== captionTa.trim() ||
      selected.captionSi !== captionSi.trim() ||
      audienceChanged ||
      invalidAudienceField),
  );
  // The URL can retain the catalog product when opening read-only History.
  // Its generated suggestions stay pristine across that transition.
  const defaultCaptions = exactOption
    ? buildMarketingCaptionTemplate("product-spotlight", exactOption.name).captions
    : { en: "", ta: "", si: "" };
  const blankDraftChanged = Boolean(
    !selected &&
    ((productId &&
      productId !== String((exactOption ?? (quick ? undefined : listProducts[0]))?.id ?? "")) ||
      campaignType !== "promotional_offers" ||
      audienceFields.some(([key]) => audience[key] !== emptyAudienceInputs[key]) ||
      captionEn.trim() !== defaultCaptions.en.trim() ||
      captionTa.trim() !== defaultCaptions.ta.trim() ||
      captionSi.trim() !== defaultCaptions.si.trim() ||
      reason.trim() ||
      invalidAudienceField),
  );
  const hasUnresolvedBroadcast = Boolean(
    broadcastIntent &&
    broadcastIntent.promotionRevisionId === selectedRevisionId &&
    (!broadcastJob || broadcastJob.status === "queued" || broadcastJob.status === "processing"),
  );
  const workflowDirty = Boolean(
    saving ||
    pendingDraftSave ||
    (editorVisible &&
      ((selected && revisionFormHydrated && revisionHasUnsavedChanges) || blankDraftChanged)) ||
    ((editorVisible || tab === "calendar") && selected && reason.trim()) ||
    hasUnresolvedBroadcast,
  );

  useEffect(() => {
    onDirtyChange?.(workflowDirty);
  }, [onDirtyChange, workflowDirty]);

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  const previewMatches = Boolean(
    selected &&
    preview &&
    preview.revisionId === selected.revisionId &&
    preview.contentHash === selected.contentHash &&
    !revisionHasUnsavedChanges,
  );
  const canPublishFacebookDraft =
    isAdmin &&
    !openedFromHistory &&
    selected?.status === "draft" &&
    selected.createdBy === String(actorId) &&
    !revisionHasUnsavedChanges &&
    !revisions.some((row) => row.draftId === selected.draftId && row.version > selected.version);
  const jobId = broadcastJob?.job_id;
  const jobStatus = broadcastJob?.status;
  useEffect(() => {
    if (!jobId || (jobStatus !== "queued" && jobStatus !== "processing")) return;
    let active = true;
    let timer: number;
    async function poll(id: string) {
      try {
        const receipt = await getPromoBroadcastJob(id);
        if (!active) return;
        setBroadcastJob(receipt);
        setBroadcastReadFailed(false);
        if (receipt.status === "queued" || receipt.status === "processing")
          timer = window.setTimeout(() => void poll(id), 2000);
      } catch (cause) {
        if (!active) return;
        setBroadcastReadFailed(true);
        if (!(cause instanceof RequestError && [401, 403, 404].includes(cause.status)))
          timer = window.setTimeout(() => void poll(id), 5000);
      }
    }
    timer = window.setTimeout(() => void poll(jobId), 1000);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [jobId, jobStatus]);

  const selectApprovedBanner = tab === "calendar" && !requestedRevisionId;
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const request = ++lastRead.current;
      setLoading(true);
      setReadError(false);
      try {
        const [productOptions, promotions] = await Promise.all([
          editorVisible ? listPromotionProducts(signal) : [],
          listPromotions(signal),
        ]);
        if (signal?.aborted || request !== lastRead.current) return;
        setProducts(productOptions);
        setData(promotions);
        if (editorVisible && !quick)
          setProductId((current) => current || String(productOptions[0]?.id ?? ""));
        setSelectedRevisionId((current) => {
          if (selectApprovedBanner) {
            const approved = promotions.revisions.filter((row) => row.status === "approved");
            return (
              approved.find((row) => row.revisionId === current)?.revisionId ??
              approved[0]?.revisionId ??
              ""
            );
          }
          return current || (quick ? "" : (promotions.revisions[0]?.revisionId ?? ""));
        });
      } catch {
        if (!signal?.aborted && request === lastRead.current) setReadError(true);
      } finally {
        if (!signal?.aborted && request === lastRead.current) setLoading(false);
      }
    },
    [editorVisible, quick, selectApprovedBanner],
  );

  useEffect(() => {
    if (!shouldLoadPromotions) return;
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [actorId, refresh, shouldLoadPromotions]);

  const resetDraft = useCallback((nextProductId: string) => {
    hydratedRevisionId.current = null;
    editVersion.current = null;
    setSelectedRevisionId("");
    setPickedProduct(undefined);
    setProductId(nextProductId);
    setCaptionEn("");
    setCaptionTa("");
    setCaptionSi("");
    setCaptionTemplateId("");
    setPendingTemplateId(null);
    setReason("");
    setCampaignType("promotional_offers");
    setAudience(emptyAudienceInputs);
    setPreview(null);
    setQuickReview(undefined);
    setNotice("");
    setError("");
    setInvalidField(null);
  }, []);

  const applyCaptionTemplate = (templateId: MarketingCaptionTemplateId, productName?: string) => {
    const result = buildMarketingCaptionTemplate(templateId, productName);
    if (!result.valid) {
      setError(t("marketingTemplateTooLong"));
      return;
    }
    setCaptionEn(result.captions.en);
    setCaptionTa(result.captions.ta);
    setCaptionSi(result.captions.si);
    setCaptionTemplateId(templateId);
    setInvalidField(null);
    setPendingTemplateId(null);
    setPreview(null);
    setError("");
    setNotice("");
  };
  const loadCatalogSelection = useEffectEvent((option: PromotionProductOption) => {
    setExactProduct({ id: option.id, option });
    setProductId(String(option.id));
    applyCaptionTemplate("product-spotlight", option.name);
  });

  useEffect(() => {
    if (!quick || requestedRevisionId) return;
    resetDraft("");
    setConfirmedRevision(null);
    setExactProduct(undefined);
    if (!requestedProductId) return;
    const controller = new AbortController();
    // ui-feedback-ignore: a cancelled read has no visible result for the new product.
    void getPromotionProduct(requestedProductId, controller.signal)
      .then((option) => {
        if (controller.signal.aborted) return;
        loadCatalogSelection(option);
      })
      .catch(() => {
        if (!controller.signal.aborted) setExactProduct({ id: requestedProductId, option: null });
      });
    return () => controller.abort();
  }, [quick, requestedProductId, requestedRevisionId, resetDraft]);

  useEffect(() => {
    if (!requestedRevisionId) {
      setRequestedRevisionState(null);
      return;
    }
    if (!shouldLoadPromotions || loading) return;
    if (confirmedRevision?.revisionId === requestedRevisionId) {
      setRequestedRevisionState({ revisionId: requestedRevisionId, status: "resolved" });
      return;
    }
    if (data?.revisions.some((revision) => revision.revisionId === requestedRevisionId)) {
      setConfirmedRevision(null);
      setSelectedRevisionId(requestedRevisionId);
      setRequestedRevisionState({ revisionId: requestedRevisionId, status: "resolved" });
      return;
    }

    const controller = new AbortController();
    setSelectedRevisionId(requestedRevisionId);
    setRequestedRevisionState({ revisionId: requestedRevisionId, status: "loading" });
    // ui-feedback-ignore: Aborted reads belong to an obsolete revision navigation and must not update UI.
    void getPromotionRevision(requestedRevisionId, controller.signal)
      .then((revision) => {
        if (controller.signal.aborted) return;
        setConfirmedRevision(revision);
        setSelectedRevisionId(revision.revisionId);
        setRequestedRevisionState({ revisionId: requestedRevisionId, status: "resolved" });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setConfirmedRevision(null);
        setSelectedRevisionId("");
        setRequestedRevisionState({ revisionId: requestedRevisionId, status: "unavailable" });
      });
    return () => controller.abort();
  }, [confirmedRevision?.revisionId, data, loading, requestedRevisionId, shouldLoadPromotions]);

  useEffect(() => {
    setBroadcastIntent(actorId > 0 ? readIntent(actorId) : null);
    setBroadcastJob(null);
    setBroadcastReadFailed(false);
  }, [actorId]);

  useEffect(() => {
    if (!selected) {
      hydratedRevisionId.current = null;
      return;
    }
    if (hydratedRevisionId.current === selected.revisionId) {
      if (openedFromHistory) {
        setProductId(String(selected.productId));
        setCampaignType(selected.campaignType);
        setAudience(audienceInputs(selected.audience));
        setCaptionEn(selected.captionEn);
        setCaptionTa(selected.captionTa);
        setCaptionSi(selected.captionSi);
        setCaptionTemplateId("");
        setReason("");
        setPreview(null);
      }
      return;
    }
    hydratedRevisionId.current = selected.revisionId;
    editVersion.current = selected.version;
    setProductId(String(selected.productId));
    setCampaignType(selected.campaignType);
    setAudience(audienceInputs(selected.audience));
    setCaptionEn(selected.captionEn);
    setCaptionTa(selected.captionTa);
    setCaptionSi(selected.captionSi);
    setCaptionTemplateId("");
    setReason("");
    setPreview(null);
  }, [openedFromHistory, selected]);

  function selectRevision(revision: PromotionRevision) {
    setSelectedRevisionId(revision.revisionId);
    hydratedRevisionId.current = revision.revisionId;
    editVersion.current = revision.version;
    setProductId(String(revision.productId));
    setCampaignType(revision.campaignType);
    setAudience(audienceInputs(revision.audience));
    setCaptionEn(revision.captionEn);
    setCaptionTa(revision.captionTa);
    setCaptionSi(revision.captionSi);
    setCaptionTemplateId("");
    setReason("");
    setPreview(null);
    setNotice("");
    setInvalidField(null);
  }

  function startNewDraft() {
    resetDraft(quick ? "" : String(products[0]?.id ?? ""));
    if (quick) {
      setConfirmedRevision(null);
      onNewQuickDraft?.();
    }
  }

  function chooseQuickProduct(product: PromotionProductOption) {
    if (product.id === Number(productId)) return;
    if (
      !captionTemplateId &&
      (captionEn.trim() || captionTa.trim() || captionSi.trim()) &&
      !window.confirm(t("quickPostChangeProduct"))
    )
      return;
    setPickedProduct(product);
    setProductId(String(product.id));
    setCaptionEn("");
    setCaptionTa("");
    setCaptionSi("");
    setCaptionTemplateId("");
    applyCaptionTemplate(captionTemplateId || "product-spotlight", product.name);
  }

  function requestCaptionTemplate(templateId: MarketingCaptionTemplateId) {
    if (
      (!quick || !captionTemplateId) &&
      (captionEn.trim() || captionTa.trim() || captionSi.trim())
    ) {
      setPendingTemplateId(templateId);
      return;
    }
    applyCaptionTemplate(templateId, selectedProduct?.name ?? selected?.productName);
  }

  function invalid(field: string, key: TranslationKey) {
    setInvalidField(field);
    setError(t(key));
  }

  function clearInvalid(field: string) {
    if (invalidField !== field) return;
    setInvalidField(null);
    setError("");
  }

  const invalidProps = (field: string) =>
    invalidField === field ? { "aria-invalid": true, "aria-describedby": errorId } : {};

  function validReason() {
    if (!isValidActionReason(reason)) {
      invalid("reason", "optionalActionReasonInvalid");
      return false;
    }
    return true;
  }

  async function saveDraft(reviewTarget?: Omit<QuickReview, "revisionId">) {
    if (
      !productId ||
      saveInFlight.current ||
      saving ||
      (!pendingDraftSave &&
        (!canEditSelected || !editorProducts.some((item) => String(item.id) === productId)))
    )
      return;
    if (invalidAudienceField)
      return invalid(
        invalidAudienceField,
        invalidAudienceField.endsWith("Days")
          ? "promotionAudienceDaysInvalid"
          : "campaignAudienceInvalid",
      );
    const captions = [
      [captionEn, "promotionCaptionEnglish"],
      [captionTa, "promotionCaptionTamil"],
      [captionSi, "promotionCaptionSinhala"],
    ] as const;
    for (const [caption, field] of captions) {
      if (!caption.trim() || caption.includes("\0") || [...caption.trim()].length > 500)
        return invalid(field, "promotionCaptionInvalid");
    }
    if (!validReason()) return;
    setSaving(true);
    setInvalidField(null);
    setError("");
    setNotice("");
    const scope = selected?.draftId ? `update:${selected.draftId}` : "create:first-draft";
    const intent = pendingDraftSave ?? {
      scope,
      operationId: getPromotionOperationId(actorId, scope),
      draftId: selected?.draftId,
      expectedVersion: editVersion.current ?? selected?.version,
      body: {
        productId: Number(productId),
        campaignType,
        captionEn,
        captionTa,
        captionSi,
        reason: reason.trim(),
        audience: normalizedAudience,
      },
    };
    saveInFlight.current = true;
    setPendingDraftSave(intent);
    try {
      const revision =
        intent.draftId && intent.expectedVersion !== undefined
          ? await updatePromotionRevision(
              intent.draftId,
              {
                ...intent.body,
                expectedVersion: intent.expectedVersion,
              },
              intent.operationId,
            )
          : await createPromotionRevision(intent.body, intent.operationId);
      clearPromotionOperation(actorId, intent.scope);
      setPendingDraftSave(null);
      setConfirmedRevision(revision);
      selectRevision(revision);
      if (
        reviewTarget &&
        revision.status === "draft" &&
        revision.productId === intent.body.productId &&
        revision.createdBy === String(actorId) &&
        !pendingDraftSave
      )
        setQuickReview({ ...reviewTarget, revisionId: revision.revisionId });
      setNotice(t(quick ? "quickPostSaved" : "promotionSaved"));
      onRevisionSaved?.(revision);
      if (!quick) await refresh();
    } catch (cause) {
      if (hasDefinitiveClientResponse(cause)) {
        clearPromotionOperation(actorId, intent.scope);
        setPendingDraftSave(null);
      }
      setError(t(promotionErrorKey(cause, "promotionActionUnconfirmed")));
    } finally {
      saveInFlight.current = false;
      setSaving(false);
    }
  }

  async function runAction(
    scope: string,
    action: (operationId: string) => Promise<unknown>,
    successText: string,
  ) {
    if (!selected || saving || !validReason()) return;
    setSaving(true);
    setInvalidField(null);
    setError("");
    setNotice("");
    const operationId = getPromotionOperationId(actorId, scope);
    try {
      await action(operationId);
      setConfirmedRevision(null);
      await refresh();
      clearPromotionOperation(actorId, scope);
      setNotice(successText);
    } catch (cause) {
      if (hasDefinitiveClientResponse(cause)) {
        await refresh();
        clearPromotionOperation(actorId, scope);
      }
      setError(t(promotionErrorKey(cause, "promotionActionUnconfirmed")));
    } finally {
      setSaving(false);
    }
  }

  async function previewAudience() {
    if (!selected || !canPublish || saving || revisionHasUnsavedChanges) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const result = await previewPromotionAudience(selected);
      if (
        result.promotion_revision_id !== selected.revisionId ||
        result.content_hash !== selected.contentHash
      ) {
        setPreview(null);
        setError(t("promotionPreviewStale"));
        return;
      }
      setPreview({
        revisionId: result.promotion_revision_id,
        contentHash: result.content_hash,
        count: result.audience_count,
      });
    } catch (cause) {
      setError(t(promotionErrorKey(cause, "promotionPreviewFailed")));
    } finally {
      setSaving(false);
    }
  }

  async function publish() {
    const isRetry = broadcastIntent?.promotionRevisionId === selected?.revisionId;
    if (!selected || (!isRetry && !previewMatches) || saving || actorId < 1) return;
    setSaving(true);
    setError("");
    try {
      const intent = isRetry
        ? broadcastIntent!
        : {
            idempotencyKey: crypto.randomUUID(),
            promotionRevisionId: selected.revisionId,
            expectedAudienceCount: preview!.count,
            ...(Object.keys(selected.audience).length ? { audience: selected.audience } : {}),
          };
      if (intent !== broadcastIntent) {
        window.sessionStorage.setItem(intentStorageKey(actorId), JSON.stringify(intent));
        setBroadcastIntent(intent);
      }
      const result = await broadcastPromotion(intent);
      window.sessionStorage.removeItem(intentStorageKey(actorId));
      setBroadcastIntent(null);
      setBroadcastJob(result);
      setBroadcastReadFailed(false);
      setShowBroadcastConfirm(false);
      setNotice("");
    } catch (cause) {
      const audienceConflict =
        cause instanceof RequestError &&
        ["CAMPAIGN_AUDIENCE_CHANGED", "PROMOTION_AUDIENCE_MISMATCH"].includes(cause.code ?? "");
      const accessLost = cause instanceof RequestError && [401, 403].includes(cause.status);
      const requiresPreview =
        cause instanceof RequestError &&
        [
          "CAMPAIGN_PREVIEW_REQUIRED",
          "PROMOTION_REVISION_REQUIRED",
          "PROMOTION_APPROVAL_REQUIRED",
        ].includes(cause.code ?? "");
      if (audienceConflict || requiresPreview || accessLost) {
        window.sessionStorage.removeItem(intentStorageKey(actorId));
        setBroadcastIntent(null);
        setPreview(null);
        setShowBroadcastConfirm(false);
      }
      setError(
        audienceConflict || requiresPreview
          ? t("promotionPreviewStale")
          : t(promotionErrorKey(cause, "promotionActionUnconfirmed")),
      );
    } finally {
      setSaving(false);
    }
  }

  async function copyText(text: string, success: string) {
    if (!selected) return;
    setManualCopy(null);
    setNotice("");
    setError("");
    try {
      await navigator.clipboard.writeText(text);
      setNotice(success);
    } catch {
      setManualCopy({ revisionId: selected.revisionId, text });
    }
  }

  async function shareApproved() {
    if (!selected || !canPublish) return;
    setNotice("");
    setError("");
    const productUrl = buyerPromotionUrl(selected);
    const caption = { en: selected.captionEn, ta: selected.captionTa, si: selected.captionSi }[
      handoffLanguage
    ];
    setManualCopy(null);
    try {
      if (navigator.share) {
        await navigator.share({
          title: selected.productName,
          text: caption,
          url: productUrl,
        });
        setNotice(t("promotionShareReady"));
      } else {
        await copyText(`${caption}\n${productUrl}`, t("promotionLinkCopied"));
      }
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      setManualCopy({ revisionId: selected.revisionId, text: `${caption}\n${productUrl}` });
    }
  }

  function setBannerDuration(days: number) {
    const start = colomboInputToUtc(startsAt);
    if (!start) return invalid("start", "promotionScheduleStartInvalid");
    setEndsAt(colomboInput(new Date(Date.parse(start) + days * 86_400_000)));
    clearInvalid("end");
  }

  async function createSchedule() {
    if (!selected || !canPublish || saving || !data || !validReason()) return;
    const start = colomboInputToUtc(startsAt);
    const end = colomboInputToUtc(endsAt);
    if (!start) return invalid("start", "promotionScheduleStartInvalid");
    if (!end || end <= start || Date.parse(end) - Date.parse(start) > 90 * 86400_000)
      return invalid("end", "promotionScheduleWindowInvalid");
    setSaving(true);
    setInvalidField(null);
    setError("");
    const operationScope = `schedule:${selected.revisionId}`;
    const operationId = getPromotionOperationId(actorId, operationScope);
    try {
      await schedulePromotionBanner(
        {
          revisionId: selected.revisionId,
          expectedVersion: data.scheduleVersion,
          startsAt: start,
          endsAt: end,
          reason: reason.trim(),
        },
        operationId,
      );
      await refresh();
      clearPromotionOperation(actorId, operationScope);
      if (tab === "calendar") setReason("");
      setNotice(t("promotionScheduled"));
    } catch (cause) {
      if (hasDefinitiveClientResponse(cause)) {
        await refresh();
        clearPromotionOperation(actorId, operationScope);
      }
      if (cause instanceof RequestError && cause.code === "PROMOTION_SCHEDULE_MUST_START_IN_FUTURE")
        invalid("start", "promotionScheduleFuture");
      else setError(t(promotionErrorKey(cause, "promotionActionUnconfirmed")));
    } finally {
      setSaving(false);
    }
  }

  async function cancelSchedule(scheduleId: number) {
    if (!data || saving || !validReason()) return;
    const operationScope = `cancel-schedule:${scheduleId}`;
    const operationId = getPromotionOperationId(actorId, operationScope);
    setSaving(true);
    setError("");
    try {
      await cancelPromotionSchedule(scheduleId, data.scheduleVersion, reason.trim(), operationId);
      await refresh();
      clearPromotionOperation(actorId, operationScope);
      if (tab === "calendar") setReason("");
      setNotice(t("promotionScheduleCancelled"));
    } catch (cause) {
      if (hasDefinitiveClientResponse(cause)) {
        await refresh();
        clearPromotionOperation(actorId, operationScope);
      }
      setError(t(promotionErrorKey(cause, "promotionActionUnconfirmed")));
    } finally {
      setSaving(false);
    }
  }

  const copyLink = useMemo(() => {
    if (!selected) return "";
    return buyerPromotionUrl(selected);
  }, [selected]);
  const whatsappHref = useMemo(() => {
    if (!selected) return "";
    const caption = { en: selected.captionEn, ta: selected.captionTa, si: selected.captionSi }[
      handoffLanguage
    ];
    const parameters = new URLSearchParams({ text: `${caption}\n${copyLink}` });
    return `https://wa.me/?${parameters.toString()}`;
  }, [copyLink, handoffLanguage, selected]);

  const reasonField = (
    <ActionReason
      value={reason}
      disabled={saving || Boolean(pendingDraftSave)}
      errorId={invalidField === "reason" ? errorId : undefined}
      onChange={(value) => {
        setReason(value);
        clearInvalid("reason");
      }}
    />
  );

  const captions = { en: captionEn, ta: captionTa, si: captionSi };
  const editorReady =
    !loading &&
    !requestedRevisionPending &&
    !requestedRevisionUnavailable &&
    (editorProducts.length > 0 || (quick && !readError && !exactProductRequired));
  const showQuickSave = Boolean(
    pendingDraftSave || (canEditSelected && (!selected || revisionHasUnsavedChanges)),
  );
  const busy = saving || Boolean(pendingDraftSave);
  const feedback = (
    <>
      {error && (
        <p
          id={errorId}
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-800"
        >
          {error}
        </p>
      )}
      {notice && (!quick || !revisionHasUnsavedChanges) && (
        <p
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-semibold text-emerald-800"
        >
          {notice}
        </p>
      )}
    </>
  );

  return (
    <section
      className={
        quick || !hasWorkflowHeader
          ? "min-w-0 space-y-4"
          : "min-w-0 space-y-5 rounded-2xl border border-slate-200 bg-white p-3 sm:p-6"
      }
      aria-labelledby={hasWorkflowHeader ? "promotion-workflow-title" : undefined}
    >
      {quick ? (
        <header>
          <h2 id="promotion-workflow-title" className="font-display text-xl font-black text-ink">
            {t("quickPostCreate")}
          </h2>
          <p className="mt-1 text-sm text-slate-600">{t("quickPostHint")}</p>
        </header>
      ) : hasWorkflowHeader ? (
        <header className="flex items-start gap-3 border-b border-slate-100 pb-4">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand">
            <Megaphone size={20} aria-hidden="true" />
          </span>
          <div>
            <h2 id="promotion-workflow-title" className="font-display text-xl font-black text-ink">
              {tab === "calendar" ? t("promotionSchedule") : t("promotionWorkflow")}
            </h2>
            <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">
              {tab === "calendar" ? t("quickBannerHelp") : t("promotionWorkflowHint")}
            </p>
          </div>
        </header>
      ) : null}

      {shouldLoadPromotions && loading && (
        <p role="status" className="text-sm text-slate-600">
          {t("loadingPortal")}
        </p>
      )}
      {shouldLoadPromotions && readError && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-red-50 p-3 text-red-800">
          <p role="alert">{t("promotionReadFailed")}</p>
          <button
            type="button"
            className="min-h-11 px-3 font-semibold"
            disabled={loading || saving}
            onClick={() => void refresh()}
          >
            {t("retry")}
          </button>
        </div>
      )}
      {requestedRevisionPending && !loading && (
        <p role="status" className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
          {t("promotionRevisionLoading")}
        </p>
      )}
      {requestedRevisionUnavailable && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-950">
          <p role="status">{t("promotionRevisionUnavailable")}</p>
          {onReturnToHistory && (
            <button
              type="button"
              className="min-h-11 rounded-lg border border-amber-800/30 bg-white px-3 font-semibold"
              onClick={onReturnToHistory}
            >
              {t("promotionReturnToHistory")}
            </button>
          )}
        </div>
      )}
      {openedFromHistory &&
        selected &&
        !requestedRevisionPending &&
        !requestedRevisionUnavailable && (
          <div className="max-w-xl space-y-2">
            <p role="status" className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
              {t("promotionHistoricalRevisionReadOnly", { version: selected.version })}
            </p>
            {historyDetail && (
              <>
                <QuickPostPreview
                  historical
                  product={{
                    id: selected.productId,
                    name: selected.productName,
                    assetUrl: selected.assetUrl,
                  }}
                  saved={selected}
                  caption={
                    { en: selected.captionEn, ta: selected.captionTa, si: selected.captionSi }[
                      handoffLanguage
                    ]
                  }
                />
                {onReturnToHistory && (
                  <button
                    type="button"
                    className="min-h-11 font-semibold text-brand underline"
                    onClick={onReturnToHistory}
                  >
                    {t("promotionReturnToHistory")}
                  </button>
                )}
              </>
            )}
          </div>
        )}
      {!loading &&
        !readError &&
        !requestedRevisionPending &&
        !requestedRevisionUnavailable &&
        editorVisible &&
        !editorReady &&
        editorProducts.length === 0 && (
          <>
            <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
              {t(
                exactProductRequired
                  ? exactProduct?.id === requestedProductId
                    ? "marketingProductUnavailable"
                    : "loading"
                  : "promotionNoEligibleProducts",
              )}
            </p>
          </>
        )}
      {!loading &&
        !requestedRevisionPending &&
        !requestedRevisionUnavailable &&
        !quick &&
        (editorVisible || tab === "calendar") &&
        (editorProducts.length > 0 || tab === "calendar") && (
          <div
            className={
              tab === "calendar"
                ? ""
                : "grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(18rem,.85fr)]"
            }
          >
            <div hidden={!editorVisible} className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-bold text-ink">{t("promotionDraft")}</h3>
                <button
                  type="button"
                  onClick={() => {
                    if (
                      !workflowDirty ||
                      (!pendingDraftSave &&
                        !saving &&
                        window.confirm(t("unsavedBusinessContentChanges")))
                    )
                      startNewDraft();
                  }}
                  className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-bold text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  {t("promotionNewDraft")}
                </button>
              </div>
              <label className="block text-sm font-semibold text-ink">
                {t("promotionProduct")}
                <select
                  value={productId}
                  onChange={(event) => {
                    setProductId(event.target.value);
                    setPreview(null);
                  }}
                  disabled={!canEditSelected || Boolean(pendingDraftSave)}
                  className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3"
                >
                  {products.map((product) => (
                    <option key={product.id} value={product.id}>
                      {product.name} · #{product.id}
                    </option>
                  ))}
                </select>
              </label>
              {selectedProduct && (
                <img
                  src={selectedProduct.assetUrl}
                  alt=""
                  className="max-h-48 w-full rounded-xl border border-slate-200 bg-slate-50 object-contain"
                />
              )}
              <label className="block text-sm font-semibold text-ink">
                {t("campaignType")}
                <select
                  value={campaignType}
                  onChange={(event) => {
                    setCampaignType(event.target.value as PromotionRevision["campaignType"]);
                    setPreview(null);
                  }}
                  disabled={!canEditSelected || Boolean(pendingDraftSave)}
                  className="mt-1 min-h-11 w-full rounded-xl border border-slate-200 bg-white px-3"
                >
                  <option value="new_products">{t("campaignTypeNewProducts")}</option>
                  <option value="promotional_offers">{t("campaignTypePromoOffers")}</option>
                </select>
              </label>
              <fieldset
                disabled={!canEditSelected || saving}
                className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4"
              >
                <legend className="px-1 text-sm font-bold text-ink">{t("campaignAudience")}</legend>
                <p className="text-xs text-slate-600">{t("campaignAudienceHint")}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {audienceFields.map(([key, label]) => (
                    <label key={key} className="block text-sm font-semibold text-ink">
                      {t(label)}
                      <input
                        type={key.endsWith("Days") ? "number" : "text"}
                        min={key.endsWith("Days") ? 1 : undefined}
                        max={key.endsWith("Days") ? 3650 : undefined}
                        step={key.endsWith("Days") ? 1 : undefined}
                        value={audience[key]}
                        {...invalidProps(key)}
                        onChange={(event) => {
                          setAudience((current) => ({ ...current, [key]: event.target.value }));
                          setPreview(null);
                          clearInvalid(key);
                        }}
                        className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 bg-white px-3 font-normal"
                      />
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="space-y-3 rounded-xl border border-brand/20 bg-brand-soft/30 p-4">
                <label className="block space-y-1.5 text-sm font-semibold text-ink">
                  <span>{t("marketingCaptionTemplate")}</span>
                  <select
                    value={captionTemplateId}
                    onChange={(event) =>
                      setCaptionTemplateId(event.target.value as MarketingCaptionTemplateId | "")
                    }
                    disabled={!canEditSelected || saving}
                    className="min-h-11 w-full rounded-lg border border-slate-200 bg-white px-3"
                  >
                    <option value="">{t("marketingTemplateSelectPrompt")}</option>
                    {MARKETING_CAPTION_TEMPLATE_IDS.map((id) => (
                      <option key={id} value={id}>
                        {t(marketingCaptionTemplateNameKey(id))}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={
                    !captionTemplateId || !canEditSelected || saving || Boolean(pendingDraftSave)
                  }
                  onClick={() => {
                    if (captionTemplateId) requestCaptionTemplate(captionTemplateId);
                  }}
                  className="min-h-11 rounded-lg bg-brand-btn px-4 text-sm font-bold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50"
                >
                  {t("marketingTemplateApply")}
                </button>
                <p className="text-sm leading-6 text-slate-700">
                  {t("marketingTemplateContentSafety")}
                </p>
              </div>
              {(
                [
                  [captionEn, setCaptionEn, "promotionCaptionEnglish"],
                  [captionTa, setCaptionTa, "promotionCaptionTamil"],
                  [captionSi, setCaptionSi, "promotionCaptionSinhala"],
                ] as const
              ).map(([value, setValue, label]) => (
                <label key={label} className="block text-sm font-semibold text-ink">
                  {t(label)}
                  <textarea
                    value={value}
                    aria-label={t(label)}
                    onChange={(event) => {
                      setValue(event.target.value);
                      setCaptionTemplateId("");
                      clearInvalid(label);
                    }}
                    {...invalidProps(label)}
                    disabled={!canEditSelected || Boolean(pendingDraftSave)}
                    rows={3}
                    maxLength={500}
                    className="mt-1 w-full resize-y rounded-xl border border-slate-200 px-3 py-2.5 font-normal"
                  />
                  <span className="mt-1 block text-xs font-normal text-slate-600">
                    {t("marketingTemplateCharacterCount", { count: [...value].length })}
                  </span>
                </label>
              ))}
              {editorVisible && reasonField}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={saving || (!pendingDraftSave && (!canEditSelected || !productId))}
                  onClick={() => void saveDraft()}
                  className="min-h-11 rounded-xl bg-brand-btn px-4 text-sm font-bold text-white disabled:opacity-50"
                >
                  {saving
                    ? t("submitting")
                    : t(pendingDraftSave ? "retry" : "promotionSaveRevision")}
                </button>
                {!quick && selected?.status === "draft" && (
                  <button
                    type="button"
                    disabled={saving || !canEditSelected || revisionHasUnsavedChanges}
                    onClick={() =>
                      void runAction(
                        `submit:${selected.revisionId}`,
                        (operationId) =>
                          submitPromotionRevision(selected.revisionId, reason.trim(), operationId),
                        t("promotionSubmitted"),
                      )
                    }
                    className="min-h-11 rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-700 disabled:opacity-50"
                  >
                    {t("promotionSubmitReview")}
                  </button>
                )}
                {!quick && selected?.status === "submitted" && (
                  <>
                    <button
                      type="button"
                      disabled={saving || !canReview}
                      onClick={() =>
                        void runAction(
                          `review:${selected.revisionId}`,
                          (operationId) =>
                            reviewPromotionRevision(
                              selected.revisionId,
                              "approve",
                              reason.trim(),
                              operationId,
                            ),
                          t("promotionApproved"),
                        )
                      }
                      className="min-h-11 rounded-xl bg-emerald-700 px-4 text-sm font-bold text-white disabled:opacity-50"
                    >
                      <ShieldCheck size={16} className="mr-1 inline" aria-hidden="true" />
                      {t("promotionApprove")}
                    </button>
                    <button
                      type="button"
                      disabled={saving || !canReview}
                      onClick={() =>
                        void runAction(
                          `review:${selected.revisionId}`,
                          (operationId) =>
                            reviewPromotionRevision(
                              selected.revisionId,
                              "reject",
                              reason.trim(),
                              operationId,
                            ),
                          t("promotionRejected"),
                        )
                      }
                      className="min-h-11 rounded-xl border border-rose-300 px-4 text-sm font-bold text-rose-800 disabled:opacity-50"
                    >
                      {t("promotionReject")}
                    </button>
                  </>
                )}
                {!quick && selected?.status === "approved" && (
                  <button
                    type="button"
                    disabled={saving || !canReview}
                    onClick={() =>
                      void runAction(
                        `review:${selected.revisionId}`,
                        (operationId) =>
                          reviewPromotionRevision(
                            selected.revisionId,
                            "revoke",
                            reason.trim(),
                            operationId,
                          ),
                        t("promotionRevoked"),
                      )
                    }
                    className="min-h-11 rounded-xl border border-rose-300 px-4 text-sm font-bold text-rose-800 disabled:opacity-50"
                  >
                    {t("promotionRevoke")}
                  </button>
                )}
              </div>
              {selected &&
                !canReview &&
                (selected.status === "submitted" || selected.status === "approved") && (
                  <p role="status" className="text-sm text-amber-900">
                    {t("promotionIndependentReviewRequired")}
                  </p>
                )}
              {selected && (
                <p className="text-xs text-slate-600" role="status">
                  {t("promotionRevisionStatus", {
                    status: selected.status,
                    version: selected.version,
                  })}
                </p>
              )}
            </div>

            <aside
              className={
                tab === "calendar"
                  ? "grid items-start gap-4 lg:grid-cols-[minmax(0,.85fr)_minmax(0,1.15fr)]"
                  : "space-y-4"
              }
            >
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <h3 id="promotion-revisions" className="font-bold text-ink">
                  {t("promotionRevisions")}
                </h3>
                <div className="mt-3 max-h-64 space-y-2 overflow-y-auto">
                  {revisions
                    .filter((row) => tab !== "calendar" || row.status === "approved")
                    .map((revision) => (
                      <button
                        key={revision.revisionId}
                        type="button"
                        onClick={() => {
                          if (
                            !workflowDirty ||
                            (!pendingDraftSave &&
                              !saving &&
                              window.confirm(t("unsavedBusinessContentChanges")))
                          )
                            selectRevision(revision);
                        }}
                        aria-pressed={selectedRevisionId === revision.revisionId}
                        className="block min-h-11 w-full rounded-lg border border-slate-200 bg-white p-3 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                      >
                        <span className="font-bold text-ink">
                          {revision.productName} · v{revision.version}
                        </span>
                        <span className="block text-xs text-slate-600">
                          {revision.status} ·{" "}
                          {revision.createdAt ? formatColombo(revision.createdAt) : ""}
                        </span>
                      </button>
                    ))}
                  {tab === "calendar" && !revisions.some((row) => row.status === "approved") ? (
                    <p className="text-sm text-slate-600">{t("quickBannerNone")}</p>
                  ) : (
                    revisions.length === 0 && (
                      <p className="text-sm text-slate-600">{t("promotionNoRevisions")}</p>
                    )
                  )}
                </div>
              </div>

              {!quick && tab !== "calendar" && selected && canPublish && (
                <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
                  <h3 className="font-bold text-ink">{t("promotionApprovedHandoff")}</h3>
                  <p className="text-sm text-slate-700">{t("promotionPublicSafeHint")}</p>
                  <p className="text-xs text-slate-600">{t("promotionManualHandoffOnly")}</p>
                  <label className="block text-sm font-semibold text-ink">
                    {t("promotionHandoffLanguage")}
                    <select
                      value={handoffLanguage}
                      onChange={(event) =>
                        setHandoffLanguage(event.target.value as "en" | "ta" | "si")
                      }
                      className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 bg-white px-3"
                    >
                      <option value="en">{t("english")}</option>
                      <option value="ta">{t("tamil")}</option>
                      <option value="si">{t("sinhala")}</option>
                    </select>
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={selected.assetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700"
                    >
                      <ImageIcon size={16} aria-hidden="true" />
                      {t("promotionOpenAsset")}
                    </a>
                    <button
                      type="button"
                      onClick={() =>
                        void copyText(
                          {
                            en: selected.captionEn,
                            ta: selected.captionTa,
                            si: selected.captionSi,
                          }[handoffLanguage],
                          t("promotionCaptionCopied"),
                        )
                      }
                      className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700"
                    >
                      <Copy size={16} aria-hidden="true" />
                      {t("promotionCopyCaption")}
                    </button>
                    <button
                      type="button"
                      onClick={() => void copyText(copyLink, t("promotionLinkCopied"))}
                      className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700"
                    >
                      {t("promotionCopyLink")}
                    </button>
                    <a
                      href={whatsappHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700"
                    >
                      {t("promotionShareWhatsApp")}
                    </a>
                    <button
                      type="button"
                      onClick={() => void shareApproved()}
                      className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700"
                    >
                      {t("promotionShareOptions")}
                    </button>
                  </div>
                  {manualCopy?.revisionId === selected.revisionId && (
                    <label className="block space-y-2 text-sm font-semibold text-slate-700">
                      <span role="status">{t("copyManually")}</span>
                      <textarea
                        readOnly
                        value={manualCopy.text}
                        onFocus={(event) => event.currentTarget.select()}
                        className="block min-h-11 w-full rounded-lg border border-slate-300 bg-white p-2"
                      />
                    </label>
                  )}
                  <p className="text-xs text-slate-600">
                    {Object.keys(selected.audience).length === 0
                      ? t("audienceAllActive")
                      : Object.entries(selected.audience).map(([key, value]) => (
                          <span key={key} className="mr-2 inline-block">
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
                              )[key as keyof typeof selected.audience],
                            )}
                            : {value}
                          </span>
                        ))}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void previewAudience()}
                      disabled={saving || revisionHasUnsavedChanges}
                      className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-bold text-slate-700 disabled:opacity-50"
                    >
                      {t("previewAudience")}
                    </button>
                    {previewMatches && (
                      <span role="status" className="text-sm font-semibold text-slate-700">
                        {t("audiencePreviewCount", { count: preview!.count })}
                      </span>
                    )}
                  </div>
                  {selected.status === "approved" && (
                    <button
                      type="button"
                      onClick={() => setShowBroadcastConfirm(true)}
                      disabled={
                        saving ||
                        revisionHasUnsavedChanges ||
                        (broadcastIntent
                          ? broadcastIntent.promotionRevisionId !== selected.revisionId
                          : !previewMatches)
                      }
                      className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand-btn px-4 text-sm font-bold text-white disabled:opacity-50"
                    >
                      <Send size={16} aria-hidden="true" />
                      {broadcastIntent?.promotionRevisionId === selected.revisionId
                        ? t("retryCampaignBroadcast")
                        : t("promotionReviewBroadcast")}
                    </button>
                  )}
                  {broadcastIntent && (
                    <p role="status" className="text-xs text-amber-900">
                      {t("campaignBroadcastPending")}
                    </p>
                  )}
                </div>
              )}

              <div
                hidden={Boolean(tab && tab !== "calendar")}
                className="space-y-3 rounded-xl border border-slate-200 p-4"
              >
                <h3 className="font-bold text-ink">{t("promotionSchedule")}</h3>
                {tab === "calendar" && (
                  <>
                    <p role="status" className="break-words text-sm font-bold text-ink">
                      {canPublish && selected
                        ? `${selected.productName} · v${selected.version}`
                        : t("quickBannerSelect")}
                    </p>
                  </>
                )}
                <p className="text-xs text-slate-600">{t("promotionTimezoneHint")}</p>
                {tab === "calendar" && reasonField}
                <label className="block text-sm font-semibold text-ink">
                  {t("promotionStartsAt")}
                  <input
                    type="datetime-local"
                    value={startsAt}
                    onChange={(event) => {
                      setStartsAt(event.target.value);
                      clearInvalid("start");
                    }}
                    {...invalidProps("start")}
                    className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 px-3"
                  />
                </label>
                {tab === "calendar" && (
                  <div className="flex flex-wrap gap-2">
                    {([1, 3, 7] as const).map((days) => (
                      <button
                        key={days}
                        type="button"
                        disabled={saving || !canPublish}
                        onClick={() => setBannerDuration(days)}
                        className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm font-bold text-slate-700 hover:border-brand disabled:opacity-50"
                      >
                        {days === 1 ? t("quickBannerDay") : t("quickBannerDays", { count: days })}
                      </button>
                    ))}
                  </div>
                )}
                <label className="block text-sm font-semibold text-ink">
                  {t("promotionEndsAt")}
                  <input
                    type="datetime-local"
                    value={endsAt}
                    onChange={(event) => {
                      setEndsAt(event.target.value);
                      clearInvalid("end");
                    }}
                    {...invalidProps("end")}
                    className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 px-3"
                  />
                </label>
                <button
                  type="button"
                  disabled={!canPublish || saving || revisionHasUnsavedChanges}
                  onClick={() => void createSchedule()}
                  className="min-h-11 rounded-lg bg-brand-btn px-4 text-sm font-bold text-white disabled:opacity-50"
                >
                  {t("promotionScheduleAction")}
                </button>
                <ul className="space-y-2">
                  {(data?.schedules ?? []).map((schedule) => (
                    <li
                      key={schedule.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3 text-xs text-slate-700"
                    >
                      <span>
                        {
                          revisions.find((row) => row.revisionId === schedule.revisionId)
                            ?.productName
                        }{" "}
                        {formatColombo(schedule.startsAt)} – {formatColombo(schedule.endsAt)} · v
                        {schedule.revisionVersion}
                      </span>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void cancelSchedule(schedule.id)}
                        className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 font-bold disabled:opacity-50"
                      >
                        {t("promotionCancelSchedule")}
                      </button>
                    </li>
                  ))}
                  {(data?.schedules.length ?? 0) === 0 && (
                    <li className="text-sm text-slate-600">{t("promotionNoSchedules")}</li>
                  )}
                </ul>
              </div>
            </aside>
          </div>
        )}
      {tab === "performance" && (
        <label className="block text-sm font-semibold">
          {t("promotionRevisions")}
          <select
            className="ml-2 min-h-11 rounded-lg border border-slate-200 px-2"
            value={selectedRevisionId}
            onChange={(event) => {
              const row = revisions.find((item) => item.revisionId === event.target.value);
              if (row && !workflowDirty) selectRevision(row);
            }}
          >
            {revisions.map((row) => (
              <option key={row.revisionId} value={row.revisionId}>
                {row.productName} · v{row.version}
              </option>
            ))}
          </select>
        </label>
      )}
      {(!tab || tab === "performance") && selected && (
        <PromotionOutcomesPanel revisionId={selected.revisionId} />
      )}
      <FacebookPagePublishing
        tab={tab === "campaigns" ? "calendar" : tab}
        editingRevisionId={quick && revisionHasUnsavedChanges ? selected?.revisionId : undefined}
        quickReview={quickReview}
        onQuickReviewConsumed={consumeQuickReview}
        quickEditor={
          quick && editorReady
            ? (target) => (
                <>
                  {savedPosts.length > 0 && (
                    <label className="mb-3 block text-sm font-semibold text-ink">
                      {t("quickPostResume")}
                      <select
                        className="mt-1 min-h-11 w-full min-w-0 truncate rounded-xl border border-slate-300 bg-white px-3"
                        value=""
                        disabled={busy}
                        onChange={(event) => {
                          const post = savedPosts.find(
                            (row) => row.revisionId === event.target.value,
                          );
                          if (!post) return;
                          selectRevision(post);
                          onRevisionSaved?.(post);
                        }}
                      >
                        <option value="">{t("promotionNewDraft")}</option>
                        {savedPosts.map((row) => (
                          <option key={row.revisionId} value={row.revisionId}>
                            {row.productName} · v{row.version} · {formatColombo(row.createdAt)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <QuickPublishEditor
                    products={editorProducts}
                    productId={productId}
                    disabled={!canEditSelected || busy}
                    busy={busy}
                    onNew={() => {
                      if (
                        !workflowDirty ||
                        (!busy && window.confirm(t("unsavedBusinessContentChanges")))
                      )
                        startNewDraft();
                    }}
                    onSelect={chooseQuickProduct}
                    captions={captions}
                    template={captionTemplateId}
                    onTemplate={requestCaptionTemplate}
                    language={handoffLanguage}
                    onLanguage={setHandoffLanguage}
                    invalidField={invalidField}
                    errorId={errorId}
                    onChange={(language, value) => {
                      ({ en: setCaptionEn, ta: setCaptionTa, si: setCaptionSi })[language](value);
                      clearInvalid(
                        {
                          en: "promotionCaptionEnglish",
                          ta: "promotionCaptionTamil",
                          si: "promotionCaptionSinhala",
                        }[language],
                      );
                      setCaptionTemplateId("");
                      setNotice("");
                    }}
                  >
                    {showQuickSave && (
                      <>
                        {reasonField}
                        <div className="flex flex-wrap gap-2">
                          {target && !pendingDraftSave && (
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void saveDraft(target)}
                              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-brand-btn px-4 text-sm font-bold text-white disabled:opacity-50"
                            >
                              {t("quickPostSavePreview")}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void saveDraft()}
                            className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-800 disabled:opacity-50"
                          >
                            {t(
                              saving
                                ? "submitting"
                                : pendingDraftSave
                                  ? "retry"
                                  : "promotionSaveRevision",
                            )}
                          </button>
                        </div>
                      </>
                    )}
                    {feedback}
                  </QuickPublishEditor>
                </>
              )
            : undefined
        }
        quickPreview={(pageName) =>
          quick && editorReady && selectedProduct ? (
            <QuickPostPreview
              pageName={pageName}
              product={selectedProduct}
              caption={captions[handoffLanguage]}
              saved={revisionHasUnsavedChanges ? null : selected}
            />
          ) : null
        }
        revision={
          (!tab || quick) &&
          !loading &&
          !requestedRevisionPending &&
          !requestedRevisionUnavailable &&
          selected &&
          (canPublish || canPublishFacebookDraft) &&
          !pendingDraftSave &&
          !revisionHasUnsavedChanges
            ? selected
            : undefined
        }
        language={handoffLanguage}
        onLanguageChange={setHandoffLanguage}
        hasUnsavedWork={workflowDirty || Boolean(websiteDirty)}
      />
      {(editorVisible || tab === "calendar") && (!quick || !editorReady) && feedback}
      {campaigns && broadcastJob && (
        <p
          role={broadcastJob.status === "failed" ? "alert" : "status"}
          className="rounded-xl bg-slate-50 p-3 text-sm text-slate-800"
        >
          {broadcastJob.status === "failed"
            ? t("promotionBroadcastProcessingFailed")
            : broadcastJob.status === "completed"
              ? t("broadcastSuccess", {
                  notifications: broadcastJob.notifications_created,
                  sms: broadcastJob.sms_queued,
                  email: broadcastJob.emails_queued,
                })
              : t("promotionBroadcastQueued")}
        </p>
      )}
      {broadcastReadFailed && (
        <p role="alert" className="text-sm text-red-800">
          {t("promotionBroadcastReadFailed")}
        </p>
      )}
      {editorVisible && pendingTemplateId && (
        <Dialog
          title={t("marketingTemplateReplaceTitle")}
          closeLabel={t("close")}
          onClose={() => setPendingTemplateId(null)}
        >
          <div className="space-y-4">
            <p className="text-sm leading-6 text-slate-700">
              {t("marketingTemplateReplaceMessage")}
            </p>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingTemplateId(null)}
                className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-bold"
              >
                {t("marketingTemplateCancel")}
              </button>
              <button
                type="button"
                onClick={() =>
                  applyCaptionTemplate(
                    pendingTemplateId,
                    selectedProduct?.name ?? selected?.productName,
                  )
                }
                className="min-h-11 rounded-lg bg-brand-btn px-4 text-sm font-bold text-white"
              >
                {t("marketingTemplateReplace")}
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {campaigns && showBroadcastConfirm && selected && canPublish && (
        <Dialog
          kicker={t("promotionApprovedHandoff")}
          title={t("promotionConfirmBroadcastTitle")}
          closeLabel={t("close")}
          onClose={() => !saving && setShowBroadcastConfirm(false)}
        >
          <div className="space-y-4">
            <p className="font-bold text-ink">{selected.productName}</p>
            <p className="text-sm text-slate-700">
              {t("audiencePreviewCount", {
                count:
                  broadcastIntent?.promotionRevisionId === selected.revisionId
                    ? broadcastIntent.expectedAudienceCount
                    : (preview?.count ?? 0),
              })}
            </p>
            <p className="text-sm text-slate-600">
              {Object.keys(selected.audience).length === 0
                ? t("audienceAllActive")
                : Object.entries(selected.audience).map(([key, value]) => (
                    <span key={key} className="mr-2 inline-block">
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
                        )[key as keyof typeof selected.audience],
                      )}
                      : {value}
                    </span>
                  ))}
            </p>
            <p className="text-sm text-slate-600">{t("promotionAudienceMayChange")}</p>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                disabled={saving}
                onClick={() => setShowBroadcastConfirm(false)}
                className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700"
              >
                {t("cancel")}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void publish()}
                className="min-h-11 rounded-lg bg-brand-btn px-4 text-sm font-bold text-white disabled:opacity-50"
              >
                {saving ? t("submitting") : t("broadcastSelectedBuyers")}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  );
}
