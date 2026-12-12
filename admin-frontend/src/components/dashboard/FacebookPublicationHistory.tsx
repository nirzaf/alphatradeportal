import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Dialog, useLanguage } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { Link, useLocation } from "react-router-dom";
import {
  previewFacebookDraft,
  type FacebookPublicationHistoryItem,
  type FacebookPreviewInput,
  type FacebookPublishPreview,
} from "@/api/facebookPublishing";
import type { FacebookPublishingController } from "@/hooks/useFacebookPublishing";
import { updateAdminQuery } from "./adminDashboardQuery";
import {
  facebookPreviewErrorMessage,
  facebookPreviewExpiresAt,
  isFacebookPreflightRejection,
} from "./facebookRecoveryGuidance";

type Props = {
  controller: FacebookPublishingController;
  onReconnect?: (pageId: string) => void;
  summaryOnly?: boolean;
};

function retryAllowed(item: FacebookPublicationHistoryItem) {
  return (
    item.status === "failed" &&
    item.retryable &&
    (item.retryAvailability === undefined || item.retryAvailability === "eligible")
  );
}

export default function FacebookPublicationHistory({
  controller,
  onReconnect,
  summaryOnly,
}: Props) {
  const { t, language } = useLanguage();
  const location = useLocation();
  const [error, setError] = useState("");
  const [retryPreview, setRetryPreview] = useState<{
    input: FacebookPreviewInput;
    details: FacebookPublishPreview;
    context: string;
    connectionUpdatedAt?: string | null;
    expiresAt: number;
  } | null>(null);
  const [retryImage, setRetryImage] = useState<"loading" | "loaded" | "failed">("loading");
  const preparingRetry = useRef(false);
  const [referenceCopyFeedback, setReferenceCopyFeedback] = useState<{
    reference: string;
    copied: boolean;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const refreshedRetryWaits = useRef(new Set<string>());
  const contextRef = useRef(controller.context);
  contextRef.current = controller.context;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    setRetryPreview(null);
    setError("");
    setSaving(false);
    refreshedRetryWaits.current.clear();
  }, [controller.context]);
  const items = controller.historyItems;
  const total = controller.historyTotal;
  const filters = controller.historyFilters;
  const hasFilters = Object.values(filters).some(Boolean);
  const narrowedAttempts = Boolean(
    filters.status ||
    filters.language ||
    filters.createdFrom ||
    filters.createdTo ||
    filters.productSearch ||
    filters.productId,
  );
  const loading = controller.historyQuery.isPending;
  const refreshing = controller.historyQuery.isFetching;
  const readError = controller.historyQuery.isError;
  const checkingRetry = refreshing || controller.pagesQuery.isFetching;
  const retryReadFailed = readError || controller.pagesQuery.isError;
  const retrySource = retryPreview
    ? items.find((item) => item.operationId === retryPreview.input.retryOfOperationId)
    : null;
  const retryPage = retryPreview
    ? controller.pages.find((page) => page.pageId === retryPreview.input.pageId)
    : null;
  const previewCurrent = Boolean(
    retryPreview &&
    !summaryOnly &&
    controller.authorized &&
    retryPreview.context === controller.context &&
    retryPage &&
    retryPage.hasStoredAuthorization !== false &&
    retryPage.connectionUpdatedAt === retryPreview.connectionUpdatedAt &&
    retrySource &&
    retryAllowed(retrySource) &&
    retrySource.pageId === retryPreview.input.pageId &&
    retrySource.revisionId === retryPreview.input.revisionId &&
    retrySource.language === retryPreview.input.language,
  );
  const canConfirmRetry =
    previewCurrent && !saving && !retryReadFailed && !checkingRetry && retryImage === "loaded";

  useEffect(() => {
    if (!retryPreview || saving) return;
    function expire() {
      setRetryPreview(null);
      setError(t("facebookPreviewStale"));
    }
    if (!previewCurrent) {
      if (retryPreview.context === controller.context) expire();
      return;
    }
    const timer = window.setTimeout(expire, Math.max(0, retryPreview.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [controller.context, previewCurrent, retryPreview, saving, t]);
  const refreshHistory = controller.refreshHistory;
  const refreshPages = controller.refreshPages;
  const pageReadFailed = controller.pagesQuery.isError;
  const updateHistoryFilters = controller.updateHistoryFilters;
  const statusCounts = controller.historyStatusCounts;
  const [searchDraft, setSearchDraft] = useState(filters.productSearch);
  const [fromDateDraft, setFromDateDraft] = useState(filters.createdFrom?.slice(0, 10) ?? "");
  const [toDateDraft, setToDateDraft] = useState(() => {
    if (!filters.createdTo) return "";
    const exclusiveTo = Date.parse(filters.createdTo);
    return Number.isFinite(exclusiveTo) ? new Date(exclusiveTo - 1).toISOString().slice(0, 10) : "";
  });
  const refresh = useCallback(async () => {
    setError("");
    await Promise.all([refreshHistory(), pageReadFailed && refreshPages()]);
  }, [pageReadFailed, refreshHistory, refreshPages]);

  async function copyReference(reference: string) {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(reference);
      setReferenceCopyFeedback({ reference, copied: true });
    } catch {
      setReferenceCopyFeedback({ reference, copied: false });
    }
  }

  useEffect(() => setSearchDraft(filters.productSearch), [filters.productSearch]);
  useEffect(() => {
    const normalized = searchDraft.trim();
    if (normalized === filters.productSearch) return;
    const timer = window.setTimeout(
      () => updateHistoryFilters({ marketingHistorySearch: normalized || undefined }, true),
      300,
    );
    return () => window.clearTimeout(timer);
  }, [filters.productSearch, searchDraft, updateHistoryFilters]);

  useEffect(() => {
    setFromDateDraft(filters.createdFrom?.slice(0, 10) ?? "");
    if (!filters.createdTo) {
      setToDateDraft("");
      return;
    }
    const exclusiveTo = Date.parse(filters.createdTo);
    setToDateDraft(
      Number.isFinite(exclusiveTo) ? new Date(exclusiveTo - 1).toISOString().slice(0, 10) : "",
    );
  }, [filters.createdFrom, filters.createdTo]);

  const pageOptions = new Map<string, string>();
  controller.pages.forEach((page) => pageOptions.set(page.pageId, page.pageName));
  items.forEach((item) => pageOptions.set(item.pageId, item.pageName));
  if (filters.pageId && !pageOptions.has(filters.pageId))
    pageOptions.set(filters.pageId, `${t("facebookHistoryPage")} ${filters.pageId}`);
  const historyGroups = [
    ...items
      .reduce(
        (groups, item) => {
          const key = `${item.pageId}:${item.revisionId}`;
          const group = groups.get(key) ?? {
            pageId: item.pageId,
            pageName: item.pageName,
            productName: item.productName,
            revisionId: item.revisionId,
            revisionVersion: item.revisionVersion,
            attempts: [] as FacebookPublicationHistoryItem[],
          };
          group.attempts.push(item);
          groups.set(key, group);
          return groups;
        },
        new Map<
          string,
          {
            pageId: string;
            pageName: string;
            productName: string;
            revisionId: string;
            revisionVersion: number;
            attempts: FacebookPublicationHistoryItem[];
          }
        >(),
      )
      .values(),
  ];

  function applyDateFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const from = fromDateDraft ? new Date(`${fromDateDraft}T00:00:00.000Z`) : null;
    const inclusiveTo = toDateDraft ? new Date(`${toDateDraft}T00:00:00.000Z`) : null;
    const exclusiveTo = inclusiveTo ? new Date(inclusiveTo.getTime() + 86_400_000) : null;
    if (from && exclusiveTo && from >= exclusiveTo) {
      setError(t("facebookHistoryInvalidDateRange"));
      return;
    }
    setError("");
    updateHistoryFilters({
      marketingHistoryFrom: from?.toISOString(),
      marketingHistoryTo: exclusiveTo?.toISOString(),
    });
  }

  function clearFilters() {
    setError("");
    setSearchDraft("");
    setFromDateDraft("");
    setToDateDraft("");
    updateHistoryFilters({
      marketingHistoryStatus: undefined,
      marketingHistoryPageId: undefined,
      marketingHistoryProductId: undefined,
      marketingHistoryRevisionId: undefined,
      marketingHistoryLanguage: undefined,
      marketingHistoryFrom: undefined,
      marketingHistoryTo: undefined,
      marketingHistorySearch: undefined,
    });
  }

  useEffect(() => {
    const hasRetryWait = items.some(
      (item) => item.retryAvailability === "wait" && Boolean(item.retryAvailableAt),
    );
    if (!hasRetryWait) return;
    const timer = window.setInterval(() => setClockNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [items]);

  useEffect(() => {
    const readyToRefresh = items.filter(
      (item) =>
        item.retryAvailability === "wait" &&
        item.retryAvailableAt &&
        Date.parse(item.retryAvailableAt) <= clockNow &&
        !refreshedRetryWaits.current.has(item.operationId),
    );
    if (readyToRefresh.length === 0) return;
    readyToRefresh.forEach((item) => refreshedRetryWaits.current.add(item.operationId));
    void refresh();
  }, [clockNow, items, refresh]);

  function errorMessage(cause: unknown) {
    if (!(cause instanceof RequestError)) return t("quickHistoryPreviewFailed");
    switch (cause.code) {
      case "FACEBOOK_PREVIEW_STALE":
        return t("facebookPreviewStale");
      case "FACEBOOK_PAGE_RECONNECT_REQUIRED":
        return t("facebookReconnectBeforeRetry");
      case "FACEBOOK_RETRY_WAIT":
        return t("facebookRetryWait");
      case "FACEBOOK_RETRY_NOT_AVAILABLE":
      case "FACEBOOK_PUBLICATION_ALREADY_ATTEMPTED":
        return t("facebookRetryNoLongerAvailable");
      case "FACEBOOK_PAGE_TOKEN_UNAVAILABLE":
        return t("facebookHealthReconnectRequired");
      default:
        return cause.status >= 500 || cause.status === 408 || cause.status === 429
          ? t("quickHistoryPreviewFailed")
          : t(facebookPreviewErrorMessage(cause));
    }
  }

  async function prepareRetry(item: FacebookPublicationHistoryItem) {
    const page = controller.pages.find((row) => row.pageId === item.pageId);
    if (
      !page ||
      page.hasStoredAuthorization === false ||
      !retryAllowed(item) ||
      saving ||
      preparingRetry.current ||
      checkingRetry ||
      retryReadFailed ||
      controller.hasPendingOperation(item.pageId, item.revisionId)
    )
      return;
    const requestContext = controller.context;
    const input: FacebookPreviewInput = {
      operationId: crypto.randomUUID(),
      pageId: item.pageId,
      revisionId: item.revisionId,
      language: item.language,
      retryOfOperationId: item.operationId,
    };
    const expiresAt = facebookPreviewExpiresAt();
    preparingRetry.current = true;
    setSaving(true);
    setError("");
    try {
      const details = await previewFacebookDraft(input);
      if (!mounted.current || contextRef.current !== requestContext) return;
      if (
        details.pageId !== input.pageId ||
        details.language !== input.language ||
        !details.previewToken ||
        !details.imageUrl ||
        !details.caption ||
        !details.link ||
        Date.now() >= expiresAt
      ) {
        setError(t("facebookPreviewStale"));
        return;
      }
      setRetryImage("loading");
      setRetryPreview({
        input,
        details,
        context: requestContext,
        connectionUpdatedAt: page.connectionUpdatedAt,
        expiresAt,
      });
    } catch (cause) {
      if (mounted.current && contextRef.current === requestContext) setError(errorMessage(cause));
    } finally {
      preparingRetry.current = false;
      if (mounted.current && contextRef.current === requestContext) setSaving(false);
    }
  }

  async function confirmRetry() {
    if (!retryPreview || !canConfirmRetry || controller.isPublishInFlight()) return;
    if (Date.now() >= retryPreview.expiresAt) {
      setRetryPreview(null);
      setError(t("facebookPreviewStale"));
      return;
    }
    if (controller.hasPendingOperation(retryPreview.input.pageId, retryPreview.input.revisionId)) {
      setRetryPreview(null);
      setError(t("facebookPublishUncertain"));
      return;
    }
    const requestContext = controller.context;
    setSaving(true);
    setError("");
    try {
      // The shared publisher updates the exact receipt and refreshes active history once.
      const publication = await controller.publish({
        ...retryPreview.input,
        previewToken: retryPreview.details.previewToken,
      });
      if (!publication || !mounted.current || contextRef.current !== requestContext) return;
      setRetryPreview(null);
    } catch (cause) {
      if (!mounted.current || contextRef.current !== requestContext) return;
      setRetryPreview(null);
      const message = isFacebookPreflightRejection(cause)
        ? errorMessage(cause)
        : t("facebookPublishUncertain");
      // A failed response can follow an accepted provider request. Read the receipt only;
      // never replay the publish command from this recovery path.
      await controller.invalidateAfterChange();
      if (mounted.current && contextRef.current === requestContext) setError(message);
    } finally {
      if (mounted.current && contextRef.current === requestContext) setSaving(false);
    }
  }

  function statusLabel(status: FacebookPublicationHistoryItem["status"]) {
    switch (status) {
      case "publishing":
        return t("facebookHistoryPublishing");
      case "published":
        return t("facebookHistoryPublished");
      case "failed":
        return t("facebookHistoryNotPublished");
      case "unknown":
        return t("facebookHistoryUnconfirmed");
    }
  }

  function failureReason(item: FacebookPublicationHistoryItem) {
    // A later reconnect or elapsed rate limit can change what is safe now.
    // Keep the original reason separate from the server's current next step.
    switch (item.errorCode) {
      case "session_expired":
        return t(item.retryAvailability ? "quickHistoryExpired" : "facebookErrorSessionExpired");
      case "permission_missing":
        return t(item.retryAvailability ? "quickHistoryDenied" : "facebookErrorPermissionMissing");
      case "media_rejected":
        return t("facebookErrorMediaRejected");
      case "rate_limited":
        return t(item.retryAvailability ? "quickHistoryRateLimit" : "facebookErrorRateLimited");
      case "provider_response_invalid":
        return t("facebookErrorResponseInvalid");
      case "provider_unavailable":
        return t("facebookErrorProviderUnavailable");
      case "publication_unconfirmed":
        return t("facebookErrorPublicationUnconfirmed");
      default:
        return t("facebookErrorProviderRejected");
    }
  }

  function languageLabel(value: FacebookPublicationHistoryItem["language"]) {
    return t(value === "en" ? "english" : value === "ta" ? "tamil" : "sinhala");
  }

  function createdAt(value: string | null) {
    if (!value) return t("unknown");
    const date = new Date(value);
    return Number.isNaN(date.getTime())
      ? t("unknown")
      : new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" }).format(date);
  }

  function retryAvailabilityMessage(item: FacebookPublicationHistoryItem): string | null {
    switch (item.retryAvailability) {
      case "reconnect_required":
        return t("facebookRetryNeedsReconnect");
      case "wait": {
        const retryAt = item.retryAvailableAt ? Date.parse(item.retryAvailableAt) : Number.NaN;
        if (!Number.isFinite(retryAt)) return t("facebookRetryWaitRefreshStatus");
        const secondsRemaining = Math.max(0, Math.ceil((retryAt - clockNow) / 1000));
        return secondsRemaining > 0
          ? t("facebookRetryCountdown", { seconds: secondsRemaining })
          : t("facebookRetryWaitRefreshStatus");
      }
      case "not_current":
        return t("quickHistoryNewerAttempt");
      case "not_authorized":
        return t("facebookRetryNotAuthorized");
      case "not_retryable":
        return t("facebookRetryNoLongerAvailable");
      case "eligible":
        return null;
      case "unknown_outcome":
        return t("facebookHistoryUnknownNextStep");
      case "publishing":
        return t("facebookHistoryPublishing");
      case "published":
        return t("facebookHistoryPublished");
      default:
        return item.retryable ? null : t("facebookRetryNoLongerAvailable");
    }
  }

  if (summaryOnly) {
    return (
      <section className="space-y-2" aria-label={t("facebookHistoryTitle")}>
        <p role="status">
          {t(
            readError
              ? "facebookHistoryRefreshFailed"
              : loading
                ? "loading"
                : "facebookHistoryTitle",
          )}
        </p>
        {!readError && statusCounts && (
          <ul className="flex flex-wrap gap-3">
            {(["published", "failed", "publishing", "unknown"] as const).map((status) => (
              <li key={status}>
                <Link
                  className="inline-flex min-h-11 items-center underline"
                  to={{
                    pathname: location.pathname,
                    search: updateAdminQuery(location.search, {
                      marketingTab: "history",
                      marketingRevisionId: undefined,
                      marketingHistoryStatus: status,
                    }),
                  }}
                >
                  {statusLabel(status)} · {statusCounts[status]}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  }

  return (
    <section
      className="space-y-3 border-t border-slate-200 pt-4"
      aria-labelledby="facebook-publishing-history"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 id="facebook-publishing-history" className="font-bold text-ink">
            {t("facebookHistoryTitle")}
          </h4>
          <p className="text-sm text-slate-700">{t("facebookHistoryDescription")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(hasFilters || searchDraft || fromDateDraft || toDateDraft) && (
            <button
              type="button"
              className="min-h-11 px-3 text-sm font-semibold text-brand underline"
              onClick={clearFilters}
            >
              {t("facebookHistoryClearFilters")}
            </button>
          )}
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void refresh()}
            className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 disabled:opacity-50"
          >
            {refreshing ? t("loading") : t("refresh")}
          </button>
        </div>
      </div>

      {controller.pendingStorageUnavailable && (
        <p role="status" className="text-sm font-semibold text-amber-900">
          {t("facebookPendingStorageUnavailable")}
        </p>
      )}

      {statusCounts && !readError && (
        <div role="group" aria-label={t("facebookHistoryAttemptCounts")} className="space-y-2">
          <p className="text-sm font-semibold text-slate-700">
            {t("facebookHistoryAttemptCounts")}
          </p>
          <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {(["published", "failed", "publishing", "unknown"] as const).map((status) => {
              const selected = status === filters.status;
              return (
                <button
                  type="button"
                  key={status}
                  aria-pressed={selected}
                  className="min-h-11 min-w-0 rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm font-semibold text-slate-700 [overflow-wrap:anywhere] aria-pressed:border-brand aria-pressed:bg-brand-btn aria-pressed:text-white aria-pressed:underline"
                  onClick={() =>
                    updateHistoryFilters({ marketingHistoryStatus: selected ? undefined : status })
                  }
                >
                  {`${statusLabel(status)}: ${statusCounts[status]}`}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <details className="rounded-xl border border-slate-200 bg-slate-50 px-3">
        <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-slate-700">
          {hasFilters ? t("activeFiltersLabel") : t("filters")}
        </summary>
        <div className="grid gap-3 pb-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1 text-sm font-semibold text-slate-700">
            <span>{t("facebookHistoryFilterPage")}</span>
            <select
              value={filters.pageId ?? ""}
              onChange={(event) =>
                updateHistoryFilters({ marketingHistoryPageId: event.target.value || undefined })
              }
              className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3"
            >
              <option value="">{t("facebookHistoryAllPages")}</option>
              {[...pageOptions].map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm font-semibold text-slate-700">
            <span>{t("facebookHistoryFilterStatus")}</span>
            <select
              value={filters.status ?? ""}
              onChange={(event) =>
                updateHistoryFilters({ marketingHistoryStatus: event.target.value || undefined })
              }
              className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3"
            >
              <option value="">{t("allStatuses")}</option>
              {(["publishing", "published", "failed", "unknown"] as const).map((status) => (
                <option key={status} value={status}>
                  {statusLabel(status)}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm font-semibold text-slate-700">
            <span>{t("facebookHistoryFilterLanguage")}</span>
            <select
              value={filters.language ?? ""}
              onChange={(event) =>
                updateHistoryFilters({ marketingHistoryLanguage: event.target.value || undefined })
              }
              className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3"
            >
              <option value="">{t("facebookHistoryAllLanguages")}</option>
              {(["en", "ta", "si"] as const).map((language) => (
                <option key={language} value={language}>
                  {languageLabel(language)}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm font-semibold text-slate-700">
            <span>{t("facebookHistoryFilterProduct")}</span>
            <input
              type="search"
              maxLength={80}
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value.slice(0, 80))}
              className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3"
            />
          </label>
          <form
            onSubmit={applyDateFilters}
            className="grid gap-3 sm:col-span-2 lg:col-span-4 lg:grid-cols-[1fr_1fr_auto] lg:items-end"
          >
            <label className="space-y-1 text-sm font-semibold text-slate-700">
              <span>{t("facebookHistoryFilterFrom")}</span>
              <input
                type="date"
                value={fromDateDraft}
                onChange={(event) => setFromDateDraft(event.target.value)}
                className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3"
              />
            </label>
            <label className="space-y-1 text-sm font-semibold text-slate-700">
              <span>{t("facebookHistoryFilterTo")}</span>
              <input
                type="date"
                value={toDateDraft}
                onChange={(event) => setToDateDraft(event.target.value)}
                className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3"
              />
            </label>
            <button
              type="submit"
              className="min-h-11 rounded-lg bg-brand-btn px-3 text-sm font-bold text-white"
            >
              {t("applyFilters")}
            </button>
          </form>
        </div>
      </details>

      {filters.productId || filters.revisionId ? (
        <p className="break-all text-sm text-slate-700">
          {filters.productId && `${t("facebookHistoryProductId")}: ${filters.productId}`}
          {filters.productId && filters.revisionId ? " · " : null}
          {filters.revisionId && `${t("facebookHistoryRevisionId")}: ${filters.revisionId}`}
        </p>
      ) : null}

      {items.length < total && !readError ? (
        <p className="text-xs text-slate-600">{t("facebookHistoryLoadedGroupsPartial")}</p>
      ) : null}

      {(error || readError) && !retryPreview && (
        <p role="alert" className="text-sm font-semibold text-red-700">
          {error || t("facebookHistoryRefreshFailed")}
        </p>
      )}
      {loading ? (
        <p role="status" className="text-sm text-slate-600">
          {t("loading")}
        </p>
      ) : readError && items.length === 0 ? null : items.length === 0 ? (
        <p
          role="status"
          className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700"
        >
          {t(hasFilters ? "quickHistoryNoMatch" : "facebookHistoryEmpty")}
        </p>
      ) : (
        <ol className="space-y-3" aria-label={t("facebookHistoryTitle")}>
          {historyGroups.map((group) => {
            const groupLabel = `${group.productName} · ${t("facebookHistoryRevision", { version: group.revisionVersion })} · ${group.pageName}`;
            return (
              <li key={`${group.pageId}:${group.revisionId}`}>
                <section
                  className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3"
                  aria-label={groupLabel}
                >
                  <h5 className="break-words font-semibold text-ink">{groupLabel}</h5>
                  <ol className="space-y-3" aria-label={t("facebookHistoryAttemptsForRevision")}>
                    {group.attempts.map((item) => {
                      const pageIsConnected = controller.pages.some(
                        (page) =>
                          page.pageId === item.pageId && page.hasStoredAuthorization !== false,
                      );
                      // A stale failed row can outlive a retry whose receipt was lost.
                      const pendingRetry =
                        retryAllowed(item) &&
                        controller.hasPendingOperation(item.pageId, item.revisionId);
                      const needsReconnect =
                        item.status === "failed" &&
                        !pendingRetry &&
                        (item.retryAvailability === "reconnect_required" ||
                          (retryAllowed(item) && !pageIsConnected) ||
                          (item.retryAvailability === undefined &&
                            (item.errorCode === "session_expired" ||
                              item.errorCode === "permission_missing" ||
                              !pageIsConnected)));
                      const retryMessage =
                        item.status === "failed" ? retryAvailabilityMessage(item) : null;
                      return (
                        <li key={item.operationId}>
                          <article className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <h6 className="break-words font-semibold text-ink">
                                {t("facebookHistoryAttemptNumber", { number: item.attemptNumber })}
                              </h6>
                              <span
                                className="inline-flex min-h-8 items-center rounded-full bg-slate-100 px-3 text-xs font-bold text-slate-800"
                                aria-label={statusLabel(item.status)}
                              >
                                {statusLabel(item.status)}
                              </span>
                            </div>
                            <dl className="grid min-w-0 grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                              <div className="min-w-0">
                                <dt className="font-semibold text-slate-600">
                                  {t("facebookHistoryPage")}
                                </dt>
                                <dd className="break-words text-ink">{item.pageName}</dd>
                              </div>
                              <div>
                                <dt className="font-semibold text-slate-600">
                                  {t("facebookHistoryLanguage")}
                                </dt>
                                <dd className="text-ink">{languageLabel(item.language)}</dd>
                              </div>
                              <div className="min-w-0">
                                <dt className="font-semibold text-slate-600">
                                  {t("facebookHistorySubmittedBy")}
                                </dt>
                                <dd className="break-words text-ink">
                                  {item.submittedBy || t("facebookUnknownSubmitter")}
                                </dd>
                              </div>
                              <div>
                                <dt className="font-semibold text-slate-600">
                                  {t("facebookHistoryTime")}
                                </dt>
                                <dd className="text-ink">{createdAt(item.createdAt)}</dd>
                              </div>
                            </dl>
                            {item.status === "failed" && (
                              <p className="text-sm text-slate-700">{failureReason(item)}</p>
                            )}
                            {retryMessage && (
                              <p className="text-sm text-slate-700">{retryMessage}</p>
                            )}
                            {(item.status === "unknown" || pendingRetry) && (
                              <p className="text-sm text-amber-900">
                                {t("facebookHistoryUnknownNextStep")}
                              </p>
                            )}
                            {item.correlationId && (
                              <div className="space-y-1">
                                <p className="break-all text-xs text-slate-600">
                                  {t("facebookHistoryReference", { reference: item.correlationId })}
                                </p>
                                <button
                                  type="button"
                                  className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700"
                                  onClick={() => void copyReference(item.correlationId!)}
                                >
                                  {t("facebookHistoryCopyReference")}
                                </button>
                                {referenceCopyFeedback?.reference === item.correlationId &&
                                  (referenceCopyFeedback.copied ? (
                                    <p role="status" className="text-xs text-emerald-800">
                                      {t("facebookHistoryReferenceCopied")}
                                    </p>
                                  ) : (
                                    <label className="block space-y-1 text-xs text-slate-700">
                                      <span>{t("facebookHistoryCopyReferenceFallback")}</span>
                                      <input
                                        readOnly
                                        value={item.correlationId}
                                        onFocus={(event) => event.currentTarget.select()}
                                        className="min-h-11 w-full select-all rounded-lg border border-slate-300 bg-white px-3"
                                      />
                                    </label>
                                  ))}
                              </div>
                            )}
                            <div className="flex flex-wrap gap-2">
                              {item.retryAvailability === "not_current" &&
                                (narrowedAttempts ||
                                  filters.pageId !== item.pageId ||
                                  filters.revisionId !== item.revisionId) && (
                                  <Link
                                    to={{
                                      pathname: location.pathname,
                                      search: updateAdminQuery(location.search, {
                                        section: "business-content",
                                        marketingTab: "history",
                                        marketingHistoryPageId: item.pageId,
                                        marketingHistoryRevisionId: item.revisionId,
                                        marketingHistoryProductId: undefined,
                                        marketingHistoryStatus: undefined,
                                        marketingHistoryLanguage: undefined,
                                        marketingHistoryFrom: undefined,
                                        marketingHistoryTo: undefined,
                                        marketingHistorySearch: undefined,
                                      }),
                                    }}
                                    className="inline-flex min-h-11 items-center font-semibold text-brand underline"
                                  >
                                    {t("quickHistoryRelatedAttempts")}
                                  </Link>
                                )}
                              {item.status === "published" && item.postUrl ? (
                                <a
                                  href={item.postUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700"
                                >
                                  {t("facebookOpenPublishedPost")}
                                </a>
                              ) : null}
                              {item.status === "unknown" || pendingRetry ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={refreshing}
                                    onClick={() => void refresh()}
                                    className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 disabled:opacity-50"
                                  >
                                    {t("facebookHistoryCheckStatus")}
                                  </button>
                                  <a
                                    href={`https://www.facebook.com/${encodeURIComponent(item.pageId)}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700"
                                  >
                                    {t("facebookHistoryCheckPage")}
                                  </a>
                                </>
                              ) : null}
                              {item.status === "publishing" ? (
                                <button
                                  type="button"
                                  disabled={refreshing}
                                  onClick={() => void refresh()}
                                  className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 disabled:opacity-50"
                                >
                                  {t("facebookHistoryCheckStatus")}
                                </button>
                              ) : null}
                              {retryAllowed(item) && !pendingRetry && pageIsConnected ? (
                                <button
                                  type="button"
                                  disabled={saving || checkingRetry || retryReadFailed}
                                  onClick={() => void prepareRetry(item)}
                                  className="min-h-11 rounded-lg bg-brand-btn px-3 text-sm font-bold text-white disabled:opacity-50"
                                >
                                  {t("facebookHistoryPrepareRetry")}
                                </button>
                              ) : null}
                              <Link
                                to={{
                                  pathname: location.pathname,
                                  search: `?${updateAdminQuery(location.search, {
                                    section: "business-content",
                                    marketingTab: "history",
                                    marketingProductId: undefined,
                                    marketingLanguage: item.language,
                                    marketingRevisionId: item.revisionId,
                                  })}`,
                                }}
                                className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700"
                              >
                                {t("facebookHistoryReviewRevision")}
                              </Link>
                              {needsReconnect && onReconnect ? (
                                <button
                                  type="button"
                                  disabled={saving || checkingRetry || retryReadFailed}
                                  onClick={() => onReconnect(item.pageId)}
                                  className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 disabled:opacity-50"
                                >
                                  {t("facebookRefreshPageConnection")}
                                </button>
                              ) : null}
                            </div>
                          </article>
                        </li>
                      );
                    })}
                  </ol>
                </section>
              </li>
            );
          })}
        </ol>
      )}
      {items.length < total && (
        <button
          type="button"
          disabled={refreshing}
          onClick={() => void controller.loadOlderHistory()}
          className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 disabled:opacity-50"
        >
          {refreshing ? t("loading") : t("facebookHistoryLoadOlder")}
        </button>
      )}

      {retryPreview && previewCurrent && (
        <Dialog
          kicker={t("facebookHistoryTitle")}
          title={t("facebookHistoryRetryConfirmTitle")}
          closeLabel={t("close")}
          onClose={() => !saving && setRetryPreview(null)}
        >
          <div className="space-y-4">
            <p className="text-sm text-slate-700">{t("facebookHistoryRetryConfirmDescription")}</p>
            <p className="font-semibold text-ink">
              {retryPreview.details.pageName} ({retryPreview.details.pageId})
            </p>
            <img
              src={retryPreview.details.imageUrl}
              alt={t("facebookHistoryPreviewImageAlt")}
              className="max-h-48 rounded-lg object-contain"
              onLoad={() => setRetryImage("loaded")}
              onError={() => setRetryImage("failed")}
            />
            {retryImage === "loading" && <p role="status">{t("facebookImagePreviewLoading")}</p>}
            {retryImage === "failed" && (
              <p role="alert" className="text-sm font-semibold text-red-700">
                {t("facebookImagePreviewFailed")}
              </p>
            )}
            {retryReadFailed && (
              <div className="space-y-2">
                <p role="alert" className="text-sm font-semibold text-amber-900">
                  {t(readError ? "facebookHistoryRefreshFailed" : "facebookHealthReadFailed")}
                </p>
                <button
                  type="button"
                  disabled={saving || checkingRetry}
                  onClick={() => {
                    if (readError) void controller.historyQuery.refetch();
                    if (pageReadFailed) void refreshPages();
                  }}
                  className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold"
                >
                  {t("facebookHistoryCheckStatus")}
                </button>
              </div>
            )}
            <p className="text-sm font-semibold text-ink">
              {t("promotionHandoffLanguage")}: {languageLabel(retryPreview.details.language)}
            </p>
            <p className="whitespace-pre-wrap break-words text-sm text-slate-700">
              {retryPreview.details.caption}
            </p>
            <p className="break-all text-sm text-slate-600">{retryPreview.details.link}</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setRetryPreview(null)}
                className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 disabled:opacity-50"
              >
                {t("cancel")}
              </button>
              <button
                type="button"
                disabled={!canConfirmRetry}
                onClick={() => void confirmRetry()}
                className="min-h-11 rounded-lg bg-brand-btn px-4 text-sm font-bold text-white disabled:opacity-50"
              >
                {saving ? t("submitting") : t("facebookHistoryRetryConfirm")}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  );
}
