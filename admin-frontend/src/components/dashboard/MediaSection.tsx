import { useEffectiveAccess } from "@alphatrade/shared";
import { PermissionGate } from "@alphatrade/shared";
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AsyncButton,
  Dialog,
  useModalFocus,
  isAbortError,
  queryKeys,
  Toast,
  useLanguage,
  useToast,
} from "@alphatrade/shared";
import type { MediaAssetItem, MediaListResponse, TranslationKey } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import {
  deleteMediaAsset,
  enhanceMediaAsset,
  getMediaAsset,
  reviewMediaEnhancement,
  syncCatalogMedia,
  updateMediaAsset,
  uploadMediaFiles,
} from "@/api/media";
import { useAdminMedia, useAdminMediaAsset } from "@/hooks/useAdminData";
import CameraCaptureModal from "./CameraCaptureModal";
import EnhancementProgressIndicator, {
  EnhancementProgressBadge,
  isEnhancementInProgress,
} from "./EnhancementProgressIndicator";
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  Grid,
  Image as ImageIcon,
  List,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";

type MediaSort = "newest" | "oldest" | "name" | "size";
type MediaDeleteFailure = {
  id: number;
  kind: "inUse" | "unavailable" | "access" | "failed" | "unknown" | "stillPresent";
  requestId: string | null;
};

function mediaDeleteFailure(cause: unknown, id: number): MediaDeleteFailure {
  if (cause instanceof RequestError) {
    const kind =
      cause.status === 403
        ? "access"
        : cause.status === 404
          ? "unavailable"
          : cause.status === 409 && cause.code === "MEDIA_ASSET_IN_USE"
            ? "inUse"
            : cause.status === 0 ||
                cause.status === 408 ||
                cause.status === 429 ||
                cause.status >= 500
              ? "unknown"
              : "failed";
    return { id, kind, requestId: cause.requestId };
  }
  return { id, kind: "unknown", requestId: null };
}

function mediaDeleteFailureKey(kind: MediaDeleteFailure["kind"]): TranslationKey {
  switch (kind) {
    case "inUse":
      return "mediaDeleteAssetInUse";
    case "unavailable":
      return "mediaDeleteAssetUnavailable";
    case "access":
      return "mediaAccessChanged";
    case "stillPresent":
      return "mediaDeleteStillPresent";
    case "unknown":
      return "mediaDeleteOutcomeUnknown";
    default:
      return "mediaDeleteAssetFailed";
  }
}

function mediaErrorKey(
  cause: unknown,
  operation: "read" | "upload" | "sync" | "save",
): TranslationKey {
  if (cause instanceof RequestError) {
    if (cause.status === 403) return "mediaAccessChanged";
    if (operation === "upload") {
      switch (cause.code) {
        case "UPLOAD_SIZE_EXCEEDED":
          return "mediaUploadSizeExceeded";
        case "UPLOAD_COUNT_EXCEEDED":
          return "mediaUploadCountExceeded";
        case "UPLOAD_IMAGE_INVALID":
          return "mediaUploadImageInvalid";
        case "UPLOAD_TYPE_REJECTED":
          return "mediaUploadTypeRejected";
        case "UPLOAD_DIMENSIONS_REJECTED":
          return "mediaUploadDimensionsRejected";
        case "UPLOAD_STORAGE_FAILED":
          return "mediaUploadStorageFailed";
      }
    }
    if (operation === "save" && cause.status === 404) return "mediaDetailsAssetUnavailable";
    if (operation !== "read" && (cause.status === 0 || cause.status >= 500)) {
      return "mediaOperationOutcomeUnknown";
    }
    if (operation === "read" && cause.status === 0) return "mediaLoadConnection";
    if (operation === "read" && cause.status >= 500) return "mediaServiceUnavailable";
  } else if (operation !== "read") {
    return "mediaOperationOutcomeUnknown";
  }

  if (operation === "read") return "mediaLoadFailed";
  if (operation === "upload") return "mediaUploadFailed";
  if (operation === "sync") return "mediaSyncFailed";
  return "mediaDetailsSaveFailed";
}

function enhancementErrorTranslationKey(code: string | null | undefined): TranslationKey {
  const normalized = (code || "").trim().toUpperCase();
  if (normalized === "IMAGE_DISPATCH_UNCERTAIN") return "enhancementErrorDispatchUncertain";
  if (
    [
      "GEMINI_RATE_LIMITED",
      "GEMINI_BATCH_FAILED",
      "GEMINI_BATCH_SUBMISSION_FAILED",
      "MAI_RATE_LIMITED",
    ].includes(normalized)
  )
    return "enhancementErrorRetryableProvider";
  if (normalized === "GEMINI_PROVIDER_UNAVAILABLE") return "enhancementErrorOutcomeUnknown";
  if (
    normalized.includes("AUTH") ||
    normalized.includes("NOT_CONFIGURED") ||
    normalized.includes("CREDENTIAL")
  )
    return "enhancementErrorProviderConfiguration";
  if (
    normalized.includes("RATE_LIMIT") ||
    normalized.includes("PROVIDER_UNAVAILABLE") ||
    normalized.includes("MODEL_UNAVAILABLE") ||
    normalized.includes("BATCH_FAILED")
  )
    return "enhancementErrorProviderUnavailable";
  if (
    normalized.includes("SOURCE_IMAGE") ||
    normalized.includes("IMAGE_SOURCE") ||
    normalized.includes("SOURCE_CHECKSUM")
  )
    return "enhancementErrorSource";
  if (
    normalized.includes("MODEL_RETURNED") ||
    normalized.includes("OUTPUT") ||
    normalized.includes("OPTIMIZED_IMAGE_STORAGE")
  )
    return "enhancementErrorOutput";
  if (normalized === "IMAGE_EXECUTION_SPEC_INVALID") return "enhancementErrorRequestInvalid";
  if (
    normalized.includes("PROVENANCE") ||
    normalized.includes("MODEL_NOT_ALLOWED") ||
    normalized.includes("PROVIDER_NOT_IMPLEMENTED")
  )
    return "enhancementErrorProviderConfiguration";
  return "enhancementErrorGeneric";
}

function isSafeEnhancementRetry(code: string | null | undefined): boolean {
  return [
    "GEMINI_BATCH_FAILED",
    "GEMINI_BATCH_SUBMISSION_FAILED",
    "GEMINI_RATE_LIMITED",
    "MAI_RATE_LIMITED",
    "IMAGE_EXECUTION_SPEC_INVALID",
  ].includes((code || "").trim().toUpperCase());
}

function needsEnhancementReconciliation(code: string | null | undefined): boolean {
  const normalized = (code || "").trim().toUpperCase();
  // New backend codes stay blocked until their provider dispatch contract is verified.
  return (
    ![
      "GEMINI_AUTH_FAILED",
      "GEMINI_BATCH_FAILED",
      "GEMINI_BATCH_SUBMISSION_FAILED",
      "GEMINI_NOT_CONFIGURED",
      "GEMINI_PROVIDER_UNAVAILABLE",
      "GEMINI_RATE_LIMITED",
      "GEMINI_REQUEST_REJECTED",
      "IMAGE_DISPATCH_UNCERTAIN",
      "IMAGE_ENHANCEMENT_FAILED",
      "IMAGE_EXECUTION_SPEC_INVALID",
      "IMAGE_MODEL_NOT_ALLOWED",
      "IMAGE_MODEL_PROVENANCE_MISMATCH",
      "IMAGE_MODEL_PROVENANCE_UNAVAILABLE",
      "IMAGE_PROVIDER_NOT_IMPLEMENTED",
      "IMAGE_SOURCE_CHANGED",
      "IMAGE_SOURCE_CHECKSUM_MISSING",
      "MAI_AUTH_FAILED",
      "MAI_MODEL_NOT_ALLOWED",
      "MAI_NOT_CONFIGURED",
      "MAI_RATE_LIMITED",
      "MAI_REQUEST_REJECTED",
      "MEDIA_ENHANCEMENT_FAILED",
      "MODEL_IMAGE_FRAME_LIMIT_EXCEEDED",
      "MODEL_IMAGE_PIXEL_LIMIT_EXCEEDED",
      "MODEL_RETURNED_INVALID_IMAGE",
      "MODEL_RETURNED_NO_IMAGE",
      "OPTIMIZED_IMAGE_STORAGE_FAILED",
      "SOURCE_IMAGE_FRAME_LIMIT_EXCEEDED",
      "SOURCE_IMAGE_INVALID",
      "SOURCE_IMAGE_PIXEL_LIMIT_EXCEEDED",
      "SOURCE_IMAGE_UNAVAILABLE",
      "SOURCE_IMAGE_UNSUPPORTED_FORMAT",
      "UNSAFE_DERIVED_OBJECT_KEY",
    ].includes(normalized) ||
    [
      "GEMINI_PROVIDER_UNAVAILABLE",
      "IMAGE_DISPATCH_UNCERTAIN",
      "IMAGE_ENHANCEMENT_FAILED",
      "MEDIA_ENHANCEMENT_FAILED",
    ].includes(normalized)
  );
}

export default function MediaSection({
  initialAssetId = null,
  onInitialAssetClear,
}: {
  initialAssetId?: number | null;
  onInitialAssetClear?: () => void;
}) {
  const { t, language, formatDate } = useLanguage();
  const access = useEffectiveAccess();
  const { toast, toastVariant, showToast } = useToast();
  const queryClient = useQueryClient();

  const [error, setError] = useState("");
  const [syncMessage, setSyncMessage] = useState("");
  const [isSyncing, setIsSyncing] = useState(false);
  const [search, setSearch] = useState("");
  const [mimeType, setMimeType] = useState("");
  const [sort, setSort] = useState<MediaSort>("newest");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [page, setPage] = useState(1);

  // Inspector & selection state
  const [selectedAsset, setSelectedAsset] = useState<MediaAssetItem | null>(null);
  const inspectorRef = useRef<HTMLElement>(null);
  const [isMobileViewport, setIsMobileViewport] = useState(
    () =>
      typeof window.matchMedia === "function" && window.matchMedia("(max-width: 1023px)").matches,
  );
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [editTitle, setEditTitle] = useState("");
  const [editAlt, setEditAlt] = useState("");
  const [isSavingDetails, setIsSavingDetails] = useState(false);
  const [detailsError, setDetailsError] = useState("");
  const [detailsFieldErrors, setDetailsFieldErrors] = useState<{
    title?: string;
    altText?: string;
  }>({});
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [manualCopyUrl, setManualCopyUrl] = useState("");
  const [pendingDeletionIds, setPendingDeletionIds] = useState<number[] | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteFailures, setDeleteFailures] = useState<MediaDeleteFailure[]>([]);
  const [deleteReviewIds, setDeleteReviewIds] = useState<number[]>([]);
  const [deleteCompletedCount, setDeleteCompletedCount] = useState(0);
  const [deleteRefreshError, setDeleteRefreshError] = useState("");
  const [isReviewingDelete, setIsReviewingDelete] = useState(false);

  // Enhancement state for inspector
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [isReviewingEnhancement, setIsReviewingEnhancement] = useState(false);
  const [enhanceError, setEnhanceError] = useState("");
  const [enhancementReconciliationRequiredFor, setEnhancementReconciliationRequiredFor] = useState<
    number | null
  >(null);
  const [isCheckingEnhancementStatus, setIsCheckingEnhancementStatus] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [pendingInitialAssetId, setPendingInitialAssetId] = useState<number | null>(initialAssetId);
  const previousInitialAssetId = useRef<number | null>(initialAssetId);
  const skipSelectedAssetHydration = useRef(false);

  // Uploading and camera states
  const [isUploading, setIsUploading] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);
  const [showCamera, setShowCamera] = useState(false);

  const mediaQuery = useAdminMedia({ page, limit: 28, search, mimeType, sort }, true);
  const items = mediaQuery.data?.items ?? [];
  const loading = mediaQuery.isFetching;
  const totalCount = mediaQuery.data?.totalCount ?? 0;
  const listError = error || (mediaQuery.error ? t(mediaErrorKey(mediaQuery.error, "read")) : "");
  const selectedAssetId = selectedAsset?.id ?? pendingInitialAssetId ?? null;
  const selectedAssetQuery = useAdminMediaAsset(selectedAssetId);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mediaQuery = window.matchMedia("(max-width: 1023px)");
    const updateViewport = () => setIsMobileViewport(mediaQuery.matches);
    updateViewport();
    mediaQuery.addEventListener("change", updateViewport);
    return () => mediaQuery.removeEventListener("change", updateViewport);
  }, []);

  useModalFocus(inspectorRef, Boolean(selectedAsset) && isMobileViewport, handleCloseInspector);

  useEffect(() => {
    if (previousInitialAssetId.current === initialAssetId) return;
    previousInitialAssetId.current = initialAssetId;
    skipSelectedAssetHydration.current = true;
    setPendingInitialAssetId(initialAssetId);
    setSelectedAsset(null);
    setPreviewUrl(null);
    setEnhanceError("");
  }, [initialAssetId]);

  useEffect(() => {
    if (skipSelectedAssetHydration.current) {
      skipSelectedAssetHydration.current = false;
      return;
    }
    if (!selectedAssetQuery.data || selectedAssetId === null) return;
    const updated = selectedAssetQuery.data;
    setSelectedAsset((current) => (current?.id === updated.id ? updated : (current ?? updated)));
    if (selectedAsset === null && updated.id === initialAssetId) {
      setEditTitle(updated.title || "");
      setEditAlt(updated.altText || "");
    }
    queryClient.setQueriesData<MediaListResponse>(
      { queryKey: ["admin", "media-list"] },
      (current) =>
        current
          ? {
              ...current,
              items: current.items.map((item) => (item.id === updated.id ? updated : item)),
            }
          : current,
    );
    if (["ready", "approved"].includes(updated.enhancementStatus)) setEnhanceError("");
  }, [initialAssetId, queryClient, selectedAsset, selectedAssetId, selectedAssetQuery.data]);

  useEffect(() => {
    setPage((current) => (current === 1 ? current : 1));
  }, [mimeType, search, sort]);

  const fileInputRef = useRef<HTMLInputElement>(null);

  async function refreshAssets(pageNumber = page, throwOnError = false) {
    if (pageNumber !== page) setPage(pageNumber);
    const queryKey = ["admin", "media-list"];
    if (throwOnError) {
      await queryClient.invalidateQueries({ queryKey, refetchType: "none" });
      await queryClient.refetchQueries({ queryKey }, { throwOnError: true });
      return;
    }
    await queryClient.invalidateQueries({ queryKey });
  }

  function updateCachedAsset(updated: MediaAssetItem) {
    queryClient.setQueryData(queryKeys.adminMediaAsset(updated.id), updated);
    queryClient.setQueriesData<MediaListResponse>(
      { queryKey: ["admin", "media-list"] },
      (current) =>
        current
          ? {
              ...current,
              items: current.items.map((item) => (item.id === updated.id ? updated : item)),
            }
          : current,
    );
  }

  async function handleSyncCatalog() {
    if (!access.can("media.write")) return;
    setIsSyncing(true);
    setError("");
    try {
      const res = await syncCatalogMedia();
      if (res.ok) {
        setSyncMessage(t("syncedMediaSuccess", { count: res.syncedCount }));
        setTimeout(() => setSyncMessage(""), 4000);
        try {
          await refreshAssets(1, true);
        } catch {
          setError(
            t("mediaConfirmedRefreshFailed", {
              operation: t("mediaSyncOperation"),
            }),
          );
        }
      } else {
        setError(t("mediaSyncFailed"));
      }
    } catch (err) {
      if (!isAbortError(err)) {
        const key = mediaErrorKey(err, "sync");
        setError(
          key === "mediaOperationOutcomeUnknown"
            ? t(key, { operation: t("mediaSyncOperation") })
            : t(key),
        );
      }
    } finally {
      setIsSyncing(false);
    }
  }

  function handleSelectAsset(asset: MediaAssetItem) {
    setDetailsError("");
    setDetailsFieldErrors({});
    setSelectedAsset(asset);
    queryClient.setQueryData(queryKeys.adminMediaAsset(asset.id), asset);
    setEditTitle(asset.title || "");
    setEditAlt(asset.altText || "");
    setEnhanceError("");
    setCopiedUrl(false);
  }

  function handleCloseInspector() {
    setDetailsError("");
    setDetailsFieldErrors({});
    setSelectedAsset(null);
    setPendingInitialAssetId(null);
    onInitialAssetClear?.();
  }

  function toggleMultiSelect(id: number) {
    setSelectedIds((curr) =>
      curr.includes(id) ? curr.filter((item) => item !== id) : [...curr, id],
    );
  }

  async function handleFileUpload(files: FileList | File[]) {
    if (!access.can("media.write")) return;
    const fileArray = Array.from(files);
    if (!fileArray.length) return;
    setIsUploading(true);
    setError("");
    try {
      let response: Awaited<ReturnType<typeof uploadMediaFiles>>;
      try {
        response = await uploadMediaFiles(fileArray);
      } catch (err) {
        if (!isAbortError(err)) {
          const key = mediaErrorKey(err, "upload");
          setError(
            key === "mediaOperationOutcomeUnknown"
              ? t(key, { operation: t("mediaUploadOperation") })
              : t(key),
          );
        }
        return;
      }
      if (!response.ok || !response.items.length) {
        setError(t("mediaUploadNoAssets"));
        return;
      }
      const firstAsset = response.items[0];
      if (firstAsset) {
        handleSelectAsset(firstAsset);
        showToast(t("mediaUploadSuccess"));
      }
      try {
        await refreshAssets(1, true);
      } catch {
        setError(
          t("mediaConfirmedRefreshFailed", {
            operation: t("mediaUploadOperation"),
          }),
        );
      }
    } finally {
      setIsUploading(false);
      setIsDragOver(false);
    }
  }

  async function handleSaveDetails() {
    if (!access.can("media.write")) return;
    if (!selectedAsset || isSavingDetails) return;
    setIsSavingDetails(true);
    setDetailsError("");
    setDetailsFieldErrors({});
    try {
      const updated = await updateMediaAsset(selectedAsset.id, {
        title: editTitle,
        alt_text: editAlt,
      });
      setSelectedAsset(updated);
      updateCachedAsset(updated);
      setError("");
      showToast(t("mediaDetailsSaved"));
      handleCloseInspector();
    } catch (err) {
      if (isAbortError(err)) return;
      if (err instanceof RequestError && err.status === 422) {
        const fieldErrors = Object.fromEntries(
          err.fieldErrors.flatMap(({ field }) => {
            const normalized = field.split(".").at(-1);
            if (normalized === "title") {
              return [["title", t("mediaDetailsFieldTooLong", { max: 255 })]];
            }
            if (normalized === "alt_text" || normalized === "altText") {
              return [["altText", t("mediaDetailsFieldTooLong", { max: 255 })]];
            }
            return [];
          }),
        ) as { title?: string; altText?: string };
        if (Object.keys(fieldErrors).length) {
          setDetailsFieldErrors(fieldErrors);
        } else {
          setDetailsError(t("mediaDetailsValidationFailed"));
        }
      } else {
        const key = mediaErrorKey(err, "save");
        setDetailsError(
          key === "mediaOperationOutcomeUnknown"
            ? t(key, { operation: t("mediaDetailsSaveOperation") })
            : t(key),
        );
      }
    } finally {
      setIsSavingDetails(false);
    }
  }

  function requestDelete(ids: number[]) {
    if (!ids.length || isDeleting || isReviewingDelete) return;
    setError("");
    setDeleteFailures((current) =>
      current.filter((failure) => deleteReviewIds.includes(failure.id) && ids.includes(failure.id)),
    );
    setDeleteReviewIds((current) => current.filter((id) => ids.includes(id)));
    setDeleteCompletedCount(0);
    setDeleteRefreshError("");
    setPendingDeletionIds(ids);
  }

  async function handleConfirmDelete() {
    if (!access.can("media.write")) return;
    const ids = pendingDeletionIds;
    if (!ids?.length || isDeleting || deleteReviewIds.length > 0) return;
    setIsDeleting(true);
    setDeleteRefreshError("");
    try {
      const outcomes = await Promise.allSettled(
        ids.map(async (id) => {
          const result = await deleteMediaAsset(id);
          return result.ok === true && result.id === id
            ? { id, deleted: true }
            : { id, deleted: false };
        }),
      );
      const deletedIds: number[] = [];
      const failures: MediaDeleteFailure[] = [];
      let refreshError = "";
      outcomes.forEach((outcome, index) => {
        const id = ids[index];
        if (outcome.status === "fulfilled" && outcome.value.deleted) deletedIds.push(id);
        else if (outcome.status === "fulfilled")
          failures.push({ id, kind: "unknown", requestId: null });
        else failures.push(mediaDeleteFailure(outcome.reason, id));
      });

      if (deletedIds.length) {
        if (selectedAsset && deletedIds.includes(selectedAsset.id)) handleCloseInspector();
        setSelectedIds((current) => current.filter((id) => !deletedIds.includes(id)));
        queryClient.setQueriesData<MediaListResponse>(
          { queryKey: ["admin", "media-list"] },
          (current) =>
            current
              ? {
                  ...current,
                  totalCount: Math.max(0, current.totalCount - deletedIds.length),
                  items: current.items.filter((item) => !deletedIds.includes(item.id)),
                }
              : current,
        );
        setDeleteCompletedCount((count) => count + deletedIds.length);
        try {
          await refreshAssets(page, true);
        } catch {
          refreshError = t("mediaConfirmedRefreshFailed", {
            operation: t("mediaDeleteOperation"),
          });
          setDeleteRefreshError(refreshError);
        }
      }
      setDeleteFailures(failures);
      setDeleteReviewIds(
        failures.filter((failure) => failure.kind === "unknown").map(({ id }) => id),
      );
      if (failures.length) {
        const unavailableIds = failures
          .filter((failure) => failure.kind === "unavailable")
          .map(({ id }) => id);
        if (unavailableIds.length) {
          setSelectedIds((current) => current.filter((id) => !unavailableIds.includes(id)));
          if (selectedAsset && unavailableIds.includes(selectedAsset.id)) handleCloseInspector();
        }
        setPendingDeletionIds(
          failures.filter((failure) => failure.kind !== "unavailable").map(({ id }) => id),
        );
      } else {
        setPendingDeletionIds(null);
        if (refreshError) setError(refreshError);
        if (deletedIds.length)
          showToast(
            t("mediaDeleteSuccessCount", { count: deleteCompletedCount + deletedIds.length }),
          );
      }
    } finally {
      setIsDeleting(false);
    }
  }

  async function handleReviewDeleteOutcomes() {
    if (!deleteReviewIds.length || isReviewingDelete) return;
    setIsReviewingDelete(true);
    setDeleteRefreshError("");
    const reviewIds = deleteReviewIds;
    try {
      const outcomes = await Promise.allSettled(reviewIds.map((id) => getMediaAsset(id)));
      const resolved: MediaDeleteFailure[] = [];
      const absentIds: number[] = [];
      outcomes.forEach((outcome, index) => {
        const id = reviewIds[index];
        if (outcome.status === "fulfilled")
          resolved.push({ id, kind: "stillPresent", requestId: null });
        else {
          const failure = mediaDeleteFailure(outcome.reason, id);
          if (failure.kind === "unavailable") {
            absentIds.push(id);
            resolved.push(failure);
          } else resolved.push(failure);
        }
      });
      setDeleteFailures((current) => [
        ...current.filter((failure) => !reviewIds.includes(failure.id)),
        ...resolved,
      ]);
      setDeleteReviewIds(
        resolved.filter((failure) => failure.kind === "unknown").map(({ id }) => id),
      );
      if (absentIds.length) {
        setSelectedIds((current) => current.filter((id) => !absentIds.includes(id)));
        if (selectedAsset && absentIds.includes(selectedAsset.id)) handleCloseInspector();
        setPendingDeletionIds(
          (current) => current?.filter((id) => !absentIds.includes(id)) ?? null,
        );
      }
      try {
        await refreshAssets(page, true);
      } catch {
        setDeleteRefreshError(t("mediaLoadFailed"));
      }
    } finally {
      setIsReviewingDelete(false);
    }
  }

  async function handleTriggerEnhance(id: number) {
    if (!access.can("media.write")) return;
    setIsEnhancing(true);
    setEnhanceError("");
    try {
      const updated = await enhanceMediaAsset(id);
      setSelectedAsset(updated);
      updateCachedAsset(updated);
      setSyncMessage(t("enhancementQueueNotificationMessage"));
      setTimeout(() => setSyncMessage(""), 6000);
    } catch (err) {
      if (isAbortError(err)) return;
      const code = err instanceof RequestError ? err.code : null;
      const uncertain =
        !(err instanceof RequestError) ||
        code === "IMAGE_DISPATCH_UNCERTAIN" ||
        (code !== null && needsEnhancementReconciliation(code)) ||
        err.status === 0 ||
        err.status === 408 ||
        (err.status === 429 && !isSafeEnhancementRetry(code)) ||
        err.status >= 500;
      if (uncertain) setEnhancementReconciliationRequiredFor(id);
      setEnhanceError(
        code === "IMAGE_DISPATCH_UNCERTAIN"
          ? t("enhancementErrorDispatchUncertain")
          : err instanceof RequestError && err.status === 400
            ? t("enhancementErrorProviderConfiguration")
            : err instanceof RequestError && err.status === 403
              ? t("mediaAccessChanged")
              : err instanceof RequestError && err.status === 404
                ? t("mediaDetailsAssetUnavailable")
                : uncertain
                  ? t("enhancementErrorOutcomeUnknown")
                  : code
                    ? t(enhancementErrorTranslationKey(code))
                    : t("unableQueueImageEnhancements"),
      );
    } finally {
      setIsEnhancing(false);
    }
  }

  async function handleReconcileEnhancement(id: number) {
    if (isCheckingEnhancementStatus) return;
    setIsCheckingEnhancementStatus(true);
    setEnhanceError("");
    try {
      const current = await getMediaAsset(id);
      setSelectedAsset((selected) => (selected?.id === id ? current : selected));
      updateCachedAsset(current);
      if (
        current.enhancementStatus !== "failed" ||
        !needsEnhancementReconciliation(current.enhancementError)
      ) {
        setEnhancementReconciliationRequiredFor((requiredFor) =>
          requiredFor === id ? null : requiredFor,
        );
      } else {
        setEnhanceError(
          current.enhancementError === "IMAGE_DISPATCH_UNCERTAIN"
            ? t("enhancementErrorDispatchUncertain")
            : t("enhancementErrorOutcomeUnknown"),
        );
      }
    } catch {
      setEnhanceError(t("enhancementStatusRefreshFailed"));
    } finally {
      setIsCheckingEnhancementStatus(false);
    }
  }

  async function handleReviewEnhance(id: number, decision: "approve" | "revert") {
    if (!access.can("media.write") || isReviewingEnhancement) return;
    setIsReviewingEnhancement(true);
    try {
      const expected =
        selectedAsset?.id === id &&
        Number.isInteger(selectedAsset.generation) &&
        Number.isInteger(selectedAsset.jobId) &&
        (selectedAsset.jobId ?? 0) > 0
          ? {
              generation: selectedAsset.generation,
              job_id: selectedAsset.jobId as number,
            }
          : undefined;
      const updated = await reviewMediaEnhancement(id, decision, expected);
      setSelectedAsset(updated);
      updateCachedAsset(updated);
      showToast(t(decision === "approve" ? "enhancementApproved" : "enhancementRejected"));
    } catch (err) {
      const requestError = err instanceof RequestError ? err : null;
      const uncertain =
        !requestError ||
        requestError.status === 0 ||
        requestError.status === 408 ||
        requestError.status >= 500;
      if (uncertain || requestError?.status === 409) {
        setEnhancementReconciliationRequiredFor(id);
      }
      setEnhanceError(
        requestError?.status === 403
          ? t("mediaAccessChanged")
          : requestError?.status === 404
            ? t("mediaDetailsAssetUnavailable")
            : requestError?.status === 409
              ? t("enhancementReviewConflict")
              : uncertain
                ? t("enhancementErrorOutcomeUnknown")
                : t("unableReviewImageEnhancements"),
      );
    } finally {
      setIsReviewingEnhancement(false);
    }
  }

  async function handleCopyUrl(url: string) {
    setManualCopyUrl("");
    setCopiedUrl(false);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      setManualCopyUrl(url);
    }
  }

  function formatBytes(bytes: number): string {
    if (bytes === 0) return "0 B";
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return (
      new Intl.NumberFormat(language === "ta" ? "ta-LK" : language === "si" ? "si-LK" : "en-LK", {
        maximumFractionDigits: 1,
      }).format(bytes / Math.pow(k, i)) +
      " " +
      sizes[i]
    );
  }

  const totalPages = Math.ceil(totalCount / 28) || 1;
  const selectedEnhancementProgressStatus =
    selectedAsset && isEnhancementInProgress(selectedAsset.enhancementStatus)
      ? selectedAsset.enhancementStatus
      : null;
  const persistedEnhancementError =
    selectedAsset?.enhancementStatus === "failed" ? selectedAsset.enhancementError : null;
  const enhancementFailureMessage =
    enhanceError ||
    (persistedEnhancementError ? t(enhancementErrorTranslationKey(persistedEnhancementError)) : "");
  const enhancementRetryAllowed =
    selectedAsset?.enhancementStatus === "failed" &&
    isSafeEnhancementRetry(persistedEnhancementError) &&
    enhancementReconciliationRequiredFor !== selectedAsset.id;
  const enhancementNeedsReconciliation = Boolean(
    selectedAsset &&
    (enhancementReconciliationRequiredFor === selectedAsset.id ||
      (selectedAsset.enhancementStatus === "failed" &&
        needsEnhancementReconciliation(persistedEnhancementError))),
  );

  return (
    <div
      className={`relative w-full min-w-0 space-y-6 overflow-x-clip ${isDragOver ? "ring-4 ring-brand/20 rounded-2xl" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
          setIsDragOver(false);
        }
      }}
      onDrop={(e) => {
        if (!access.can("media.write")) {
          e.preventDefault();
          return;
        }
        e.preventDefault();
        setIsDragOver(false);
        if (e.dataTransfer.files) void handleFileUpload(e.dataTransfer.files);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/avif"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files) void handleFileUpload(e.target.files);
        }}
      />

      {/* Header bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="block text-xs font-extrabold tracking-[0.14em] uppercase text-brand-dark mb-1">
            {t("adminConsole")}
          </span>
          <h1 className="font-display font-extrabold text-2xl sm:text-3xl text-ink tracking-tight">
            {t("mediaGallery")}
          </h1>
          <p className="text-sm text-slate-600 mt-1">{t("manualImageEnhancementDesc")}</p>
        </div>

        <div className="flex w-full items-center justify-end gap-2 flex-wrap sm:w-auto">
          {selectedIds.length > 0 && (
            <PermissionGate permission="media.write">
              <button
                type="button"
                className="inline-flex items-center gap-1.5 min-h-11 px-3.5 rounded-xl bg-red-50 text-red-700 hover:bg-red-100 border border-red-200 text-xs font-bold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
                onClick={() => requestDelete(selectedIds)}
              >
                <Trash2 size={14} aria-hidden="true" /> {t("bulkDelete")} ({selectedIds.length})
              </button>
            </PermissionGate>
          )}

          <PermissionGate permission="media.write">
            <button
              type="button"
              className="size-11 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 grid place-items-center cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              onClick={handleSyncCatalog}
              disabled={isSyncing}
              title={t("syncFromCatalog")}
              aria-label={t("syncFromCatalog")}
            >
              <RefreshCw
                size={16}
                className={isSyncing ? "animate-spin text-brand" : ""}
                aria-hidden="true"
              />
              <span className="sr-only">{isSyncing ? t("syncing") : t("syncFromCatalog")}</span>
            </button>
          </PermissionGate>

          <PermissionGate permission="media.write">
            <button
              type="button"
              className="size-11 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 grid place-items-center cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              onClick={() => setShowCamera(true)}
              title={t("takePhoto")}
              aria-label={t("takePhoto")}
            >
              <Camera size={16} aria-hidden="true" />
              <span className="sr-only">{t("takePhoto")}</span>
            </button>
          </PermissionGate>

          <button
            type="button"
            className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
            onClick={() => fileInputRef.current?.click()}
            disabled={isUploading}
          >
            <Upload size={15} aria-hidden="true" />{" "}
            {isUploading ? t("uploading") : t("uploadFiles")}
          </button>
        </div>
      </div>

      {syncMessage && (
        <div
          className="p-3 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-semibold"
          role="status"
        >
          {syncMessage}
        </div>
      )}
      {listError && (
        <div
          className="p-3 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs"
          role="alert"
        >
          {listError}
        </div>
      )}
      {toast && <Toast message={toast} variant={toastVariant} />}

      {/* Drag overlay notice */}
      {isDragOver && (
        <div
          className="absolute inset-0 bg-brand/10 backdrop-blur-xs rounded-2xl border-2 border-dashed border-brand z-20 flex flex-col items-center justify-center space-y-2 pointer-events-none text-brand font-bold text-sm"
          aria-hidden="true"
        >
          <Upload size={40} className="animate-bounce" />
          <span>{t("dropFilesToUpload")}</span>
        </div>
      )}

      {/* Toolbar */}
      <div className="grid w-full min-w-0 grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-xs sm:flex sm:flex-wrap sm:items-center sm:justify-between sm:p-4">
        <div className="relative min-w-0 flex-1 flex items-center h-11 px-3 rounded-xl border border-slate-200 bg-slate-50/50 focus-within:bg-white focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20 transition-colors">
          <Search size={15} className="text-slate-400 shrink-0" aria-hidden="true" />
          <label htmlFor="media-gallery-search" className="sr-only">
            {t("mediaSearchPlaceholder")}
          </label>
          <input
            id="media-gallery-search"
            name="media-gallery-search"
            autoComplete="off"
            aria-label={t("mediaSearchPlaceholder")}
            type="search"
            placeholder={t("mediaSearchPlaceholder")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-transparent border-0 outline-none text-xs text-ink px-2 focus-visible:outline-none"
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:flex sm:items-center sm:flex-wrap">
          <select
            name="media-gallery-mime-type"
            autoComplete="off"
            value={mimeType}
            onChange={(e) => setMimeType(e.target.value)}
            aria-label={t("allFormats")}
            className="h-11 min-w-0 w-full px-3 rounded-xl border border-slate-200 bg-slate-50/50 text-xs font-semibold text-slate-700 focus-visible:bg-white focus-visible:border-brand focus-visible:outline-none sm:w-auto"
          >
            <option value="">{t("allFormats")}</option>
            <option value="image/jpeg">JPEG</option>
            <option value="image/png">PNG</option>
            <option value="image/webp">WEBP</option>
            <option value="image/avif">AVIF</option>
          </select>

          <select
            name="media-gallery-sort"
            autoComplete="off"
            value={sort}
            onChange={(e) => {
              const nextSort = e.target.value;
              if (
                nextSort === "newest" ||
                nextSort === "oldest" ||
                nextSort === "name" ||
                nextSort === "size"
              ) {
                setSort(nextSort);
              }
            }}
            aria-label={t("sortField")}
            className="h-11 min-w-0 w-full px-3 rounded-xl border border-slate-200 bg-slate-50/50 text-xs font-semibold text-slate-700 focus-visible:bg-white focus-visible:border-brand focus-visible:outline-none sm:w-auto"
          >
            <option value="newest">{t("newestFirst")}</option>
            <option value="oldest">{t("oldestFirst")}</option>
            <option value="name">{t("sortByName")}</option>
            <option value="size">{t("sortBySize")}</option>
          </select>

          <div className="col-span-2 flex w-fit items-center rounded-xl border border-slate-200 p-0.5 bg-slate-50 sm:col-span-1">
            <button
              type="button"
              className={`size-11 rounded-lg grid place-items-center cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${viewMode === "grid" ? "bg-white text-brand shadow-2xs font-bold" : "text-slate-500 hover:text-slate-800"}`}
              onClick={() => setViewMode("grid")}
              title={t("gridView")}
              aria-label={t("gridView")}
              aria-pressed={viewMode === "grid"}
            >
              <Grid size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`size-11 rounded-lg grid place-items-center cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${viewMode === "list" ? "bg-white text-brand shadow-2xs font-bold" : "text-slate-500 hover:text-slate-800"}`}
              onClick={() => setViewMode("list")}
              title={t("listView")}
              aria-label={t("listView")}
              aria-pressed={viewMode === "list"}
            >
              <List size={15} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {/* Main content grid or list */}
      <div className="flex w-full min-w-0 items-start gap-6">
        <div className="flex-1 min-w-0 space-y-4">
          {loading ? (
            <div
              className="py-16 text-center text-xs text-slate-500 animate-pulse"
              role="status"
              aria-live="polite"
              aria-busy="true"
            >
              {t("loading")}
            </div>
          ) : items.length === 0 ? (
            <div className="p-12 rounded-2xl border border-slate-200 bg-white shadow-xs text-center space-y-3">
              <ImageIcon size={48} className="mx-auto text-slate-300" aria-hidden="true" />
              <h3 className="font-display font-bold text-base text-ink">{t("noMediaFound")}</h3>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">{t("uploadFirstMedia")}</p>
              <div className="flex items-center justify-center gap-2.5 pt-2">
                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-xl bg-brand hover:bg-brand-dark text-white font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={15} aria-hidden="true" /> {t("uploadFiles")}
                </button>
                <PermissionGate permission="media.write">
                  <button
                    type="button"
                    className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    onClick={() => setShowCamera(true)}
                  >
                    <Camera size={15} aria-hidden="true" /> {t("takePhoto")}
                  </button>
                </PermissionGate>
                <PermissionGate permission="media.write">
                  <button
                    type="button"
                    className="inline-flex items-center gap-1.5 min-h-11 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    onClick={handleSyncCatalog}
                    disabled={isSyncing}
                  >
                    <RefreshCw
                      size={15}
                      className={isSyncing ? "animate-spin" : ""}
                      aria-hidden="true"
                    />{" "}
                    {isSyncing ? t("syncing") : t("syncFromCatalog")}
                  </button>
                </PermissionGate>
              </div>
            </div>
          ) : viewMode === "grid" ? (
            <div className="grid w-full min-w-0 grid-cols-[repeat(2,minmax(0,1fr))] gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
              {items.map((asset) => {
                const isSelected = selectedAsset?.id === asset.id;
                const isMultiSelected = selectedIds.includes(asset.id);
                const enhancementProgressStatus = isEnhancementInProgress(asset.enhancementStatus)
                  ? asset.enhancementStatus
                  : null;
                const enhancementInProgress = enhancementProgressStatus !== null;
                const displayUrl =
                  asset.enhancementStatus === "approved" && asset.enhancedUrl
                    ? asset.enhancedUrl
                    : asset.publicUrl;

                return (
                  <article
                    key={asset.id}
                    className={`group relative min-w-0 overflow-hidden rounded-2xl border bg-white shadow-xs transition-[border-color,box-shadow,background-color] hover:shadow-sm ${isSelected ? "border-brand ring-2 ring-brand/30" : isMultiSelected ? "border-brand bg-brand-soft/20" : "border-slate-200 hover:border-slate-300"}`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectAsset(asset)}
                      aria-label={`${asset.title || asset.filename}${enhancementInProgress ? `, ${asset.enhancementStatus === "queued" ? t("enhancementQueued") : t("enhancementProcessing")}` : ""}`}
                      aria-busy={enhancementInProgress}
                      className="block w-full text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
                    >
                      <div className="aspect-square bg-slate-100 relative overflow-hidden flex items-center justify-center">
                        <img
                          src={displayUrl}
                          alt={asset.altText || asset.title || asset.filename}
                          className="size-full object-cover group-hover:scale-105 transition-transform duration-300"
                          width={800}
                          height={800}
                          loading="lazy"
                        />

                        {enhancementProgressStatus && (
                          <EnhancementProgressIndicator status={enhancementProgressStatus} />
                        )}

                        {asset.enhancedUrl && (
                          <span
                            className="absolute top-2 right-2 size-5 rounded-md bg-purple-600/90 text-white grid place-items-center shadow-2xs"
                            title={t("enhancedBadge")}
                          >
                            <Sparkles size={11} aria-hidden="true" />
                            <span className="sr-only">{t("enhancedBadge")}</span>
                          </span>
                        )}

                        {asset.usageCount > 0 && (
                          <span
                            className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded-md bg-black/60 text-white text-[9px] font-bold"
                            title={t("usedInProducts", { count: asset.usageCount })}
                          >
                            {t("usedInProducts", { count: asset.usageCount })}
                          </span>
                        )}
                      </div>

                      <div className="p-2.5 bg-white border-t border-slate-100">
                        <strong
                          className="block text-xs font-bold text-ink truncate"
                          title={asset.filename}
                        >
                          {asset.title || asset.filename}
                        </strong>
                        <span className="block text-[10px] text-slate-400 font-medium truncate mt-0.5">
                          {asset.width && asset.height ? `${asset.width}×${asset.height} • ` : ""}
                          {formatBytes(asset.sizeBytes)}
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      className={`absolute top-2 left-2 z-10 size-11 rounded-md border grid place-items-center cursor-pointer transition-[background-color,border-color,color,opacity] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${isMultiSelected ? "bg-brand border-brand text-white" : "bg-white/80 border-slate-300 text-transparent opacity-0 group-hover:opacity-100"}`}
                      onClick={() => toggleMultiSelect(asset.id)}
                      aria-label={t("selectMediaAsset")}
                      aria-pressed={isMultiSelected}
                    >
                      {isMultiSelected && <Check size={12} aria-hidden="true" />}
                    </button>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-white overflow-x-auto shadow-xs">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-slate-500 font-bold uppercase tracking-wider border-b border-slate-200">
                    <th className="p-3 w-9"></th>
                    <th className="p-3 w-16">{t("preview")}</th>
                    <th className="p-3">{t("name")}</th>
                    <th className="p-3">{t("dimensions")}</th>
                    <th className="p-3">{t("fileSize")}</th>
                    <th className="p-3">{t("aiStatus")}</th>
                    <th className="p-3">{t("catalogUsage")}</th>
                    <th className="p-3">{t("uploaded")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((asset) => {
                    const isSelected = selectedAsset?.id === asset.id;
                    const isMultiSelected = selectedIds.includes(asset.id);
                    const enhancementProgressStatus = isEnhancementInProgress(
                      asset.enhancementStatus,
                    )
                      ? asset.enhancementStatus
                      : null;
                    const enhancementInProgress = enhancementProgressStatus !== null;
                    const displayUrl =
                      asset.enhancementStatus === "approved" && asset.enhancedUrl
                        ? asset.enhancedUrl
                        : asset.publicUrl;

                    return (
                      <tr
                        key={asset.id}
                        tabIndex={0}
                        aria-label={`${asset.title || asset.filename}${enhancementProgressStatus ? `, ${asset.enhancementStatus === "queued" ? t("enhancementQueued") : t("enhancementProcessing")}` : ""}`}
                        aria-busy={enhancementInProgress}
                        className={`hover:bg-slate-50/50 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand ${isSelected ? "bg-brand-soft/20" : isMultiSelected ? "bg-slate-50" : ""}`}
                        onClick={() => handleSelectAsset(asset)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            handleSelectAsset(asset);
                          }
                        }}
                      >
                        <td className="p-3">
                          <label
                            className="inline-flex size-11 items-center justify-center rounded-lg cursor-pointer focus-within:ring-2 focus-within:ring-brand"
                            onClick={(event) => event.stopPropagation()}
                          >
                            <span className="sr-only">{t("selectMediaAsset")}</span>
                            <input
                              type="checkbox"
                              checked={isMultiSelected}
                              onChange={() => toggleMultiSelect(asset.id)}
                              onClick={(e) => e.stopPropagation()}
                              className="rounded text-brand focus:ring-brand cursor-pointer"
                              aria-label={t("selectMediaAsset")}
                            />
                          </label>
                        </td>
                        <td className="p-3">
                          <img
                            src={displayUrl}
                            alt=""
                            className="size-10 rounded-lg object-cover bg-slate-100"
                            width={40}
                            height={40}
                            loading="lazy"
                          />
                        </td>
                        <td className="p-3">
                          <strong className="block font-bold text-ink">
                            {asset.title || asset.filename}
                          </strong>
                          <small className="text-[11px] text-slate-400">{asset.filename}</small>
                        </td>
                        <td className="p-3 tabular-nums">
                          {asset.width && asset.height ? `${asset.width} × ${asset.height}` : "—"}
                        </td>
                        <td className="p-3 tabular-nums">{formatBytes(asset.sizeBytes)}</td>
                        <td className="p-3">
                          {enhancementProgressStatus ? (
                            <EnhancementProgressBadge status={enhancementProgressStatus} />
                          ) : asset.enhancedUrl ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                              <Sparkles size={11} aria-hidden="true" />
                              {t("enhancedBadge")}
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                              {t("enhancementNotStarted")}
                            </span>
                          )}
                        </td>
                        <td className="p-3">
                          {asset.usageCount > 0 ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-700">
                              {t("usedInProducts", { count: asset.usageCount })}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="p-3 text-slate-400 tabular-nums">
                          {formatDate(asset.createdAt)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between gap-3 pt-2">
              <button
                type="button"
                className="size-11 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 grid place-items-center cursor-pointer transition-colors disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                disabled={page <= 1}
                onClick={() => void refreshAssets(page - 1)}
                aria-label={t("paginationPrevious")}
              >
                <ChevronLeft size={16} aria-hidden="true" />
              </button>
              <span className="text-xs font-semibold text-slate-600">
                {t("pageOfItems", { page, totalPages, count: totalCount })}
              </span>
              <button
                type="button"
                className="size-11 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 grid place-items-center cursor-pointer transition-colors disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                disabled={page >= totalPages}
                onClick={() => void refreshAssets(page + 1)}
                aria-label={t("paginationNext")}
              >
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {/* Side Inspector Drawer */}
        {selectedAsset && (
          <div className="fixed inset-0 z-50 flex items-end bg-slate-950/55 backdrop-blur-xs lg:static lg:z-auto lg:block lg:shrink-0 lg:bg-transparent lg:backdrop-blur-none">
            <button
              type="button"
              className="absolute inset-0 cursor-default lg:hidden"
              onClick={handleCloseInspector}
              aria-label={t("close")}
            />
            <aside
              ref={inspectorRef}
              className="relative z-10 max-h-[calc(100dvh-24px)] w-full min-w-0 overflow-y-auto overscroll-contain rounded-t-3xl border border-slate-200 bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-modal lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:w-80 lg:shrink-0 lg:rounded-2xl lg:shadow-xs"
              aria-label={t("mediaDetails")}
              aria-modal={isMobileViewport ? true : undefined}
              role={isMobileViewport ? "dialog" : undefined}
              tabIndex={-1}
            >
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h3 className="font-display font-bold text-sm text-ink">{t("mediaDetails")}</h3>
                <button
                  type="button"
                  className="size-11 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 grid place-items-center cursor-pointer transition-colors border border-transparent hover:border-slate-200 bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  onClick={handleCloseInspector}
                  aria-label={t("close")}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>

              <div className="space-y-4">
                {/* Before/after preview keeps the original visible during review. */}
                <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-50 p-2 space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <figure className="space-y-1">
                      <button
                        type="button"
                        className="group/preview block w-full rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                        onClick={() => setPreviewUrl(selectedAsset.publicUrl)}
                        aria-label={t("viewFullImage")}
                      >
                        <span className="relative block">
                          <img
                            src={selectedAsset.publicUrl}
                            alt={selectedAsset.altText || selectedAsset.filename}
                            className="aspect-square rounded-lg object-cover bg-white w-full"
                            width={800}
                            height={800}
                          />
                          <span className="absolute bottom-2 right-2 grid size-11 place-items-center rounded-xl bg-slate-950/70 text-white opacity-100 transition-opacity sm:opacity-0 sm:group-hover/preview:opacity-100 sm:group-focus-visible/preview:opacity-100">
                            <Eye size={16} aria-hidden="true" />
                          </span>
                        </span>
                      </button>
                      <figcaption className="text-[10px] font-bold text-center text-slate-400 uppercase">
                        {t("originalImage")}
                      </figcaption>
                    </figure>
                    {selectedAsset.enhancedUrl ? (
                      <figure className="space-y-1">
                        <button
                          type="button"
                          className="group/preview block w-full rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-600 focus-visible:ring-offset-2"
                          onClick={() => setPreviewUrl(selectedAsset.enhancedUrl ?? null)}
                          aria-label={t("viewFullImage")}
                        >
                          <span className="relative block">
                            <img
                              src={selectedAsset.enhancedUrl}
                              alt={selectedAsset.altText || selectedAsset.filename}
                              className="aspect-square rounded-lg object-cover bg-white w-full border border-purple-200"
                              width={800}
                              height={800}
                            />
                            <span className="absolute bottom-2 right-2 grid size-11 place-items-center rounded-xl bg-purple-950/75 text-white opacity-100 transition-opacity sm:opacity-0 sm:group-hover/preview:opacity-100 sm:group-focus-visible/preview:opacity-100">
                              <Eye size={16} aria-hidden="true" />
                            </span>
                          </span>
                        </button>
                        <figcaption className="text-[10px] font-bold text-center text-purple-700 uppercase">
                          {t("enhancedCandidate")}
                        </figcaption>
                      </figure>
                    ) : selectedEnhancementProgressStatus ? (
                      <figure className="space-y-1">
                        <div className="relative aspect-square overflow-hidden rounded-lg border border-purple-200 bg-purple-50/70">
                          <div
                            className="absolute inset-0 grid place-items-center text-purple-300"
                            aria-hidden="true"
                          >
                            <Sparkles size={28} />
                          </div>
                          <EnhancementProgressIndicator
                            status={selectedEnhancementProgressStatus}
                          />
                        </div>
                        <figcaption className="text-[10px] font-bold text-center text-purple-700 uppercase">
                          {t("enhancedCandidate")}
                        </figcaption>
                      </figure>
                    ) : null}
                  </div>
                </div>

                {/* AI Enhancement panel inside inspector */}
                <div className="p-3.5 rounded-xl border border-purple-200 bg-purple-50/50 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <strong className="block text-xs font-bold text-purple-950">
                        {t("imageEnhancement")}
                      </strong>
                      <small className="block text-[11px] text-purple-700 leading-tight">
                        {t("imageEnhancementDesc")}
                      </small>
                    </div>

                    {selectedAsset.enhancementStatus !== "failed" && (
                      <PermissionGate permission="media.write">
                        <button
                          type="button"
                          className="size-11 rounded-xl bg-purple-600 hover:bg-purple-700 text-white grid place-items-center cursor-pointer transition-colors disabled:opacity-50 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-600 focus-visible:ring-offset-2"
                          disabled={
                            isEnhancing ||
                            enhancementReconciliationRequiredFor === selectedAsset.id ||
                            ["queued", "processing"].includes(selectedAsset.enhancementStatus)
                          }
                          onClick={() => void handleTriggerEnhance(selectedAsset.id)}
                          title={t("enhanceWithAI")}
                          aria-label={t("enhanceWithAI")}
                        >
                          <Sparkles size={15} aria-hidden="true" />
                        </button>
                      </PermissionGate>
                    )}
                  </div>

                  {(isEnhancing || selectedEnhancementProgressStatus) && (
                    <div className="space-y-1" role="status">
                      <div className="flex justify-between text-[11px] font-bold text-purple-900">
                        <span>
                          {selectedEnhancementProgressStatus === "processing"
                            ? t("enhancementGenerating")
                            : t("enhancementPreparing")}
                        </span>
                        <span>
                          {t("enhancementStep", {
                            step: selectedEnhancementProgressStatus === "processing" ? 2 : 1,
                          })}
                        </span>
                      </div>
                      <div className="h-1.5 w-full bg-purple-200 rounded-full overflow-hidden">
                        <div
                          className={`h-full bg-purple-600 rounded-full animate-enhancement-wave ${selectedEnhancementProgressStatus === "processing" ? "w-2/3" : "w-1/3"}`}
                        />
                      </div>
                    </div>
                  )}

                  {enhancementFailureMessage && (
                    <small
                      className="block text-xs font-semibold leading-relaxed text-red-600"
                      role="alert"
                    >
                      {enhancementFailureMessage}
                    </small>
                  )}

                  {enhancementNeedsReconciliation && (
                    <button
                      type="button"
                      className="min-h-11 w-full rounded-xl border border-amber-300 bg-amber-50 px-4 text-xs font-bold text-amber-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 focus-visible:ring-offset-2 disabled:opacity-50"
                      disabled={isCheckingEnhancementStatus}
                      onClick={() => void handleReconcileEnhancement(selectedAsset.id)}
                    >
                      {isCheckingEnhancementStatus
                        ? t("checkingEnhancementStatus")
                        : t("refreshEnhancementStatus")}
                    </button>
                  )}

                  <div className="text-[11px] font-semibold text-purple-800" role="status">
                    {selectedAsset.enhancementStatus === "queued" && t("enhancementQueued")}
                    {selectedAsset.enhancementStatus === "processing" && t("enhancementProcessing")}
                    {selectedAsset.enhancementStatus === "ready" && t("enhancementPendingApproval")}
                    {selectedAsset.enhancementStatus === "approved" && t("enhancementApproved")}
                    {selectedAsset.enhancementStatus === "failed" && t("enhancementFailed")}
                    {selectedAsset.enhancementStatus === "not_started" &&
                      t("enhancementNotStarted")}
                  </div>

                  {enhancementRetryAllowed && (
                    <PermissionGate permission="media.write">
                      <button
                        type="button"
                        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-purple-300 bg-white px-4 text-xs font-bold text-purple-800 transition-colors hover:bg-purple-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-600 focus-visible:ring-offset-2 disabled:opacity-50"
                        disabled={isEnhancing}
                        onClick={() => void handleTriggerEnhance(selectedAsset.id)}
                      >
                        <RefreshCw
                          className={isEnhancing ? "animate-spin" : ""}
                          size={14}
                          aria-hidden="true"
                        />
                        {t("retryImageEnhancement")}
                      </button>
                    </PermissionGate>
                  )}

                  {selectedAsset.enhancementStatus === "ready" && selectedAsset.enhancedUrl && (
                    <PermissionGate permission="media.write">
                      <button
                        type="button"
                        className="w-full min-h-11 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-600 focus-visible:ring-offset-2"
                        disabled={enhancementNeedsReconciliation || isReviewingEnhancement}
                        onClick={() => void handleReviewEnhance(selectedAsset.id, "approve")}
                      >
                        <Check size={14} aria-hidden="true" /> {t("applyEnhancement")}
                      </button>
                    </PermissionGate>
                  )}

                  {selectedAsset.enhancedUrl && (
                    <div className="flex justify-end pt-1">
                      <PermissionGate permission="media.write">
                        <button
                          type="button"
                          className="min-h-11 px-3 text-[11px] font-bold text-red-600 hover:underline border-0 bg-transparent cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 rounded-lg"
                          disabled={enhancementNeedsReconciliation || isReviewingEnhancement}
                          onClick={() => void handleReviewEnhance(selectedAsset.id, "revert")}
                        >
                          {t("revertEnhancement")}
                        </button>
                      </PermissionGate>
                    </div>
                  )}
                </div>

                {/* Metadata list */}
                <dl className="space-y-3 text-xs">
                  <div className="space-y-1">
                    <dt className="font-bold text-slate-700">
                      <label htmlFor="media-asset-title">{t("imageTitle")}</label>
                    </dt>
                    <dd>
                      <input
                        type="text"
                        id="media-asset-title"
                        name="media-asset-title"
                        autoComplete="off"
                        value={editTitle}
                        maxLength={255}
                        aria-invalid={detailsFieldErrors.title ? true : undefined}
                        aria-describedby={
                          detailsFieldErrors.title ? "media-asset-title-error" : undefined
                        }
                        onChange={(e) => {
                          setEditTitle(e.target.value);
                          setDetailsFieldErrors((current) => ({ ...current, title: undefined }));
                        }}
                        placeholder={t("titlePlaceholder")}
                        className="w-full h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs text-ink focus-visible:border-brand focus-visible:outline-none"
                      />
                      {detailsFieldErrors.title && (
                        <p id="media-asset-title-error" className="text-xs text-red-700">
                          {detailsFieldErrors.title}
                        </p>
                      )}
                    </dd>
                  </div>

                  <div className="space-y-1">
                    <dt className="font-bold text-slate-700">
                      <label htmlFor="media-asset-alt">{t("altText")}</label>
                    </dt>
                    <dd>
                      <input
                        type="text"
                        id="media-asset-alt"
                        name="media-asset-alt"
                        autoComplete="off"
                        value={editAlt}
                        maxLength={255}
                        aria-invalid={detailsFieldErrors.altText ? true : undefined}
                        aria-describedby={
                          detailsFieldErrors.altText ? "media-asset-alt-error" : undefined
                        }
                        onChange={(e) => {
                          setEditAlt(e.target.value);
                          setDetailsFieldErrors((current) => ({ ...current, altText: undefined }));
                        }}
                        placeholder={t("altTextPlaceholder")}
                        className="w-full h-11 rounded-xl border border-slate-300 bg-white px-3 text-xs text-ink focus-visible:border-brand focus-visible:outline-none"
                      />
                      {detailsFieldErrors.altText && (
                        <p id="media-asset-alt-error" className="text-xs text-red-700">
                          {detailsFieldErrors.altText}
                        </p>
                      )}
                    </dd>
                  </div>

                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <dt className="text-slate-400 font-medium">{t("fileSize")}</dt>
                    <dd className="font-bold text-ink tabular-nums">
                      {formatBytes(selectedAsset.sizeBytes)}
                    </dd>
                  </div>

                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <dt className="text-slate-400 font-medium">{t("dimensions")}</dt>
                    <dd className="font-bold text-ink tabular-nums">
                      {selectedAsset.width && selectedAsset.height
                        ? `${selectedAsset.width} × ${selectedAsset.height} px`
                        : "—"}
                    </dd>
                  </div>

                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <dt className="text-slate-400 font-medium">{t("uploadedOn")}</dt>
                    <dd className="font-bold text-ink tabular-nums">
                      {formatDate(selectedAsset.createdAt)}
                    </dd>
                  </div>

                  {selectedAsset.usageCount > 0 && (
                    <div className="flex justify-between py-1 border-b border-slate-100">
                      <dt className="text-slate-400 font-medium">{t("usage")}</dt>
                      <dd className="font-bold text-brand">
                        {t("usedInProducts", { count: selectedAsset.usageCount })}
                      </dd>
                    </div>
                  )}
                </dl>

                {/* Actions */}
                <div className="space-y-2 pt-2 border-t border-slate-100">
                  {detailsError && (
                    <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
                      {detailsError}
                    </p>
                  )}
                  <PermissionGate permission="media.write">
                    <button
                      type="button"
                      className="w-full min-h-11 rounded-xl bg-brand-btn hover:bg-brand-btn-hover text-white font-bold text-xs cursor-pointer disabled:opacity-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                      disabled={isSavingDetails}
                      onClick={handleSaveDetails}
                    >
                      {isSavingDetails ? t("saving") : t("saveDetails")}
                    </button>
                  </PermissionGate>

                  <button
                    type="button"
                    className="w-full min-h-11 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                    onClick={() =>
                      handleCopyUrl(selectedAsset.enhancedUrl || selectedAsset.publicUrl)
                    }
                  >
                    {copiedUrl ? (
                      <Check size={14} className="text-emerald-600" aria-hidden="true" />
                    ) : (
                      <Copy size={14} aria-hidden="true" />
                    )}
                    {copiedUrl ? t("copiedToClipboard") : t("copyImageUrl")}
                  </button>
                  {manualCopyUrl === (selectedAsset.enhancedUrl || selectedAsset.publicUrl) && (
                    <label className="block text-xs font-semibold">
                      {t("copyManually")}
                      <input
                        className="w-full rounded-lg border p-2"
                        value={manualCopyUrl}
                        readOnly
                        onFocus={(event) => event.currentTarget.select()}
                      />
                    </label>
                  )}

                  <PermissionGate permission="media.write">
                    <button
                      type="button"
                      className="w-full min-h-11 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
                      onClick={() => requestDelete([selectedAsset.id])}
                    >
                      <Trash2 size={14} aria-hidden="true" /> {t("deleteMedia")}
                    </button>
                  </PermissionGate>
                </div>
              </div>
            </aside>
          </div>
        )}
      </div>

      {previewUrl && selectedAsset && (
        <Dialog
          kicker={t("mediaGallery")}
          title={selectedAsset.title || selectedAsset.filename}
          closeLabel={t("close")}
          onClose={() => setPreviewUrl(null)}
          overlayClassName="z-[60]"
          className="z-[61] w-[min(960px,calc(100%-24px))]"
          contentClassName="bg-slate-950 p-2 sm:p-4"
        >
          <img
            src={previewUrl}
            alt={selectedAsset.altText || selectedAsset.filename}
            className="mx-auto max-h-[72dvh] w-auto max-w-full rounded-xl object-contain"
            width={1600}
            height={1600}
          />
        </Dialog>
      )}

      {showCamera && (
        <CameraCaptureModal
          onClose={() => setShowCamera(false)}
          onCapture={(file) => void handleFileUpload([file])}
        />
      )}

      {pendingDeletionIds && (
        <Dialog
          kicker={t("mediaGallery")}
          title={t("deleteMedia")}
          closeLabel={t("close")}
          onClose={() => !isDeleting && !isReviewingDelete && setPendingDeletionIds(null)}
          overlayClassName="z-[60]"
          className="z-[61]"
        >
          <form
            className="space-y-5"
            onSubmit={(event) => {
              event.preventDefault();
              void handleConfirmDelete();
            }}
          >
            {pendingDeletionIds.length > 0 ? (
              <p className="text-sm leading-6 text-slate-600">
                {t("deleteMediaConfirm", { count: pendingDeletionIds.length })}
              </p>
            ) : (
              <p className="text-sm leading-6 text-slate-600" role="status">
                {t("mediaDeleteNoPendingItems")}
              </p>
            )}
            {deleteCompletedCount > 0 && deleteFailures.length > 0 && (
              <p
                className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-semibold text-emerald-800"
                role="status"
              >
                {t("mediaDeletePartialSummary", {
                  deleted: deleteCompletedCount,
                  failed: deleteFailures.length,
                })}
              </p>
            )}
            {deleteFailures.length > 0 && (
              <div
                className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700"
                role="alert"
              >
                <ul className="list-disc space-y-2 pl-5">
                  {deleteFailures.map((failure) => (
                    <li key={failure.id}>
                      {t("mediaDeleteAssetLabel", { id: failure.id })}:{" "}
                      {t(mediaDeleteFailureKey(failure.kind))}
                      {failure.requestId && (
                        <span className="block break-all font-normal">
                          {t("errorReference")}: {failure.requestId}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {deleteRefreshError && (
              <p
                className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold text-amber-900"
                role="alert"
              >
                {deleteRefreshError}
              </p>
            )}
            {deleteReviewIds.length > 0 && (
              <button
                type="button"
                disabled={isReviewingDelete}
                onClick={() => void handleReviewDeleteOutcomes()}
                className="min-h-11 rounded-xl border border-brand/30 bg-white px-4 text-xs font-bold text-brand-dark hover:bg-brand-soft/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60"
              >
                {isReviewingDelete ? t("loading") : t("mediaDeleteReviewResults")}
              </button>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={isDeleting || isReviewingDelete}
                onClick={() => setPendingDeletionIds(null)}
                className="min-h-11 rounded-xl border border-slate-200 bg-white px-4 text-xs font-bold text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {t("cancel")}
              </button>
              <AsyncButton
                type="submit"
                disabled={
                  isReviewingDelete || pendingDeletionIds.length === 0 || deleteReviewIds.length > 0
                }
                pending={isDeleting || isReviewingDelete}
                pendingLabel={t("deleting")}
                className="min-h-11 rounded-xl bg-red-600 text-xs font-extrabold text-white hover:bg-red-700 focus-visible:ring-red-600"
              >
                {t("deleteMedia")}
              </AsyncButton>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
