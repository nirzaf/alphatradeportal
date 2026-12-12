import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { facebookPostLink } from "./facebookPostLink";
import { Link, useLocation, useNavigate } from "react-router-dom";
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
  facebookPreviewExpiresAt,
  facebookPreviewErrorMessage,
  isFacebookPreflightRejection,
} from "./facebookRecoveryGuidance";
import { clearAllPendingFacebookOperations } from "./facebookPendingOperation";

export type QuickReview = {
  revisionId: string;
  pageId: string;
  language: "en" | "ta" | "si";
  context: string;
  connectionUpdatedAt?: string | null;
};

type Props = {
  revision?: PromotionRevision;
  editingRevisionId?: string;
  quickEditor?: (target: Omit<QuickReview, "revisionId"> | null) => React.ReactNode;
  quickPreview?: (pageName?: string) => React.ReactNode;
  quickReview?: QuickReview;
  onQuickReviewConsumed?: () => void;
  tab?: MarketingTab;
  hasUnsavedWork?: boolean;
  language: "en" | "ta" | "si";
  onLanguageChange?: (language: "en" | "ta" | "si") => void;
};

function safeRequestId(error: unknown): string | null {
  if (error instanceof RequestError) return error.requestId;
  if (typeof error !== "object" || error === null || !("requestId" in error)) return null;
  const value = error.requestId;
  return typeof value === "string" && value.length <= 128 ? value : null;
}

export default function FacebookPagePublishing({
  revision,
  editingRevisionId,
  quickEditor,
  quickPreview,
  quickReview,
  onQuickReviewConsumed,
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
  const quick = tab === "quick-publish";
  const showComposer = !tab || quick;
  const showHistory = !tab || tab === "history";
  const showOverview = tab === "overview";
  const showConnection = !tab || tab === "connections";
  const revisionId = showComposer ? revision?.revisionId : undefined;
  // Keep checking the original receipt while the editor contains unsaved changes.
  // Only the saved, eligible revision prop may ever supply a publish input.
  const lookupRevisionId = revisionId ?? (quick ? editingRevisionId : undefined);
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
  const publishing = useFacebookPublishing(lookupRevisionId, historyFilters, updateHistoryFilters, {
    history: showHistory || showOverview,
    health: showComposer || showConnection,
  });
  const publishingContext = publishing.context;
  const publishingAuthorized = publishing.authorized;
  const publicationRecord = publishing.publicationQuery.data?.publication;
  const pageReadIsError = publishing.pagesQuery.isError;
  const pages = publishing.pages;
  const canConnect = publishing.canConnect;
  const pageId = publishing.pageId;
  const setPageId = publishing.setPageId;
  const loading = publishing.pagesQuery.isPending;
  const currentPublicationScope =
    pageId && lookupRevisionId
      ? JSON.stringify([publishing.context, pageId, lookupRevisionId])
      : "";
  const [handoffCode, setHandoffCode] = useState("");
  const [candidates, setCandidates] = useState<FacebookPageChoice[]>([]);
  const [candidateId, setCandidateId] = useState("");
  const [candidateSearch, setCandidateSearch] = useState("");
  const [candidateLoadState, setCandidateLoadState] = useState<
    "idle" | "loading" | "loaded" | "error"
  >("idle");
  const [oauthOwnerSetupRequired, setOauthOwnerSetupRequired] = useState(false);
  const [unresolvedWrite, setUnresolvedWrite] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [approvedOperation, setApprovedOperation] = useState<string | null>(null);
  const [draftPreview, setDraftPreview] = useState<{
    input: Parameters<typeof previewFacebookDraft>[0];
    details: FacebookPublishPreview;
    expiresAt: number;
  } | null>(null);
  const confirmedDraft =
    direct &&
    draftPreview?.input.revisionId === revisionId &&
    draftPreview?.input.pageId === pageId &&
    draftPreview?.input.language === language
      ? draftPreview
      : null;
  const [showDisconnectConfirm, setShowDisconnectConfirm] = useState(false);
  const [imageAttempt, setImageAttempt] = useState(0);
  const previewInFlight = useRef(false);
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
    publishingAuthorized &&
    !handoffCode &&
    Boolean(publishing.selectedPage) &&
    !pageReadIsError &&
    !publishing.pagesQuery.isFetching &&
    !publishing.healthQuery.isError &&
    !publishing.healthQuery.isFetching &&
    !publishing.healthQuery.isStale &&
    (health?.status === "ready" || (acknowledgementRequired && healthAcknowledged));
  const selectedImageUrl = confirmedDraft?.details.imageUrl ?? revision?.assetUrl ?? "";
  const unresolvedCurrentWrite = Boolean(publishing.pendingOperation);
  const publicationLookupError = publishing.publicationQuery.error;
  const publicationLookupRequestId =
    publicationLookupError instanceof RequestError ? publicationLookupError.requestId : null;
  const selectedContext = JSON.stringify([
    currentPublicationScope,
    tab,
    language,
    revision?.contentHash,
    healthScope,
  ]);
  const latestSelection = useRef(selectedContext);
  latestSelection.current = selectedContext;
  const scopedPublicationLookup =
    !lookupRevisionId || !pageId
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
                ? (publicationLookupRequestId ?? unresolvedWrite)
                : publicationLookupRequestId,
            }
          : publication
            ? { status: "present" as const }
            : publishing.publicationQuery.isSuccess && unresolvedCurrentWrite
              ? {
                  status: "error" as const,
                  kind: "write_unconfirmed" as const,
                  requestId: unresolvedWrite,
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
    setDraftPreview(null);
    setApprovedOperation(null);
    setShowDisconnectConfirm(false);
    setError("");
    setSaving(false);
  }, [publishingAuthorized, publishingContext]);

  useEffect(() => {
    setUnresolvedWrite(null);
  }, [currentPublicationScope]);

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

  async function connect(requestedPageId = pageId) {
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
        pageId: requestedPageId || null,
        language,
        flow: requestedPageId ? "reconnect" : "connect",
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

  const canPreview =
    Boolean(revisionId) &&
    healthAllowsPublish &&
    scopedPublicationLookup.status === "absent" &&
    !saving;
  const openPublishPreview = useCallback(async () => {
    if (!canPreview || !pageId || !revisionId || previewInFlight.current) return;
    setError("");
    setPreviewImageState("loading");
    if (!direct) {
      setApprovedOperation(crypto.randomUUID());
      return;
    }
    previewInFlight.current = true;
    setSaving(true);
    try {
      const input = { operationId: crypto.randomUUID(), pageId, revisionId, language };
      const expiresAt = facebookPreviewExpiresAt();
      const details = await previewFacebookDraft(input);
      if (!isCurrentContext(publishingContext) || latestSelection.current !== selectedContext)
        return;
      if (
        details.pageId !== input.pageId ||
        details.language !== input.language ||
        !details.previewToken ||
        !details.imageUrl ||
        !details.link ||
        !details.caption ||
        Date.now() >= expiresAt
      ) {
        setError(t("facebookPreviewStale"));
        return;
      }
      setDraftPreview({ input, details, expiresAt });
    } catch (cause) {
      if (isCurrentContext(publishingContext) && latestSelection.current === selectedContext)
        setError(t(facebookPreviewErrorMessage(cause)));
    } finally {
      previewInFlight.current = false;
      if (isCurrentContext(publishingContext)) setSaving(false);
    }
  }, [
    canPreview,
    direct,
    isCurrentContext,
    language,
    pageId,
    publishingContext,
    revisionId,
    selectedContext,
    t,
  ]);

  const connectionUpdatedAt = publishing.selectedPage?.connectionUpdatedAt;
  const consumedReview = useRef<QuickReview | null>(null);
  useEffect(() => {
    if (!quickReview || quickReview === consumedReview.current) return;
    const matches =
      quick &&
      direct &&
      healthAllowsPublish &&
      !saving &&
      quickReview.revisionId === revisionId &&
      quickReview.pageId === pageId &&
      quickReview.language === language &&
      quickReview.context === publishingContext &&
      quickReview.connectionUpdatedAt === connectionUpdatedAt;
    // The only delayed step is reading the receipt for the just-saved revision.
    // A stale request can never reopen a dialog on a later visit.
    if (matches && scopedPublicationLookup.status === "loading") return;
    consumedReview.current = quickReview;
    onQuickReviewConsumed?.();
    if (matches && canPreview) void openPublishPreview();
  }, [
    quickReview,
    quick,
    direct,
    healthAllowsPublish,
    saving,
    revisionId,
    pageId,
    language,
    publishingContext,
    connectionUpdatedAt,
    scopedPublicationLookup.status,
    onQuickReviewConsumed,
    canPreview,
    openPublishPreview,
  ]);

  useEffect(() => {
    if (!confirmedDraft || saving) return;
    const timer = window.setTimeout(
      () => {
        setDraftPreview(null);
        setError(t("facebookPreviewStale"));
      },
      Math.max(0, confirmedDraft.expiresAt - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [confirmedDraft, saving, t]);

  useEffect(() => {
    if (saving || (!draftPreview && !approvedOperation)) return;
    if (
      scopedPublicationLookup.status === "present" ||
      scopedPublicationLookup.status === "error" ||
      pageReadIsError ||
      publishing.healthQuery.isError ||
      (health && health.status !== "ready" && !(acknowledgementRequired && healthAcknowledged))
    ) {
      closePublishPreview();
    }
  }, [
    approvedOperation,
    acknowledgementRequired,
    health,
    healthAcknowledged,
    draftPreview,
    pageReadIsError,
    publishing.healthQuery.isError,
    saving,
    scopedPublicationLookup.status,
  ]);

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
    if (confirmedDraft && Date.now() >= confirmedDraft.expiresAt) {
      closePublishPreview();
      setError(t("facebookPreviewStale"));
      return;
    }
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
    let ownsPublish = false;
    try {
      const publishPromise = publishing.publish(input);
      ownsPublish = publishing.isPublishInFlight();
      const result = await publishPromise;
      if (!result || !isCurrentContext(requestContext)) return;
      setError("");
    } catch (cause) {
      if (!isCurrentContext(requestContext)) return;
      if (isFacebookPreflightRejection(cause)) {
        setError(
          t(
            cause.code === "FACEBOOK_PREVIEW_STALE"
              ? "facebookPreviewStale"
              : "facebookRetryNoLongerAvailable",
          ),
        );
        if (cause.code !== "FACEBOOK_PREVIEW_STALE") await publishing.refreshPublication();
      } else {
        setError("");
        setUnresolvedWrite(safeRequestId(cause));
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

  const allowQuickReview = Boolean(
    healthAllowsPublish &&
    !saving &&
    !publishing.isPublishInFlight() &&
    !unresolvedCurrentWrite &&
    (!lookupRevisionId ||
      scopedPublicationLookup.status === "absent" ||
      (!revisionId &&
        scopedPublicationLookup.status === "present" &&
        publication?.status === "published")),
  );
  const compactConnection = quick;
  const needsReconnect =
    health?.status === "reconnect_required" || health?.status === "permission_missing";
  const panel = (
    <section
      className={
        quick
          ? "grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,.85fr)] xl:grid-rows-[auto_1fr]"
          : "space-y-3 border-t border-emerald-200 pt-3"
      }
      aria-labelledby="facebook-page-publishing"
    >
      <h4
        id="facebook-page-publishing"
        className={showComposer && !quick ? "font-bold text-ink" : "sr-only"}
      >
        {t(tab === "connections" ? "facebookConnectionCentreTitle" : "facebookPublishingTitle")}
      </h4>
      {showComposer && !quick && (
        <p className="text-sm text-slate-700">{t("facebookPublishingDescription")}</p>
      )}
      <div
        className={
          quick
            ? "min-w-0 space-y-2 rounded-xl border border-slate-200 bg-white px-4 py-3 xl:col-start-2 xl:row-start-1"
            : "space-y-3 empty:hidden"
        }
      >
        {(error || pageReadIsError) && (
          <div className="space-y-2" role="alert">
            <p className="text-sm font-semibold text-red-700">
              {error || t(facebookOAuthErrorMessage(publishing.pagesQuery.error))}
            </p>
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
        {publishing.pendingStorageUnavailable && unresolvedCurrentWrite && (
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
              {!handoffCode && (compactConnection || pages.length === 1) && (
                <div className="flex flex-wrap items-center justify-between gap-x-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-600">
                      {t(pages.length ? "facebookPageLabel" : "facebookConnectionCentreTitle")}
                    </p>
                    {pages.length === 1 && (
                      <p className="break-words font-bold text-ink">{pages[0]?.pageName}</p>
                    )}
                  </div>
                  {compactConnection && !pageReadIsError && (
                    <Link
                      to={{
                        pathname: location.pathname,
                        search: updateAdminQuery(location.search, {
                          section: "business-content",
                          marketingTab: "connections",
                        }),
                      }}
                      className="inline-flex min-h-11 items-center text-sm font-semibold text-brand underline underline-offset-4"
                    >
                      {t("quickPageManage")}
                    </Link>
                  )}
                </div>
              )}
              {!handoffCode && pages.length > 1 && (
                <label className="block text-sm font-semibold text-ink">
                  <span className={compactConnection ? "sr-only" : undefined}>
                    {t("facebookPageLabel")}
                  </span>
                  <select
                    value={pageId}
                    disabled={saving}
                    onChange={(event) => setPageId(event.target.value)}
                    className="mt-1 min-h-11 w-full rounded-lg border border-slate-200 bg-white px-3"
                  >
                    {!pageId && <option value="">{t("facebookChoosePage")}</option>}
                    {pages.map((page) => (
                      <option key={page.pageId} value={page.pageId}>
                        {page.pageName}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {!handoffCode && pages.length > 0 && pageId && (
                <FacebookConnectionCentre
                  controller={publishing}
                  compact={compactConnection}
                  acknowledgementRequired={acknowledgementRequired}
                  acknowledged={healthAcknowledged}
                  onAcknowledgedChange={(acknowledged) =>
                    setHealthAcknowledgement({ scope: healthScope, acknowledged })
                  }
                />
              )}
              {!handoffCode && !quick && direct && pages.length > 0 && onLanguageChange && (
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
              ) : canConnect &&
                !handoffCode &&
                !pageReadIsError &&
                (!compactConnection || pages.length === 0) ? (
                <>
                  {quick && pages.length === 0 && (
                    <p className="text-sm text-slate-700">{t("quickPageMissing")}</p>
                  )}
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void connect("")}
                    className={`min-h-11 rounded-lg px-4 text-sm font-bold disabled:opacity-50 ${pages.length === 0 ? "bg-brand-btn text-white" : "border border-slate-300 bg-white text-slate-700"}`}
                  >
                    {saving
                      ? t("submitting")
                      : t(pages.length > 0 ? "quickPageAdd" : "facebookConnectPage")}
                  </button>
                </>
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
              ) : pageReadIsError ? (
                <button
                  type="button"
                  disabled={saving || publishing.pagesQuery.isFetching}
                  onClick={() => void publishing.refreshPages()}
                  className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 disabled:opacity-50"
                >
                  {t("retry")}
                </button>
              ) : !handoffCode && pages.length === 0 ? (
                <p className="text-sm text-amber-800">{t("facebookNotConfigured")}</p>
              ) : null}
              {!handoffCode &&
                pages.length > 0 &&
                pageId &&
                (!compactConnection || (canConnect && needsReconnect)) && (
                  <div className="flex flex-wrap gap-2">
                    {!compactConnection && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setShowDisconnectConfirm(true)}
                        className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 disabled:opacity-50"
                      >
                        {t("facebookDisconnectPage")}
                      </button>
                    )}
                    {canConnect && (!compactConnection || needsReconnect) && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void connect()}
                        className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 disabled:opacity-50"
                      >
                        {t("facebookRefreshPageConnection")}
                      </button>
                    )}
                  </div>
                )}
            </>
          ))}
      </div>
      {quick && (
        <div className="min-w-0 xl:col-start-1 xl:row-span-2 xl:row-start-1">
          {quickEditor?.(
            allowQuickReview
              ? { pageId, language, context: publishingContext, connectionUpdatedAt }
              : null,
          )}
        </div>
      )}
      <div
        className={
          quick
            ? "min-w-0 space-y-3 empty:hidden xl:sticky xl:top-24 xl:col-start-2 xl:row-start-2"
            : "space-y-3 empty:hidden"
        }
      >
        {quick && quickPreview?.(publishing.selectedPage?.pageName)}
        {!handoffCode && showComposer && publishing.selectedPage && lookupRevisionId && (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {saving && publishing.isPublishInFlight() ? (
              <p role="status" className="text-sm font-semibold text-slate-700">
                {t("submitting")}
              </p>
            ) : !revision && publication?.status === "published" ? null : publication?.status ===
                "published" && publication.postUrl ? (
              <>
                <span
                  role="status"
                  className="rounded-full bg-emerald-50 px-3 py-1 text-sm font-bold text-emerald-900"
                >
                  {t("facebookHistoryPublished")}
                </span>
                <a
                  href={publication.postUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700"
                >
                  {t("facebookOpenPublishedPost")}
                </a>
              </>
            ) : publication ? (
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
            ) : scopedPublicationLookup.status === "error" ? (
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
            ) : scopedPublicationLookup.status === "loading" ||
              scopedPublicationLookup.status === "idle" ? (
              <span role="status" className="min-h-11 text-sm text-slate-600">
                {t("facebookStatusChecking")}
              </span>
            ) : scopedPublicationLookup.status === "absent" && revision ? (
              <button
                type="button"
                disabled={!canPreview}
                onClick={() => void openPublishPreview()}
                className={`min-h-11 rounded-lg bg-brand-btn px-4 text-sm font-bold text-white disabled:opacity-50 ${quick ? "w-full" : ""}`}
              >
                {t(direct ? "facebookPreviewPublish" : "facebookPublishPage")}
              </button>
            ) : null}
            {publication && scopedPublicationLookup.status === "error" && (
              <div className="flex flex-wrap items-center gap-2">
                <p role="alert" className="text-sm font-semibold text-amber-900">
                  {t("facebookStatusCheckFailed")}
                </p>
                {(publication.status === "failed" || publication.status === "published") && (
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
            )}
            {(publication?.status === "unknown" ||
              (unresolvedCurrentWrite && !publication && !saving)) && (
              <a
                href={`https://www.facebook.com/${encodeURIComponent(pageId)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 px-3 text-sm font-bold text-slate-700"
              >
                {t("facebookHistoryCheckPage")}
              </a>
            )}
            {publication?.correlationId && publication.status !== "published" && (
              <p className="w-full break-all text-xs text-slate-600">
                {t("facebookHistoryReference", { reference: publication.correlationId })}
              </p>
            )}
            {(publication || scopedPublicationLookup.status === "error") && (
              <Link
                to={{
                  pathname: location.pathname,
                  search: updateAdminQuery(location.search, {
                    section: "business-content",
                    marketingTab: "history",
                    marketingRevisionId: undefined,
                    marketingProductId: undefined,
                    marketingHistoryPageId: pageId,
                    marketingHistoryRevisionId: lookupRevisionId,
                    marketingHistoryProductId: undefined,
                    marketingHistoryStatus: undefined,
                    marketingHistoryLanguage: undefined,
                    marketingHistoryFrom: undefined,
                    marketingHistoryTo: undefined,
                    marketingHistorySearch: undefined,
                  }),
                }}
                className="inline-flex min-h-11 items-center text-sm font-semibold text-brand underline"
              >
                {t("facebookHistoryTitle")}
              </Link>
            )}
          </div>
        )}
      </div>
      {(showHistory || showOverview) && (
        <FacebookPublicationHistory
          controller={publishing}
          summaryOnly={showOverview}
          onReconnect={canConnect ? (target: string) => void connect(target) : undefined}
        />
      )}
    </section>
  );

  return (
    <>
      {panel}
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
            <div className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="space-y-1 px-4 pt-3 pb-3">
                <p className="break-words font-bold text-ink">
                  {confirmedDraft
                    ? `${confirmedDraft.details.pageName} (${confirmedDraft.details.pageId})`
                    : `${publishing.selectedPage?.pageName} (${pageId})`}
                </p>
                <p className="text-sm text-slate-600">
                  {t("facebookHistoryRevision", { version: revision.version })} ·{" "}
                  {t(language === "en" ? "english" : language === "ta" ? "tamil" : "sinhala")}
                </p>
              </div>
              <p className="whitespace-pre-wrap break-words px-4 pb-2 text-sm text-ink">
                {confirmedDraft?.details.caption ?? caption}
              </p>
              <p className="break-all px-4 pb-3 text-sm text-slate-600">
                {confirmedDraft?.details.link ?? facebookPostLink(revision)}
              </p>
              <img
                key={imageAttempt}
                src={selectedImageUrl}
                alt={revision.productName}
                className="max-h-64 w-full border-t border-slate-100 bg-slate-50 object-contain"
                onLoad={() => setPreviewImageState("loaded")}
                onError={() => setPreviewImageState("failed")}
              />
            </div>
            {previewImageState === "loading" && (
              <p role="status" className="text-sm text-slate-600">
                {t("facebookImagePreviewLoading")}
              </p>
            )}
            {previewImageState === "failed" && (
              <div className="flex flex-wrap items-center gap-2">
                <p role="alert" className="text-sm font-semibold text-red-700">
                  {t("facebookImagePreviewFailed")}
                </p>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setPreviewImageState("loading");
                    setImageAttempt((count) => count + 1);
                  }}
                  className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-bold text-slate-700"
                >
                  {t("retry")}
                </button>
              </div>
            )}
            {!saving && !healthAllowsPublish && (
              <div className="space-y-2">
                <p role="status" className="text-sm font-semibold text-amber-900">
                  {t(
                    publishing.healthQuery.isFetching || publishing.pagesQuery.isFetching
                      ? "facebookHealthChecking"
                      : "facebookHealthStale",
                  )}
                </p>
                <button
                  type="button"
                  disabled={publishing.healthQuery.isFetching || publishing.pagesQuery.isFetching}
                  className="min-h-11 rounded-lg border border-slate-300 px-4 text-sm font-semibold text-slate-700"
                  onClick={() => void publishing.healthQuery.refetch()}
                >
                  {t("facebookTestConnection")}
                </button>
              </div>
            )}
            {!saving && scopedPublicationLookup.status === "loading" && (
              <p role="status" className="text-sm text-slate-600">
                {t("facebookStatusChecking")}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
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
                disabled={!canPreview || previewImageState !== "loaded"}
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
    </>
  );
}
