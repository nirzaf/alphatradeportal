import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Dialog, useLanguage } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import {
  completeFacebookOAuth,
  disconnectFacebookPage,
  getFacebookPublication,
  listFacebookOAuthCandidates,
  listFacebookPages,
  previewFacebookDraft,
  publishFacebookPage,
  startFacebookOAuth,
  type FacebookPage,
  type FacebookPageChoice,
  type FacebookPublication,
  type FacebookPublishPreview,
} from "@/api/facebookPublishing";
import type { PromotionRevision } from "@/api/promotions";
import FacebookPublicationHistory from "./FacebookPublicationHistory";

type Props = {
  revision?: PromotionRevision;
  language: "en" | "ta" | "si";
  onLanguageChange?: (language: "en" | "ta" | "si") => void;
};

export default function FacebookPagePublishing({ revision, language, onLanguageChange }: Props) {
  const { t } = useLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const caption = revision
    ? { en: revision.captionEn, ta: revision.captionTa, si: revision.captionSi }[language]
    : "";
  const revisionId = revision?.revisionId;
  const direct = revision?.status === "draft";
  const [pages, setPages] = useState<FacebookPage[]>([]);
  const [canConnect, setCanConnect] = useState(false);
  const [pageId, setPageId] = useState("");
  const [handoffCode, setHandoffCode] = useState("");
  const [candidates, setCandidates] = useState<FacebookPageChoice[]>([]);
  const [candidateId, setCandidateId] = useState("");
  const [publication, setPublication] = useState<FacebookPublication | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [showPublishConfirm, setShowPublishConfirm] = useState(false);
  const [draftPreview, setDraftPreview] = useState<{
    input: Parameters<typeof previewFacebookDraft>[0];
    details: FacebookPublishPreview;
  } | null>(null);
  const confirmedDraft =
    direct &&
    draftPreview?.input.revisionId === revisionId &&
    draftPreview?.input.pageId === pageId &&
    draftPreview?.input.language === language
      ? draftPreview
      : null;
  const [showDisconnectConfirm, setShowDisconnectConfirm] = useState(false);
  const handledOAuthCallback = useRef(false);

  const refreshPages = useCallback(async (signal?: AbortSignal) => {
    const result = await listFacebookPages(signal);
    if (!signal?.aborted) {
      setPages(result.pages);
      setCanConnect(result.canConnect);
      setPageId((current) =>
        result.pages.some((page) => page.pageId === current)
          ? current
          : (result.pages[0]?.pageId ?? ""),
      );
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void refreshPages(controller.signal)
      .catch(() => !controller.signal.aborted && setError(t("facebookActionFailed")))
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [refreshPages, t]);

  useEffect(() => {
    const params = new URLSearchParams(location.hash.slice(1));
    const handoff = params.get("facebook_handoff");
    const callbackError = params.get("facebook_error");
    if ((!handoff && !callbackError) || handledOAuthCallback.current) return;

    handledOAuthCallback.current = true;
    navigate(`${location.pathname}${location.search}`, { replace: true });
    if (callbackError) {
      setError(
        callbackError === "not_configured" ? t("facebookNotConfigured") : t("facebookActionFailed"),
      );
      return;
    }
    if (!handoff) return;
    setHandoffCode(handoff);
    setSaving(true);
    void listFacebookOAuthCandidates(handoff)
      .then((result) => {
        setCandidates(result.pages);
        setCandidateId(result.pages[0]?.pageId ?? "");
      })
      .catch(() => setError(t("facebookActionFailed")))
      .finally(() => setSaving(false));
  }, [location.hash, location.pathname, location.search, navigate, t]);

  useEffect(() => {
    if (!pageId || !revisionId) {
      setPublication(null);
      return;
    }
    const controller = new AbortController();
    setPublication(null);
    void getFacebookPublication(pageId, revisionId, controller.signal)
      .then((result) => !controller.signal.aborted && setPublication(result.publication))
      .catch(() => !controller.signal.aborted && setPublication(null));
    return () => controller.abort();
  }, [pageId, revisionId]);

  useEffect(() => {
    setShowPublishConfirm(false);
    setDraftPreview(null);
  }, [revisionId, pageId, language, direct]);

  async function connect() {
    setError("");
    setSaving(true);
    try {
      const result = await startFacebookOAuth();
      window.location.assign(result.authorizeUrl);
    } catch {
      setError(t("facebookActionFailed"));
      setSaving(false);
    }
  }

  async function finishConnect() {
    if (!handoffCode || !candidateId) return;
    setError("");
    setSaving(true);
    try {
      await completeFacebookOAuth(handoffCode, candidateId);
      setHandoffCode("");
      setCandidates([]);
      await refreshPages();
    } catch {
      setError(t("facebookActionFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function disconnect() {
    if (!pageId) return;
    setError("");
    setSaving(true);
    try {
      await disconnectFacebookPage(pageId);
      setShowDisconnectConfirm(false);
      setPublication(null);
      await refreshPages();
    } catch {
      setError(t("facebookActionFailed"));
    } finally {
      setSaving(false);
    }
  }

  function closePublishPreview() {
    setShowPublishConfirm(false);
    setDraftPreview(null);
  }

  async function openPublishPreview() {
    if (!direct) {
      setShowPublishConfirm(true);
      return;
    }
    if (!pageId || !revisionId || saving) return;
    setSaving(true);
    setError("");
    try {
      const input = { operationId: crypto.randomUUID(), pageId, revisionId, language };
      setDraftPreview({ input, details: await previewFacebookDraft(input) });
    } catch (cause) {
      setError(
        t(
          cause instanceof RequestError && cause.code === "FACEBOOK_PREVIEW_STALE"
            ? "facebookPreviewStale"
            : "facebookActionFailed",
        ),
      );
    } finally {
      setSaving(false);
    }
  }

  async function publish() {
    if (!pageId || !revisionId || saving || (direct && !confirmedDraft)) return;
    setError("");
    setSaving(true);
    try {
      const result = await publishFacebookPage(
        confirmedDraft
          ? {
              ...confirmedDraft.input,
              previewToken: confirmedDraft.details.previewToken,
            }
          : {
              operationId: crypto.randomUUID(),
              pageId,
              revisionId,
              language,
            },
      );
      setPublication(result);
      if (result.status === "failed") setError(t("facebookPublicationFailed"));
      else if (result.status === "unknown") setError(t("facebookPublishUncertain"));
    } catch (cause) {
      if (cause instanceof RequestError && cause.code === "FACEBOOK_PREVIEW_STALE") {
        setError(t("facebookPreviewStale"));
      } else if (cause instanceof RequestError && [401, 403, 404].includes(cause.status)) {
        setError(t("facebookActionFailed"));
      } else {
        try {
          const result = await getFacebookPublication(pageId, revisionId);
          setPublication(result.publication);
          setError(result.publication ? "" : t("facebookPublishUncertain"));
        } catch {
          setError(t("facebookPublishUncertain"));
        }
      }
    } finally {
      closePublishPreview();
      setSaving(false);
    }
  }

  return (
    <section
      className="space-y-3 border-t border-emerald-200 pt-3"
      aria-labelledby="facebook-page-publishing"
    >
      <h4 id="facebook-page-publishing" className="font-bold text-ink">
        {t("facebookPublishingTitle")}
      </h4>
      <p className="text-sm text-slate-700">{t("facebookPublishingDescription")}</p>
      {error && (
        <p role="alert" className="text-sm font-semibold text-red-700">
          {error}
        </p>
      )}
      {loading ? (
        <p role="status" className="text-sm text-slate-600">
          {t("loading")}
        </p>
      ) : (
        <>
          {pages.length > 0 && (
            <label className="block text-sm font-semibold text-ink">
              {t("facebookPageLabel")}
              <select
                value={pageId}
                disabled={saving}
                onChange={(event) => setPageId(event.target.value)}
                className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 bg-white px-3"
              >
                {pages.map((page) => (
                  <option key={page.pageId} value={page.pageId}>
                    {page.pageName}
                  </option>
                ))}
              </select>
            </label>
          )}
          {direct && pages.length > 0 && onLanguageChange && (
            <label className="block text-sm font-semibold text-ink">
              {t("promotionHandoffLanguage")}
              <select
                value={language}
                disabled={saving}
                onChange={(event) => onLanguageChange(event.target.value as Props["language"])}
                className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 bg-white px-3"
              >
                <option value="en">{t("english")}</option>
                <option value="ta">{t("tamil")}</option>
                <option value="si">{t("sinhala")}</option>
              </select>
            </label>
          )}
          {candidates.length > 0 ? (
            <div className="space-y-2">
              <label className="block text-sm font-semibold text-ink">
                {t("facebookChoosePage")}
                <select
                  value={candidateId}
                  onChange={(event) => setCandidateId(event.target.value)}
                  className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 bg-white px-3"
                >
                  {candidates.map((page) => (
                    <option key={page.pageId} value={page.pageId}>
                      {page.pageName}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                disabled={saving || !candidateId}
                onClick={() => void finishConnect()}
                className="min-h-11 rounded-lg bg-brand-btn px-4 text-sm font-bold text-white disabled:opacity-50"
              >
                {saving ? t("submitting") : t("facebookConnectPage")}
              </button>
            </div>
          ) : canConnect ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void connect()}
              className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 disabled:opacity-50"
            >
              {saving ? t("submitting") : t("facebookConnectPage")}
            </button>
          ) : pages.length === 0 ? (
            <p className="text-sm text-amber-800">{t("facebookNotConfigured")}</p>
          ) : null}
          {pages.length > 0 && pageId && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setShowDisconnectConfirm(true)}
                className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 disabled:opacity-50"
              >
                {t("facebookDisconnectPage")}
              </button>
              {canConnect && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void connect()}
                  className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 disabled:opacity-50"
                >
                  {t("facebookRefreshPageConnection")}
                </button>
              )}
              {revision && publication?.status === "published" && publication.postUrl ? (
                <a
                  href={publication.postUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700"
                >
                  {t("facebookOpenPublishedPost")}
                </a>
              ) : revision && publication ? (
                <span
                  role="status"
                  className="inline-flex min-h-11 items-center text-sm font-semibold text-slate-700"
                >
                  {publication.status === "publishing"
                    ? t("facebookPublicationPending")
                    : publication.status === "failed"
                      ? t("facebookPublicationFailed")
                      : t("facebookPublicationUncertain")}
                </span>
              ) : revision ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void openPublishPreview()}
                  className="min-h-11 rounded-lg bg-brand-btn px-4 text-sm font-bold text-white disabled:opacity-50"
                >
                  {t(direct ? "facebookPreviewPublish" : "facebookPublishPage")}
                </button>
              ) : null}
            </div>
          )}
        </>
      )}
      <FacebookPublicationHistory
        pages={pages}
        onReconnect={canConnect ? () => void connect() : undefined}
      />
      {(confirmedDraft || (!direct && showPublishConfirm)) && pageId && revision && (
        <Dialog
          kicker={t("facebookPublishingTitle")}
          title={t(direct ? "facebookConfirmDirectTitle" : "facebookConfirmPublishTitle")}
          closeLabel={t("close")}
          onClose={() => !saving && closePublishPreview()}
        >
          <div className="space-y-4">
            <p className="font-semibold text-ink">
              {confirmedDraft
                ? `${confirmedDraft.details.pageName} (${confirmedDraft.details.pageId})`
                : pages.find((page) => page.pageId === pageId)?.pageName}
            </p>
            <img
              src={confirmedDraft?.details.imageUrl ?? revision.assetUrl}
              alt={revision.productName}
              className="max-h-48 rounded-lg object-contain"
            />
            <p className="text-sm font-semibold text-ink">
              {t("promotionHandoffLanguage")}:{" "}
              {t(language === "en" ? "english" : language === "ta" ? "tamil" : "sinhala")}
            </p>
            <p className="whitespace-pre-wrap break-words text-sm text-slate-700">
              {confirmedDraft?.details.caption ?? caption}
            </p>
            <p className="break-all text-sm text-slate-600">
              {confirmedDraft?.details.link ?? revision.destinationUrl}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={closePublishPreview}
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
                {saving
                  ? t("submitting")
                  : t(direct ? "facebookPublishDirect" : "facebookPublishPage")}
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {showDisconnectConfirm && pageId && (
        <Dialog
          kicker={t("facebookPublishingTitle")}
          title={t("facebookConfirmDisconnectTitle")}
          closeLabel={t("close")}
          onClose={() => !saving && setShowDisconnectConfirm(false)}
        >
          <div className="space-y-4">
            <p className="text-sm text-slate-700">{t("facebookDisconnectDescription")}</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setShowDisconnectConfirm(false)}
                className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700"
              >
                {t("cancel")}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void disconnect()}
                className="min-h-11 rounded-lg bg-brand-btn px-4 text-sm font-bold text-white disabled:opacity-50"
              >
                {saving ? t("submitting") : t("facebookDisconnectPage")}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  );
}
