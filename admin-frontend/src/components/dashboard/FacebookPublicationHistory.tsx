import { useCallback, useEffect, useState } from "react";
import { Dialog, useLanguage } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import {
  listFacebookPublicationHistory,
  previewFacebookDraft,
  publishFacebookPage,
  type FacebookPage,
  type FacebookPublicationHistoryItem,
  type FacebookPreviewInput,
  type FacebookPublishPreview,
} from "@/api/facebookPublishing";

type Props = {
  pages: FacebookPage[];
  onReconnect?: () => void;
};

const PAGE_SIZE = 25;

export default function FacebookPublicationHistory({ pages, onReconnect }: Props) {
  const { t, language } = useLanguage();
  const [items, setItems] = useState<FacebookPublicationHistoryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [retryPreview, setRetryPreview] = useState<{
    input: FacebookPreviewInput;
    details: FacebookPublishPreview;
  } | null>(null);
  const [saving, setSaving] = useState(false);

  const refresh = useCallback(
    async (offset = 0, append = false) => {
      setRefreshing(true);
      setError("");
      try {
        const result = await listFacebookPublicationHistory({ limit: PAGE_SIZE, offset });
        setItems((current) => (append ? [...current, ...result.items] : result.items));
        setTotal(result.total);
      } catch {
        setError(t("facebookHistoryRefreshFailed"));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [t],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  function errorMessage(cause: unknown) {
    if (!(cause instanceof RequestError)) return t("facebookPublishUncertain");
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
      default:
        return cause.status >= 500 || cause.status === 408
          ? t("facebookPublishUncertain")
          : t("facebookActionFailed");
    }
  }

  async function prepareRetry(item: FacebookPublicationHistoryItem) {
    if (!item.retryable || saving) return;
    const input: FacebookPreviewInput = {
      operationId: crypto.randomUUID(),
      pageId: item.pageId,
      revisionId: item.revisionId,
      language: item.language,
      retryOfOperationId: item.operationId,
    };
    setSaving(true);
    setError("");
    try {
      setRetryPreview({ input, details: await previewFacebookDraft(input) });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  async function confirmRetry() {
    if (!retryPreview || saving) return;
    setSaving(true);
    setError("");
    try {
      await publishFacebookPage({
        ...retryPreview.input,
        previewToken: retryPreview.details.previewToken,
      });
      setRetryPreview(null);
      await refresh();
    } catch (cause) {
      setRetryPreview(null);
      const message = errorMessage(cause);
      // A failed response can follow an accepted provider request. Read the receipt only;
      // never replay the publish command from this recovery path.
      await refresh();
      setError(message);
    } finally {
      setSaving(false);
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

  function failureReason(errorCode: string | null) {
    switch (errorCode) {
      case "session_expired":
        return t("facebookErrorSessionExpired");
      case "permission_missing":
        return t("facebookErrorPermissionMissing");
      case "media_rejected":
        return t("facebookErrorMediaRejected");
      case "rate_limited":
        return t("facebookErrorRateLimited");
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
        <button
          type="button"
          disabled={refreshing}
          onClick={() => void refresh()}
          className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 disabled:opacity-50"
        >
          {refreshing ? t("loading") : t("refresh")}
        </button>
      </div>

      {error && (
        <p role="alert" className="text-sm font-semibold text-red-700">
          {error}
        </p>
      )}
      {loading ? (
        <p role="status" className="text-sm text-slate-600">
          {t("loading")}
        </p>
      ) : items.length === 0 ? (
        <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
          {t("facebookHistoryEmpty")}
        </p>
      ) : (
        <ol className="space-y-3" aria-label={t("facebookHistoryTitle")}>
          {items.map((item) => {
            const pageIsConnected = pages.some((page) => page.pageId === item.pageId);
            return (
              <li key={item.operationId}>
                <article className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h5 className="break-words font-semibold text-ink">{item.productName}</h5>
                      <p className="text-sm text-slate-700">
                        {t("facebookHistoryRevision", { version: item.revisionVersion })}
                      </p>
                    </div>
                    <span
                      className="inline-flex min-h-8 items-center rounded-full bg-slate-100 px-3 text-xs font-bold text-slate-800"
                      aria-label={statusLabel(item.status)}
                    >
                      {statusLabel(item.status)}
                    </span>
                  </div>
                  <dl className="grid min-w-0 grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                    <div className="min-w-0">
                      <dt className="font-semibold text-slate-600">{t("facebookHistoryPage")}</dt>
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
                      <dt className="font-semibold text-slate-600">{t("facebookHistoryTime")}</dt>
                      <dd className="text-ink">{createdAt(item.createdAt)}</dd>
                    </div>
                  </dl>
                  {item.status === "failed" && (
                    <p className="text-sm text-slate-700">{failureReason(item.errorCode)}</p>
                  )}
                  {item.status === "unknown" && (
                    <p className="text-sm text-amber-900">{t("facebookHistoryUnknownNextStep")}</p>
                  )}
                  {item.correlationId && (
                    <p className="break-all text-xs text-slate-600">
                      {t("facebookHistoryReference", { reference: item.correlationId })}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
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
                    {item.status === "unknown" ? (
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
                    {item.status === "failed" && item.retryable && pageIsConnected ? (
                      <button
                        type="button"
                        disabled={saving || refreshing}
                        onClick={() => void prepareRetry(item)}
                        className="min-h-11 rounded-lg bg-brand-btn px-3 text-sm font-bold text-white disabled:opacity-50"
                      >
                        {t("facebookHistoryPrepareRetry")}
                      </button>
                    ) : null}
                    {item.status === "failed" && !item.retryable ? (
                      <a
                        href="#promotion-revisions"
                        className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700"
                      >
                        {t("facebookHistoryReviewRevision")}
                      </a>
                    ) : null}
                    {item.status === "failed" &&
                    (item.errorCode === "session_expired" ||
                      item.errorCode === "permission_missing" ||
                      !pageIsConnected) &&
                    onReconnect ? (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={onReconnect}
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
      )}
      {items.length < total && (
        <button
          type="button"
          disabled={refreshing}
          onClick={() => void refresh(items.length, true)}
          className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 disabled:opacity-50"
        >
          {refreshing ? t("loading") : t("facebookHistoryLoadOlder")}
        </button>
      )}

      {retryPreview && (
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
            />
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
                disabled={saving}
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
