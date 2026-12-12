import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffectiveAccess } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { getAccessTokenClaims } from "@alphatrade/shared/auth";
import {
  checkFacebookPage,
  getFacebookPublication,
  listFacebookPages,
  listFacebookPublicationHistory,
  publishFacebookPage,
  type FacebookPublication,
  type FacebookPublicationHistoryItem,
} from "@/api/facebookPublishing";
import { isFacebookPreflightRejection } from "@/components/dashboard/facebookRecoveryGuidance";
import {
  type PendingFacebookOperation,
  clearPendingFacebookOperation,
  readPendingFacebookOperation,
  writePendingFacebookOperation,
} from "@/components/dashboard/facebookPendingOperation";

const HISTORY_PAGE_SIZE = 25;
const denied = (error: unknown) =>
  error instanceof RequestError && [401, 403].includes(error.status);

export type FacebookHistoryFilterState = {
  status?: "publishing" | "published" | "failed" | "unknown";
  pageId: string | null;
  productId: number | null;
  revisionId: string | null;
  language?: "en" | "ta" | "si";
  createdFrom?: string;
  createdTo?: string;
  productSearch: string;
};

export type UpdateFacebookHistoryFilters = (
  updates: Record<string, string | number | boolean | undefined>,
  replace?: boolean,
) => void;

const emptyHistoryFilters: FacebookHistoryFilterState = {
  pageId: null,
  productId: null,
  revisionId: null,
  productSearch: "",
};

export default function useFacebookPublishing(
  revisionId?: string,
  historyFilters: FacebookHistoryFilterState = emptyHistoryFilters,
  updateHistoryFilters: UpdateFacebookHistoryFilters = () => {},
  activeReads: { health: boolean; history: boolean } = { health: true, history: true },
) {
  const access = useEffectiveAccess();
  const client = useQueryClient();
  const claims = getAccessTokenClaims();
  const support = Boolean(claims.support_session_id);
  const authorized = access.state === "ready" && access.can("business.settings.manage") && !support;
  const context = JSON.stringify([
    access.principalKey,
    access.data?.access_version ?? null,
    access.state,
    authorized,
    support,
    claims.super_admin_elevated === true ? (claims.super_admin_elevated_until ?? null) : null,
  ]);
  const contextRef = useRef(context);
  contextRef.current = context;
  const prefix = useMemo(() => ["admin", "facebookPublishing", context] as const, [context]);
  const previousContext = useRef(context);
  // Keep the exact attempt in this controller across tab switches, even if storage fails.
  const [pending, setPending] = useState<
    ReadonlyMap<string, PendingFacebookOperation & { stored: boolean }>
  >(new Map());
  const pendingStorageUnavailable = [...pending.values()].some(
    (item) => item.context === context && !item.stored,
  );
  const readPending = useCallback(
    (page: string, revision: string) => {
      const item = pending.get(`${page}:${revision}`);
      return item?.context === context
        ? item
        : readPendingFacebookOperation(context, page, revision);
    },
    [context, pending],
  );
  const hasPendingOperation = useCallback(
    (page: string, revision: string) => Boolean(readPending(page, revision)),
    [readPending],
  );
  const resolvePending = useCallback(
    (page: string, revision: string, operation: string) => {
      clearPendingFacebookOperation(page, revision, operation);
      const removed = !readPendingFacebookOperation(context, page, revision);
      setPending((current) => {
        const key = `${page}:${revision}`;
        // A restored marker may have existed only in storage. Recompute the UI once
        // after removing it, but never loop if browser storage cannot be changed.
        if (!current.has(key)) return removed ? new Map(current) : current;
        if (current.get(key)?.operationId !== operation) return current;
        const next = new Map(current);
        next.delete(key);
        return next;
      });
    },
    [context],
  );

  useEffect(() => {
    if (previousContext.current === context) return;
    const previousPrefix = ["admin", "facebookPublishing", previousContext.current];
    void client.cancelQueries({ queryKey: previousPrefix });
    client.removeQueries({ queryKey: previousPrefix });
    previousContext.current = context;
    setPending(new Map());
  }, [client, context]);

  const pagesQuery = useQuery({
    queryKey: [...prefix, "pages"],
    queryFn: ({ signal }) => listFacebookPages(signal),
    enabled: authorized,
    retry: false,
    staleTime: 15_000,
  });
  const pages = useMemo(
    () => (authorized && !denied(pagesQuery.error) ? (pagesQuery.data?.pages ?? []) : []),
    [authorized, pagesQuery.data?.pages, pagesQuery.error],
  );
  const [selection, setSelection] = useState({ context, pageId: "" });
  const pageId = selection.context === context ? selection.pageId : "";
  const preferenceKey = "alphatrade:facebook-preferred-page";
  const setPageId = useCallback(
    (nextPageId: string) => {
      setSelection({ context, pageId: nextPageId });
      try {
        if (nextPageId)
          sessionStorage.setItem(preferenceKey, JSON.stringify({ context, pageId: nextPageId }));
        else sessionStorage.removeItem(preferenceKey);
        // ui-feedback-ignore: Selection still works in this view if session storage is disabled.
      } catch {
        return;
      }
    },
    [context],
  );

  useEffect(() => {
    if (!authorized || !pagesQuery.data) {
      setSelection((current) =>
        current.context === context && current.pageId === "" ? current : { context, pageId: "" },
      );
      return;
    }
    let preferred = "";
    try {
      const stored = JSON.parse(sessionStorage.getItem(preferenceKey) ?? "null");
      if (stored?.context === context && typeof stored.pageId === "string")
        preferred = stored.pageId;
      // ui-feedback-ignore: Unavailable or invalid preferences fall back to an explicit selection.
    } catch {
      preferred = "";
    }
    setSelection((current) => {
      const selected = current.context === context ? current.pageId : "";
      const nextPageId = pages.some((page) => page.pageId === selected)
        ? selected
        : pages.some((page) => page.pageId === preferred)
          ? preferred
          : pages.length === 1
            ? (pages[0]?.pageId ?? "")
            : "";
      return current.context === context && current.pageId === nextPageId
        ? current
        : { context, pageId: nextPageId };
    });
  }, [authorized, context, pages, pagesQuery.data]);

  const publicationKey = useMemo(
    () => [...prefix, "publication", pageId || null, revisionId ?? null] as const,
    [prefix, pageId, revisionId],
  );
  const selectedPageExists = pages.some((page) => page.pageId === pageId);
  const selectedPage = pages.find((page) => page.pageId === pageId);
  const pendingOperation = pageId && revisionId ? readPending(pageId, revisionId) : null;
  const pendingOperationStartedAt = useRef<number | null>(null);
  useEffect(() => {
    pendingOperationStartedAt.current = pendingOperation?.startedAt ?? null;
  }, [context, pageId, revisionId, pendingOperation?.startedAt]);
  const healthQuery = useQuery({
    queryKey: [
      ...prefix,
      "pageHealth",
      pageId || null,
      selectedPage?.connectionUpdatedAt ?? "unverified-version",
    ],
    queryFn: async ({ signal }) => {
      const health = await checkFacebookPage(pageId, signal);
      if (
        health.pageId !== pageId ||
        (selectedPage?.connectionUpdatedAt &&
          health.connectionUpdatedAt !== selectedPage.connectionUpdatedAt)
      )
        throw new Error("FACEBOOK_CONNECTION_CHANGED");
      return health;
    },
    enabled: authorized && selectedPageExists && activeReads.health,
    retry: false,
    staleTime: 5 * 60_000,
  });
  const publicationQuery = useQuery({
    queryKey: publicationKey,
    queryFn: async ({ signal }) => {
      const result = await getFacebookPublication(pageId, revisionId!, signal);
      const record = result?.publication;
      if (
        record !== null &&
        (record?.pageId !== pageId ||
          record.revisionId !== revisionId ||
          !["published", "publishing", "unknown", "failed"].includes(record.status))
      )
        throw new Error("FACEBOOK_PUBLICATION_INVALID");
      return result;
    },
    enabled: authorized && selectedPageExists && Boolean(revisionId),
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => {
      if (denied(query.state.error)) return false;
      const record = query.state.data?.publication;
      if (
        record?.status === "published" ||
        record?.status === "failed" ||
        record?.status === "unknown"
      ) {
        return false;
      }
      let startedAt = pendingOperationStartedAt.current;
      if (startedAt === null && record?.status === "publishing") {
        const createdAt = record.createdAt ? Date.parse(record.createdAt) : Number.NaN;
        startedAt = Number.isFinite(createdAt) ? createdAt : Date.now();
        pendingOperationStartedAt.current = startedAt;
      }
      if (startedAt === null) return false;
      const elapsed = Date.now() - startedAt;
      if (elapsed < 0 || elapsed >= 150_000) return false;
      return elapsed < 30_000 ? 5_000 : 10_000;
    },
  });

  const historyQuery = useInfiniteQuery({
    queryKey: [
      ...prefix,
      "history",
      {
        limit: HISTORY_PAGE_SIZE,
        pageId: historyFilters.pageId,
        productId: historyFilters.productId,
        revisionId: historyFilters.revisionId,
        status: historyFilters.status,
        language: historyFilters.language,
        createdFrom: historyFilters.createdFrom,
        createdTo: historyFilters.createdTo,
        productSearch: historyFilters.productSearch,
      },
    ],
    initialPageParam: null as { beforeCreatedAt: string; beforeOperationId: string } | null,
    queryFn: ({ pageParam, signal }) =>
      listFacebookPublicationHistory(
        {
          limit: HISTORY_PAGE_SIZE,
          pageId: historyFilters.pageId ?? undefined,
          productId: historyFilters.productId ?? undefined,
          revisionId: historyFilters.revisionId ?? undefined,
          status: historyFilters.status,
          language: historyFilters.language,
          createdFrom: historyFilters.createdFrom,
          createdTo: historyFilters.createdTo,
          productSearch: historyFilters.productSearch || undefined,
          ...(pageParam ?? {}),
        },
        signal,
      ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: authorized && activeReads.history,
    retry: false,
    staleTime: 10_000,
  });

  const historyItems = useMemo(() => {
    if (denied(historyQuery.error)) return [];
    const seen = new Set<string>();
    return (historyQuery.data?.pages ?? [])
      .flatMap((page) => page.items)
      .filter((item) => {
        if (seen.has(item.operationId)) return false;
        seen.add(item.operationId);
        return true;
      });
  }, [historyQuery.data?.pages, historyQuery.error]);
  const publication = denied(publicationQuery.error)
    ? null
    : (publicationQuery.data?.publication ?? null);
  useEffect(() => {
    for (const item of publication ? [publication, ...historyItems] : historyItems) {
      if (item.status !== "published" && item.status !== "failed") continue;
      if (readPending(item.pageId, item.revisionId)?.operationId === item.operationId) {
        resolvePending(item.pageId, item.revisionId, item.operationId);
      }
    }
  }, [historyItems, publication, readPending, resolvePending]);
  const historyTotal = denied(historyQuery.error) ? 0 : (historyQuery.data?.pages[0]?.total ?? 0);

  const publishMutation = useMutation({
    mutationFn: publishFacebookPage,
    retry: false,
  });
  const publishMutationAsync = publishMutation.mutateAsync;
  const publishInFlight = useRef(false);
  const publish = useCallback(
    async (
      input: Parameters<typeof publishFacebookPage>[0],
    ): Promise<FacebookPublication | null> => {
      if (
        !authorized ||
        contextRef.current !== context ||
        publishInFlight.current ||
        hasPendingOperation(input.pageId, input.revisionId)
      )
        return null;
      publishInFlight.current = true;
      const startedAt = Date.now();
      pendingOperationStartedAt.current = startedAt;
      const marker = {
        context,
        pageId: input.pageId,
        revisionId: input.revisionId,
        operationId: input.operationId,
        language: input.language,
        startedAt,
      };
      const stored = writePendingFacebookOperation(marker);
      setPending((current) =>
        new Map(current).set(`${input.pageId}:${input.revisionId}`, { ...marker, stored }),
      );
      try {
        const result = await publishMutationAsync(input);
        if (
          result?.pageId !== input.pageId ||
          result.revisionId !== input.revisionId ||
          !["published", "publishing", "unknown", "failed"].includes(result.status)
        )
          throw new Error("FACEBOOK_PUBLICATION_INVALID");
        if (contextRef.current === context) {
          if (result.status === "published" || result.status === "failed") {
            resolvePending(input.pageId, input.revisionId, input.operationId);
            pendingOperationStartedAt.current = null;
          }
          client.setQueryData([...prefix, "publication", input.pageId, input.revisionId], {
            publication: result,
          });
          await client.invalidateQueries({ queryKey: [...prefix, "history"] });
        }
        return result;
      } catch (cause) {
        if (contextRef.current === context && isFacebookPreflightRejection(cause)) {
          resolvePending(input.pageId, input.revisionId, input.operationId);
          pendingOperationStartedAt.current = null;
        }
        throw cause;
      } finally {
        publishInFlight.current = false;
      }
    },
    [
      authorized,
      client,
      context,
      prefix,
      publishMutationAsync,
      resolvePending,
      hasPendingOperation,
    ],
  );
  const isPublishInFlight = useCallback(() => publishInFlight.current, []);

  const refetchPages = pagesQuery.refetch;
  const refetchPublication = publicationQuery.refetch;
  const fetchNextHistoryPage = historyQuery.fetchNextPage;
  const refreshPages = useCallback(() => refetchPages(), [refetchPages]);
  const refreshPublication = useCallback(() => refetchPublication(), [refetchPublication]);
  const refreshHistory = useCallback(
    () =>
      client.resetQueries({
        queryKey: [...prefix, "history"],
        exact: false,
      }),
    [client, prefix],
  );
  const loadOlderHistory = useCallback(() => fetchNextHistoryPage(), [fetchNextHistoryPage]);
  const invalidateAfterChange = useCallback(async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: [...prefix, "pages"] }),
      client.invalidateQueries({ queryKey: [...prefix, "pageHealth"] }),
      client.invalidateQueries({ queryKey: [...prefix, "history"] }),
    ]);
  }, [client, prefix]);

  return {
    authorized,
    accessState:
      access.state === "loading"
        ? ("loading" as const)
        : access.state === "unavailable"
          ? ("unavailable" as const)
          : ("denied" as const),
    context,
    pages,
    selectedPage,
    canConnect: authorized && !denied(pagesQuery.error) && (pagesQuery.data?.canConnect ?? false),
    pageId,
    setPageId,
    pagesQuery,
    hasPendingOperation,
    pendingOperation,
    pendingStorageUnavailable,
    healthQuery,
    publicationQuery,
    publication,
    historyQuery,
    historyItems: historyItems as FacebookPublicationHistoryItem[],
    historyTotal,
    historyStatusCounts: denied(historyQuery.error)
      ? null
      : (historyQuery.data?.pages[0]?.statusCounts ?? null),
    historyFilters: {
      ...historyFilters,
    },
    refreshPages,
    refreshPublication,
    refreshHistory,
    loadOlderHistory,
    updateHistoryFilters,
    publish,
    isPublishInFlight,
    invalidateAfterChange,
  };
}

export type FacebookPublishingController = ReturnType<typeof useFacebookPublishing>;
