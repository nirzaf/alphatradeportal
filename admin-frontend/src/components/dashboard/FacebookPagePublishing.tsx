import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { AccessState, Dialog, useLanguage } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import {
  completeFacebookOAuth,
  disconnectFacebookPage,
  listFacebookOAuthCandidates,
  previewFacebookDraft,
  startFacebookOAuth,
  type FacebookPageChoice,
  type FacebookPublishPreview,
} from "@/api/facebookPublishing";
import type { PromotionRevision } from "@/api/promotions";
import useFacebookPublishing, {
  type FacebookHistoryFilterState,
} from "@/hooks/useFacebookPublishing";
import { readAdminQuery, updateAdminQuery, type MarketingTab } from "./adminDashboardQuery";
import {
  clearFacebookOAuthReturn,
  readFacebookOAuthReturn,
  saveFacebookOAuthReturn,
} from "./facebookOAuthReturn";
import FacebookPublicationHistory from "./FacebookPublicationHistory";
import FacebookConnectionCentre from "./FacebookConnectionCentre";
import {
  facebookOAuthCallbackMessage,
  facebookOAuthErrorMessage,
} from "./facebookRecoveryGuidance";
import {
  clearAllPendingFacebookOperations,
  clearPendingFacebookOperation,
  readPendingFacebookOperation,
  writePendingFacebookOperation,
  type PendingFacebookOperation,
} from "./facebookPendingOperation";

type Props = {
  revision?: PromotionRevision;
  tab?: MarketingTab;
  hasUnsavedWork?: boolean;
  language: "en" | "ta" | "si";
  onLanguageChange?: (language: "en" | "ta" | "si") => void;
};

function safeRequestErrorCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("code" in error)) return null;
  const value = error.code;
  return typeof value === "string" && value.length <= 100 ? value : null;
}

function safeRequestId(error: unknown): string | null {
  if (error instanceof RequestError) return error.requestId;
  if (typeof error !== "object" || error === null || !("requestId" in error)) return null;
  const value = error.requestId;
  return typeof value === "string" && value.length <= 128 ? value : null;
}

export default function FacebookPagePublishing({
  revision,
  language,
  onLanguageChange,
  tab,
  hasUnsavedWork,
}: Props) {
  const { t } = useLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const caption = revision
    ? { en: revision.captionEn, ta: revision.captionTa, si: revision.captionSi }[language]
    : "";
  const showComposer = !tab || tab === "quick-publish" || tab === "promotions";
  const showHistory = !tab || tab === "history";
  const showOverview = tab === "overview";
  const showConnection = !tab || tab === "connections";
  const revisionId = showComposer ? revision?.revisionId : undefined;
  const direct = revision?.status === "draft";
  const marketingQuery = useMemo(
    () => readAdminQuery(new URLSearchParams(location.search)),
    [location.search],
  );
  const historyFilters = useMemo<FacebookHistoryFilterState>(
    () => ({
      status: marketingQuery.marketingHistoryStatus,
      pageId: marketingQuery.marketingHistoryPageId,
      productId: marketingQuery.marketingHistoryProductId,
      revisionId: marketingQuery.marketingHistoryRevisionId,
      language: marketingQuery.marketingHistoryLanguage,
      createdFrom: marketingQuery.marketingHistoryFrom,
      createdTo: marketingQuery.marketingHistoryTo,
      productSearch: marketingQuery.marketingHistorySearch,
    }),
    [marketingQuery],
  );
  const updateHistoryFilters = useCallback(
    (updates: Record<string, string | number | boolean | undefined>, replace = false) => {
      const search = updateAdminQuery(location.search, updates);
      navigate({ pathname: location.pathname, search: search ? `?${search}` : "" }, { replace });
    },
    [location.pathname, location.search, navigate],
  );
  const publishing = useFacebookPublishing(revisionId, historyFilters, updateHistoryFilters, {
    history: showHistory || showOverview,
    health: showComposer || showConnection,
  });
  const publishingContext = publishing.context;
  const publishingAuthorized = publishing.authorized;
  const trackPendingOperation = publishing.trackPendingOperation;
  const publicationRecord = publishing.publicationQuery.data?.publication;
  const pageReadError = publishing.pagesQuery.error;
  const pageReadIsError = publishing.pagesQuery.isError;
  const pages = publishing.pages;
  const canConnect = publishing.canConnect;
  const pageId = publishing.pageId;
  const setPageId = publishing.setPageId;
  const loading = publishing.pagesQuery.isPending;
  const currentPublicationScope =
    pageId && revisionId ? JSON.stringify([publishing.context, pageId, revisionId]) : "";
  const [handoffCode, setHandoffCode] = useState("");
  const [candidates, setCandidates] = useState<FacebookPageChoice[]>([]);
  const [candidateId, setCandidateId] = useState("");
  const [candidateSearch, setCandidateSearch] = useState("");
  const [candidateLoadState, setCandidateLoadState] = useState<
    "idle" | "loading" | "loaded" | "error"
  >("idle");
  const [oauthOwnerSetupRequired, setOauthOwnerSetupRequired] = useState(false);
  const [unresolvedWrite, setUnresolvedWrite] = useState<{
    scope: string;
    requestId: string | null;
  } | null>(null);
  const [pendingOperation, setPendingOperation] = useState<PendingFacebookOperation | null>(null);
  const [pendingStorageUnavailable, setPendingStorageUnavailable] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [approvedOperation, setApprovedOperation] = useState<string | null>(null);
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
  const [healthAcknowledgement, setHealthAcknowledgement] = useState<{
    scope: string;
    acknowledged: boolean;
  } | null>(null);
  const [previewImageState, setPreviewImageState] = useState<"loading" | "loaded" | "failed">(
    "loading",
  );
  const handledOAuthCallback = useRef(false);
  const connectionInFlight = useRef(false);
  const [showOAuthLeaveWarning, setShowOAuthLeaveWarning] = useState(false);
  const sessionScope = useRef(publishing.context);
  const lastAuthorizedSessionContext = useRef<string | null>(
    publishing.authorized ? publishing.context : null,
  );
  const currentContext = useRef(publishing.context);
  currentContext.current = publishing.context;
  // Read the payload-free marker during render as well as in the effect below. A restored
  // uncertain operation must block the initial publish control on the very first frame;
  // waiting for the effect would briefly turn a successful `null` receipt into permission
  // to start a second provider operation after reload.
  const persistedPendingOperation = useMemo(
    () =>
      pageId && revisionId
        ? readPendingFacebookOperation(publishing.context, pageId, revisionId)
        : null,
    [pageId, publishing.context, revisionId],
  );
  const scopedPendingOperation =
    pendingOperation?.context === publishing.context &&
    pendingOperation.pageId === pageId &&
    pendingOperation.revisionId === revisionId
      ? pendingOperation
      : persistedPendingOperation;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const isCurrentContext = useCallback(
    (captured: string) => mounted.current && currentContext.current === captured,
    [],
  );
  const publication = publishing.publication;
  const health = publishing.healthQuery.data;
  const healthScope = JSON.stringify([
    publishing.context,
    pageId,
    publishing.selectedPage?.connectionUpdatedAt ?? "unverified-version",
  ]);
  const healthAcknowledged =
    healthAcknowledgement?.scope === healthScope && healthAcknowledgement.acknowledged;
  const acknowledgementRequired =
    health?.status === "unverified" || health?.status === "provider_unavailable";
  const healthAllowsPublish =
    !publishing.healthQuery.isError &&
    !publishing.healthQuery.isFetching &&
    !publishing.healthQuery.isStale &&
    (health?.status === "ready" || (acknowledgementRequired && healthAcknowledged));
  const selectedImageUrl = confirmedDraft?.details.imageUrl ?? revision?.assetUrl ?? "";
  const unresolvedCurrentWrite =
    unresolvedWrite?.scope === currentPublicationScope || Boolean(scopedPendingOperation);
  const publicationLookupError = publishing.publicationQuery.error;
  const publicationLookupRequestId =
    publicationLookupError instanceof RequestError ? publicationLookupError.requestId : null;
  const selectedContext = JSON.stringify([
    currentPublicationScope,
    language,
    revision?.contentHash,
    healthScope,
  ]);
  const latestSelection = useRef(selectedContext);
  latestSelection.current = selectedContext;
  const scopedPublicationLookup =
    !revisionId || !pageId
      ? { status: "idle" as const }
      : publishing.publicationQuery.isFetching || publishing.publicationQuery.isPending
        ? { status: "loading" as const }
        : publishing.publicationQuery.isError
          ? {
              status: "error" as const,
              kind: unresolvedCurrentWrite
                ? ("write_unconfirmed" as const)
                : ("read_failed" as const),
              requestId: unresolvedCurrentWrite
                ? (publicationLookupRequestId ?? unresolvedWrite?.requestId ?? null)
                : publicationLookupRequestId,
            }
          : publication
            ? { status: "present" as const }
            : publishing.publicationQuery.isSuccess && unresolvedCurrentWrite
              ? {
                  status: "error" as const,
                  kind: "write_unconfirmed" as const,
                  requestId: unresolvedWrite?.requestId ?? null,
                }
              : publishing.publicationQuery.isSuccess && publicationRecord === null
                ? { status: "absent" as const }
                : { status: "loading" as const };

  useEffect(() => {
    if (sessionScope.current === publishingContext) return;
    sessionScope.current = publishingContext;
    if (lastAuthorizedSessionContext.current !== null) {
      clearFacebookOAuthReturn();
      clearAllPendingFacebookOperations();
      lastAuthorizedSessionContext.current = null;
    }
    if (publishingAuthorized) lastAuthorizedSessionContext.current = publishingContext;
    setHandoffCode("");
    setCandidates([]);
    setCandidateId("");
    setCandidateSearch("");
    setCandidateLoadState("idle");
    setOauthOwnerSetupRequired(false);
    setUnresolvedWrite(null);
    setPendingOperation(null);
    setPendingStorageUnavailable(false);
    trackPendingOperation(null);
    setDraftPreview(null);
    setApprovedOperation(null);
    setShowDisconnectConfirm(false);
    setError("");
    setSaving(false);
  }, [publishingAuthorized, publishingContext, trackPendingOperation]);

  useEffect(() => {
    if (!pageId || !revisionId) {
      setPendingOperation(null);
      setUnresolvedWrite(null);
      trackPendingOperation(null);
      return;
    }
    const restored = readPendingFacebookOperation(publishingContext, pageId, revisionId);
    setPendingOperation(restored);
    trackPendingOperation(restored?.startedAt ?? null);
    setUnresolvedWrite(
      restored
        ? {
            scope: JSON.stringify([publishingContext, pageId, revisionId]),
            requestId: null,
          }
        : null,
    );
    setPendingStorageUnavailable(false);
  }, [pageId, publishingContext, revisionId, trackPendingOperation]);

  useEffect(() => {
    const receipt = publicationRecord;
    if (
      !receipt ||
      !scopedPendingOperation ||
      scopedPendingOperation.context !== publishingContext ||
      scopedPendingOperation.pageId !== pageId ||
      scopedPendingOperation.revisionId !== revisionId ||
      scopedPendingOperation.operationId !== receipt.operationId ||
      (receipt.status !== "published" && receipt.status !== "failed")
    ) {
      return;
    }
    clearPendingFacebookOperation(
      scopedPendingOperation.pageId,
      scopedPendingOperation.revisionId,
      scopedPendingOperation.operationId,
    );
    setPendingOperation(null);
    setUnresolvedWrite(null);
    setPendingStorageUnavailable(false);
    trackPendingOperation(null);
  }, [
    pageId,
    scopedPendingOperation,
    publishingContext,
    publicationRecord,
    trackPendingOperation,
    revisionId,
  ]);

  useEffect(() => {
    if (pageReadIsError) setError(t(facebookOAuthErrorMessage(pageReadError)));
  }, [pageReadError, pageReadIsError, t]);

  useEffect(() => {
    const params = new URLSearchParams(location.hash.slice(1));
    const handoff = params.get("facebook_handoff");
    const callbackError = params.get("facebook_error");
    if (!publishing.authorized || (!handoff && !callbackError) || handledOAuthCallback.current)
      return;

    handledOAuthCallback.current = true;
    const search = tab
      ? updateAdminQuery(location.search, { marketingTab: "connections" })
      : location.search;
    navigate({ pathname: location.pathname, search }, { replace: true });
    if (callbackError) {
      clearFacebookOAuthReturn();
      setOauthOwnerSetupRequired(callbackError === "not_configured");
      setError(t(facebookOAuthCallbackMessage(callbackError)));
      return;
    }
    if (!handoff) return;
    const callbackContext = publishing.context;
    setHandoffCode(handoff);
    setCandidateLoadState("loading");
    setSaving(true);
    void listFacebookOAuthCandidates(handoff)
      .then((result) => {
        if (!isCurrentContext(callbackContext)) return;
        setCandidates(result.pages);
        const saved = readFacebookOAuthReturn(callbackContext);
        setCandidateId(
          result.pages.some((candidate) => candidate.pageId === saved?.pageId)
            ? (saved?.pageId ?? "")
            : "",
        );
        setCandidateSearch("");
        setCandidateLoadState("loaded");
      })
      .catch((cause) => {
        if (isCurrentContext(callbackContext)) {
          setCandidateLoadState("error");
          setError(t(facebookOAuthErrorMessage(cause)));
        }
      })
      .finally(() => {
        if (isCurrentContext(callbackContext)) setSaving(false);
      });
  }, [
    isCurrentContext,
    location.hash,
    location.pathname,
    location.search,
    navigate,
    publishing.authorized,
    publishing.context,
    tab,
    t,
  ]);

  useEffect(() => {
    setApprovedOperation(null);
    setDraftPreview(null);
    setPreviewImageState("loading");
  }, [selectedContext, direct]);

  useEffect(() => {
    setHealthAcknowledgement(null);
  }, [healthScope]);

  async function connect() {
    if (connectionInFlight.current || !publishingAuthorized) return;
    if (hasUnsavedWork) {
      setShowOAuthLeaveWarning(true);
      return;
    }
    connectionInFlight.current = true;
    const requestContext = publishing.context;
    setError("");
    setSaving(true);
    try {
      const result = await startFacebookOAuth();
      if (!isCurrentContext(requestContext)) return;
      const authorizeUrl = new URL(result.authorizeUrl);
      if (
        authorizeUrl.protocol !== "https:" ||
        authorizeUrl.origin !== "https://www.facebook.com" ||
        authorizeUrl.username ||
        authorizeUrl.password ||
        !/^\/v\d+\.\d+\/dialog\/oauth$/.test(authorizeUrl.pathname)
      ) {
        throw new Error("Invalid authorization destination");
      }
      saveFacebookOAuthReturn({
        scope: requestContext,
        tab: tab ?? "connections",
        productId: marketingQuery.marketingProductId,
        revisionId: revisionId ?? marketingQuery.marketingRevisionId,
        pageId: pageId || null,
        language,
        flow: pageId ? "reconnect" : "connect",
      });
      window.location.assign(authorizeUrl.href);
    } catch (cause) {
      if (isCurrentContext(requestContext)) {
        setOauthOwnerSetupRequired(
          cause instanceof RequestError && cause.code === "FACEBOOK_NOT_CONFIGURED",
        );
        setError(t(facebookOAuthErrorMessage(cause)));
        setSaving(false);
      }
    } finally {
      connectionInFlight.current = false;
    }
  }

  async function finishConnect() {
    if (!handoffCode || !candidateId || connectionInFlight.current || !publishingAuthorized) return;
    connectionInFlight.current = true;
    const requestContext = publishing.context;
    const saved = readFacebookOAuthReturn(requestContext);
    setSaving(true);
    const before = await publishing.refreshPages();
    if (!isCurrentContext(requestContext)) {
      connectionInFlight.current = false;
      return;
    }
    const beforeVersion = before.isSuccess
      ? before.data?.pages.find((page) => page.pageId === candidateId)?.connectionUpdatedAt
      : undefined;
    setError("");
    try {
      let confirmed = false;
      try {
        const result = await completeFacebookOAuth(handoffCode, candidateId);
        confirmed = result.pageId === candidateId;
      } catch (cause) {
        if (!isCurrentContext(requestContext)) return;
        if (
          cause instanceof RequestError &&
          cause.status >= 400 &&
          cause.status < 500 &&
          ![408, 429].includes(cause.status)
        ) {
          setError(t(facebookOAuthErrorMessage(cause)));
          return;
        }
      }
      if (!isCurrentContext(requestContext)) return;
      const current = await publishing.refreshPages();
      if (!isCurrentContext(requestContext)) return;
      const page = current.isSuccess
        ? current.data?.pages.find((row) => row.pageId === candidateId)
        : undefined;
      if (
        !page ||
        (!confirmed &&
          (!before.isSuccess ||
            !page.connectionUpdatedAt ||
            page.connectionUpdatedAt === beforeVersion))
      ) {
        setError(t("marketingConnectUnconfirmed"));
        return;
      }
      publishing.setPageId(page.pageId);
      void publishing.refreshHistory();
      if (tab && saved && (saved.flow !== "reconnect" || saved.pageId === page.pageId)) {
        const search = updateAdminQuery(location.search, {
          marketingTab: saved.tab,
          marketingRevisionId: saved.revisionId ?? undefined,
          marketingProductId: saved.productId ?? undefined,
          marketingLanguage: saved.language,
        });
        navigate({ pathname: location.pathname, search }, { replace: true });
      }
    } finally {
      if (isCurrentContext(requestContext)) {
        clearFacebookOAuthReturn();
        setHandoffCode("");
        setCandidates([]);
        setCandidateId("");
        setCandidateLoadState("idle");
        setSaving(false);
      }
      connectionInFlight.current = false;
    }
  }

  async function disconnect() {
    if (!pageId) return;
    const requestContext = publishing.context;
    setError("");
    setSaving(true);
    try {
      await disconnectFacebookPage(pageId);
      if (!isCurrentContext(requestContext)) return;
      setShowDisconnectConfirm(false);
      setUnresolvedWrite(null);
      publishing.setPageId("");
      await publishing.invalidateAfterChange();
    } catch {
      if (isCurrentContext(requestContext)) setError(t("facebookActionFailed"));
    } finally {
      if (isCurrentContext(requestContext)) setSaving(false);
    }
  }

  function closePublishPreview() {
    setApprovedOperation(null);
    setDraftPreview(null);
  }

  async function checkPublicationStatus() {
    const requestContext = publishing.context;
    const result = await publishing.refreshPublication();
    if (!isCurrentContext(requestContext)) return;
    if (result.isError) return;
  }

  async function openPublishPreview() {
    if (!healthAllowsPublish || scopedPublicationLookup.status !== "absent" || saving) return;
    if (!direct) {
      setApprovedOperation(crypto.randomUUID());
      return;
    }
    if (!pageId || !revisionId || saving) return;
    const requestContext = publishing.context;
    setSaving(true);
    setError("");
    try {
      const input = { operationId: crypto.randomUUID(), pageId, revisionId, language };
      const details = await previewFacebookDraft(input);
      if (isCurrentContext(requestContext) && latestSelection.current === selectedContext) {
        setDraftPreview({ input, details });
        setPreviewImageState("loading");
      }
    } catch (cause) {
      if (isCurrentContext(requestContext))
        setError(
          t(
            cause instanceof RequestError && cause.code === "FACEBOOK_PREVIEW_STALE"
              ? "facebookPreviewStale"
              : "facebookActionFailed",
          ),
        );
    } finally {
      if (isCurrentContext(requestContext)) setSaving(false);
    }
  }

  async function publish() {
    if (
      !pageId ||
      !revisionId ||
      saving ||
      !healthAllowsPublish ||
      previewImageState !== "loaded" ||
      (direct ? !confirmedDraft : !approvedOperation) ||
      scopedPublicationLookup.status !== "absent"
    )
      return;
    if (publishing.isPublishInFlight()) return;
    const requestContext = publishing.context;
    setError("");
    setSaving(true);
    const input = confirmedDraft
      ? {
          ...confirmedDraft.input,
          previewToken: confirmedDraft.details.previewToken,
        }
      : {
          operationId: approvedOperation!,
          pageId,
          revisionId,
          language,
        };
    const pending: PendingFacebookOperation = {
      context: requestContext,
      pageId,
      revisionId,
      operationId: input.operationId,
      language,
      startedAt: Date.now(),
    };
    setPendingOperation(pending);
    publishing.trackPendingOperation(pending.startedAt);
    setUnresolvedWrite({ scope: currentPublicationScope, requestId: null });
    setPendingStorageUnavailable(!writePendingFacebookOperation(pending));
    let ownsPublish = false;
    try {
      const publishPromise = publishing.publish(input);
      ownsPublish = publishing.isPublishInFlight();
      const result = await publishPromise;
      if (!result || !isCurrentContext(requestContext)) return;
      if (result.status === "published" || result.status === "failed") {
        clearPendingFacebookOperation(pageId, revisionId, input.operationId);
        setPendingOperation(null);
        setPendingStorageUnavailable(false);
        setUnresolvedWrite(null);
        trackPendingOperation(null);
      } else if (result.status === "unknown") {
        setUnresolvedWrite({
          scope: currentPublicationScope,
          requestId: result.correlationId,
        });
      }
      setError("");
    } catch (cause) {
      if (!isCurrentContext(requestContext)) return;
      if (safeRequestErrorCode(cause) === "FACEBOOK_PREVIEW_STALE") {
        clearPendingFacebookOperation(pageId, revisionId, input.operationId);
        setPendingOperation(null);
        setPendingStorageUnavailable(false);
        setUnresolvedWrite(null);
        publishing.trackPendingOperation(null);
        setError(t("facebookPreviewStale"));
      } else {
        setError("");
        setUnresolvedWrite({
          scope: currentPublicationScope,
          requestId: safeRequestId(cause),
        });
        await publishing.refreshPublication();
        void publishing.invalidateAfterChange();
      }
    } finally {
      if (isCurrentContext(requestContext)) {
        if (ownsPublish) closePublishPreview();
        if (!publishing.isPublishInFlight()) setSaving(false);
      }
    }
  }

  if (!showComposer && !showConnection && !showHistory && !showOverview && !handoffCode)
    return null;
  if (!publishing.authorized) return <AccessState state={publishing.accessState} />;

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
        <div className="space-y-2" role="alert">
          <p className="text-sm font-semibold text-red-700">{error}</p>
          {oauthOwnerSetupRequired && (
            <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
              <a
                href="https://business.facebook.com/settings/"
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-11 inline-flex items-center font-semibold underline"
              >
                {t("facebookOpenBusinessSettings")}
              </a>
              <a
                href="https://developers.facebook.com/apps/"
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-11 inline-flex items-center font-semibold underline"
              >
                {t("facebookOpenDeveloperDashboard")}
              </a>
            </div>
          )}
        </div>
      )}
      {pendingStorageUnavailable && unresolvedCurrentWrite && (
        <p role="status" className="text-sm text-amber-900">
          {t("facebookPendingStorageUnavailable")}
        </p>
      )}
      {(showComposer || showConnection || Boolean(handoffCode)) &&
        (loading ? (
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
                  {!pageId && <option value="">{t("facebookChoosePagePrompt")}</option>}
                  {pages.map((page) => (
                    <option key={page.pageId} value={page.pageId}>
                      {page.pageName}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {pages.length > 0 && pageId && (
              <FacebookConnectionCentre
                controller={publishing}
                acknowledgementRequired={acknowledgementRequired}
                acknowledged={healthAcknowledged}
                onAcknowledgedChange={(acknowledged) =>
                  setHealthAcknowledgement({ scope: healthScope, acknowledged })
                }
              />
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
                <p className="text-sm text-slate-700">{t("facebookSelectPageBeforeConnect")}</p>
                <p className="text-sm text-slate-600">{t("facebookPageDiscoveryLimited")}</p>
                {candidates.length > 1 && (
                  <label className="block text-sm font-semibold text-ink">
                    {t("facebookSearchPages")}
                    <input
                      type="search"
                      value={candidateSearch}
                      onChange={(event) => {
                        const nextSearch = event.target.value;
                        setCandidateSearch(nextSearch);
                        const selected = candidates.find((page) => page.pageId === candidateId);
                        if (
                          selected &&
                          !`${selected.pageName} ${selected.pageId}`
                            .toLocaleLowerCase()
                            .includes(nextSearch.trim().toLocaleLowerCase())
                        ) {
                          setCandidateId("");
                        }
                      }}
                      className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 bg-white px-3"
                    />
                  </label>
                )}
                <label className="block text-sm font-semibold text-ink">
                  {t("facebookChoosePage")}
                  <select
                    value={candidateId}
                    onChange={(event) => setCandidateId(event.target.value)}
                    className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 bg-white px-3"
                  >
                    <option value="">{t("facebookChoosePagePrompt")}</option>
                    {candidates
                      .filter((page) =>
                        `${page.pageName} ${page.pageId}`
                          .toLocaleLowerCase()
                          .includes(candidateSearch.trim().toLocaleLowerCase()),
                      )
                      .map((page) => (
                        <option key={page.pageId} value={page.pageId}>
                          {page.pageName}
                        </option>
                      ))}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={saving}
                  className="min-h-11 px-3 underline"
                  onClick={() => {
                    clearFacebookOAuthReturn();
                    setHandoffCode("");
                    setCandidates([]);
                    setCandidateId("");
                  }}
                >
                  {t("cancel")}
                </button>
                <button
                  type="button"
                  disabled={saving || !candidateId}
                  onClick={() => void finishConnect()}
                  className="min-h-11 rounded-lg bg-brand-btn px-4 text-sm font-bold text-white disabled:opacity-50"
                >
                  {saving ? t("submitting") : t("facebookConnectPage")}
                </button>
              </div>
            ) : canConnect && !handoffCode ? (
              <button
                type="button"
                disabled={saving}
                onClick={() => void connect()}
                className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 disabled:opacity-50"
              >
                {saving ? t("submitting") : t("facebookConnectPage")}
              </button>
            ) : handoffCode && candidateLoadState === "loaded" ? (
              <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
                <p>{t("facebookNoEligiblePages")}</p>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    clearFacebookOAuthReturn();
                    setHandoffCode("");
                    setCandidates([]);
                    setError("");
                  }}
                  className="min-h-11 rounded-lg border border-amber-300 bg-white px-3 font-semibold"
                >
                  {t("facebookRestartConnection")}
                </button>
              </div>
            ) : handoffCode && candidateLoadState === "error" ? (
              <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
                <p>{t("facebookOAuthCandidatesUnavailable")}</p>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    clearFacebookOAuthReturn();
                    setHandoffCode("");
                    setCandidates([]);
                    setCandidateId("");
                    setCandidateLoadState("idle");
                  }}
                  className="min-h-11 rounded-lg border border-amber-300 bg-white px-3 font-semibold"
                >
                  {t("facebookRestartConnection")}
                </button>
              </div>
            ) : pages.length === 0 && publishing.pagesQuery.isError ? (
              <button
                type="button"
                disabled={saving || publishing.pagesQuery.isFetching}
                onClick={() => void publishing.refreshPages()}
                className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 disabled:opacity-50"
              >
                {t("retry")}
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
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      role="status"
                      className="inline-flex min-h-11 items-center text-sm font-semibold text-slate-700"
                    >
                      {publication.status === "publishing"
                        ? t("facebookPublicationPending")
                        : publication.status === "failed"
                          ? t("facebookPublicationFailed")
                          : publication.status === "published"
                            ? t("facebookHistoryPublished")
                            : t("facebookPublicationUncertain")}
                    </span>
                    {(publication.status === "publishing" || publication.status === "unknown") && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void checkPublicationStatus()}
                        className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 disabled:opacity-50"
                      >
                        {t("facebookHistoryCheckStatus")}
                      </button>
                    )}
                  </div>
                ) : revision && scopedPublicationLookup?.status === "error" ? (
                  <div className="flex min-w-0 flex-col gap-2">
                    <p role="alert" className="text-sm font-semibold text-amber-900">
                      {t(
                        scopedPublicationLookup.kind === "write_unconfirmed"
                          ? "facebookPublishUncertain"
                          : "facebookStatusCheckFailed",
                      )}
                    </p>
                    {scopedPublicationLookup.requestId && (
                      <p className="break-all text-xs text-slate-600">
                        {t("facebookHistoryReference", {
                          reference: scopedPublicationLookup.requestId,
                        })}
                      </p>
                    )}
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void checkPublicationStatus()}
                      className="min-h-11 w-fit rounded-lg border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 disabled:opacity-50"
                    >
                      {t("facebookHistoryCheckStatus")}
                    </button>
                  </div>
                ) : revision &&
                  (scopedPublicationLookup?.status === "loading" ||
                    scopedPublicationLookup?.status === "idle" ||
                    !scopedPublicationLookup) ? (
                  <span role="status" className="min-h-11 text-sm text-slate-600">
                    {t("facebookStatusChecking")}
                  </span>
                ) : revision && scopedPublicationLookup?.status === "absent" ? (
                  <button
                    type="button"
                    disabled={saving || !healthAllowsPublish}
                    onClick={() => void openPublishPreview()}
                    className="min-h-11 rounded-lg bg-brand-btn px-4 text-sm font-bold text-white disabled:opacity-50"
                  >
                    {t(direct ? "facebookPreviewPublish" : "facebookPublishPage")}
                  </button>
                ) : null}
              </div>
            )}
          </>
        ))}
      {(showHistory || showOverview) && (
        <FacebookPublicationHistory
          controller={publishing}
          summaryOnly={showOverview}
          onReconnect={canConnect ? () => void connect() : undefined}
        />
      )}
      {showOAuthLeaveWarning && (
        <Dialog
          title={t("unsavedBusinessContentChanges")}
          closeLabel={t("close")}
          onClose={() => setShowOAuthLeaveWarning(false)}
        >
          <p role="status" className="text-sm">
            {t("marketingOAuthSaveFirst")}
          </p>
          <button
            type="button"
            className="min-h-11 underline"
            onClick={() => setShowOAuthLeaveWarning(false)}
          >
            {t("cancel")}
          </button>
        </Dialog>
      )}
      {showComposer && (confirmedDraft || (!direct && approvedOperation)) && pageId && revision && (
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
              src={selectedImageUrl}
              alt={revision.productName}
              className="max-h-48 rounded-lg object-contain"
              onLoad={() => setPreviewImageState("loaded")}
              onError={() => setPreviewImageState("failed")}
            />
            {previewImageState === "loading" && (
              <p role="status" className="text-sm text-slate-600">
                {t("facebookImagePreviewLoading")}
              </p>
            )}
            {previewImageState === "failed" && (
              <p role="alert" className="text-sm font-semibold text-red-700">
                {t("facebookImagePreviewFailed")}
              </p>
            )}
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
                disabled={saving || !healthAllowsPublish || previewImageState !== "loaded"}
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
