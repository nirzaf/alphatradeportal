import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Pause, Play, Search } from "lucide-react";
import { AsyncButton, useLanguage } from "@alphatrade/shared";
import { RequestError, resolveErrorPresentation } from "@alphatrade/shared/api";
import * as api from "@/api/superAdmin";
import { useOperationalQuery, useQueryDraft } from "@/hooks/useOperationalQuery";
import {
  useSuperAdminLogSources,
  useSuperAdminLogTrace,
  useSuperAdminLogs,
} from "@/hooks/useSuperAdminData";

const MAX_VISIBLE_LOGS = 500;

function localDateToIso(value: string): string | undefined {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function logDate(timestamp: string): Date | null {
  try {
    return new Date(Number(BigInt(timestamp) / 1_000_000n));
  } catch {
    return null;
  }
}

function correlationId(entry: api.LogEntry): string | undefined {
  return entry.labels.correlation_id || entry.labels.request_id || entry.labels.trace_id;
}

function uniqueLogs(entries: api.LogEntry[]): api.LogEntry[] {
  const seen = new Set<string>();
  return entries
    .filter((entry) => {
      const key = `${entry.ts}|${entry.service}|${entry.level}|${entry.message}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_VISIBLE_LOGS);
}

const LEVEL_BORDER: Record<string, string> = {
  error: "border-l-error",
  warn: "border-l-warning",
  warning: "border-l-warning",
  info: "border-l-blue-500",
  debug: "border-l-slate-400",
};

const logErrorKeys = {
  LOG_SERVICE_TIMEOUT: "logsServiceUnavailable",
  LOG_SERVICE_UNAVAILABLE: "logsServiceUnavailable",
  LOG_QUERY_TIMEOUT: "logsServiceUnavailable",
  LOG_QUERY_FAILED: "logsServiceUnavailable",
  LOG_PAYLOAD_PARSE_ERROR: "logsServiceUnavailable",
  INVALID_LOG_WINDOW: "logsInvalidTimeRange",
  TIME_WINDOW_TOO_WIDE: "logsInvalidTimeRange",
  INVALID_LOG_SERVICE: "logsInvalidSource",
  INVALID_LOG_LEVEL: "logsInvalidSource",
  INVALID_SERVICE_FILTER: "logsInvalidSource",
  INVALID_DIRECTION: "logsInvalidSource",
  INVALID_CORRELATION_ID: "traceInvalidId",
  CORRELATION_ID_REQUIRED: "traceInvalidId",
  LOG_RESPONSE_TOO_LARGE: "logsNarrowFilters",
  INVALID_LOG_CURSOR: "logsNarrowFilters",
} as const;

function safeLogError(
  cause: unknown,
  t: ReturnType<typeof useLanguage>["t"],
  fallback:
    | "logsLoadFailed"
    | "logsServiceUnavailable"
    | "traceLoadFailed"
    | "logsExportFailed"
    | "logsExportStartFailed",
) {
  if (cause instanceof Error && cause.message === "LOG_EXPORT_START_FAILED")
    return { message: t("logsExportStartFailed"), requestId: null };
  if (cause instanceof RequestError) {
    if (cause.status === 401) {
      return { message: t("logsSessionExpired"), requestId: cause.requestId };
    }
    if (cause.status === 403) {
      const elevated =
        cause.code === "SUPER_ADMIN_STEP_UP_REQUIRED" ||
        cause.code?.startsWith("SUPER_ADMIN_ELEVATION_") === true;
      return {
        message: t(elevated ? "superAdminElevationRequired" : "accessForbidden"),
        requestId: cause.requestId,
      };
    }

    const codeKey = cause.code ? logErrorKeys[cause.code as keyof typeof logErrorKeys] : undefined;
    if (codeKey) return { message: t(codeKey), requestId: cause.requestId };
  }

  return resolveErrorPresentation(cause, {
    operation: "read",
    language: "en",
    fallback,
    validationFallback: "logsInvalidSource",
    fieldMappings: {
      q: "logsInvalidSearch",
      query: "logsInvalidSearch",
      search: "logsInvalidSearch",
      from: "logsInvalidTimeRange",
      to: "logsInvalidTimeRange",
      date_from: "logsInvalidTimeRange",
      date_to: "logsInvalidTimeRange",
      service: "logsInvalidSource",
      level: "logsInvalidSource",
      correlation_id: "traceInvalidId",
      limit: "logsNarrowFilters",
      cursor: "logsNarrowFilters",
    },
  });
}

function logErrorFingerprint(cause: unknown): string {
  if (cause instanceof RequestError) {
    return `${cause.status}:${cause.code ?? ""}:${cause.fieldErrors.map(({ field }) => field).join(",")}`;
  }
  return cause instanceof Error ? cause.name : "unknown";
}

function isAccessDenied(cause: unknown): boolean {
  return cause instanceof RequestError && (cause.status === 401 || cause.status === 403);
}

export default function LogsPanel() {
  const { t, formatDateTime } = useLanguage();
  const [entries, setEntries] = useState<api.LogEntry[]>([]);
  const [route, updateRoute] = useOperationalQuery("log", {
    Service: "",
    Level: "",
    Search: "",
    From: "",
    To: "",
    Live: "true",
    Trace: "",
  });
  const applied = useMemo(
    () => ({
      service: route.Service,
      level: route.Level,
      q: route.Search,
      from: route.From,
      to: route.To,
    }),
    [route.Service, route.Level, route.Search, route.From, route.To],
  );
  const [filters, setFilters] = useQueryDraft(applied);
  const [cursor, setCursor] = useState<string>();
  const live = route.Live !== "false";
  const [requesting, setRequesting] = useState(true);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [exportError, setExportError] = useState<unknown>(null);
  const [exportNotice, setExportNotice] = useState("");
  const [logsReadSucceeded, setLogsReadSucceeded] = useState(false);
  const [traceId, setTraceId] = useQueryDraft(route.Trace);
  const [loadRequest, setLoadRequest] = useState({
    incremental: false,
    cursor: undefined as string | undefined,
    token: 0,
  });
  const loadInFlight = useRef(false);
  const lastLiveError = useRef<string | null>(null);
  const sourcesQuery = useSuperAdminLogSources();
  const traceQuery = useSuperAdminLogTrace(route.Trace);
  const sources = isAccessDenied(sourcesQuery.error) ? [] : (sourcesQuery.data?.sources ?? []);
  const trace = traceQuery.data ?? null;
  const requestFilters = useMemo<api.LogFilters>(
    () => ({
      service: applied.service || undefined,
      level: applied.level || undefined,
      q: applied.q.trim() || undefined,
      from: localDateToIso(applied.from),
      to: localDateToIso(applied.to),
      limit: 200,
    }),
    [applied],
  );
  const logsQuery = useSuperAdminLogs(
    {
      ...requestFilters,
      cursor: loadRequest.cursor,
    },
    false,
  );
  const load = useCallback(
    (incremental: boolean) => {
      if (loadInFlight.current) return;
      loadInFlight.current = true;
      setRequesting(true);
      if (!incremental) {
        setLoadError(null);
        setLogsReadSucceeded(false);
        lastLiveError.current = null;
      }
      const nextCursor = incremental && !requestFilters.to ? cursor : undefined;
      setLoadRequest((current) => ({
        incremental,
        cursor: nextCursor,
        token: current.token + 1,
      }));
    },
    [requestFilters, cursor],
  );
  const refetchLogs = logsQuery.refetch;
  useEffect(() => {
    if (loadRequest.token === 0) return;
    let active = true;
    void refetchLogs()
      .then((result) => {
        if (!active) return;
        if (result.error) throw result.error;
        const response = result.data;
        if (!response) throw new Error("LOG_RESPONSE_MISSING");
        setCursor(response.cursor || undefined);
        setEntries((current) =>
          uniqueLogs(
            loadRequest.incremental ? [...response.results, ...current] : response.results,
          ),
        );
        setLogsReadSucceeded(true);
        setLoadError(null);
        lastLiveError.current = null;
      })
      .catch((cause) => {
        if (active) {
          const fingerprint = logErrorFingerprint(cause);
          if (!loadRequest.incremental || lastLiveError.current !== fingerprint)
            setLoadError(cause);
          if (loadRequest.incremental) lastLiveError.current = fingerprint;
        }
      })
      .finally(() => {
        if (active) {
          loadInFlight.current = false;
          setRequesting(false);
        }
      });
    return () => {
      active = false;
      loadInFlight.current = false;
    };
  }, [loadRequest, refetchLogs]);
  const loading = requesting || logsQuery.isFetching;
  const exportLogs = async () => {
    setExportError(null);
    setExportNotice("");
    try {
      const downloaded = await api.exportLogs(requestFilters);
      if (downloaded === false) setExportNotice(t("logsExportNoMatches"));
    } catch (cause) {
      setExportError(cause);
    }
  };
  useEffect(() => {
    setCursor(undefined);
    setExportNotice("");
    loadInFlight.current = false;
    void load(false);
  }, [requestFilters]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!live || requestFilters.to) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load(true);
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [live, load, requestFilters.to]);

  const inspectTrace = (id: string) => {
    updateRoute({ Trace: id });
    setLoadError(null);
  };

  const accessError = [sourcesQuery.error, traceQuery.error, loadError].find(isAccessDenied);
  const sessionExpired = [sourcesQuery.error, traceQuery.error, loadError].some(
    (cause) => cause instanceof RequestError && cause.status === 401,
  );
  const errorPresentation = accessError
    ? safeLogError(accessError, t, "logsLoadFailed")
    : loadError
      ? safeLogError(loadError, t, "logsLoadFailed")
      : traceQuery.error
        ? safeLogError(traceQuery.error, t, "traceLoadFailed")
        : sourcesQuery.error
          ? safeLogError(sourcesQuery.error, t, "logsServiceUnavailable")
          : null;
  const exportErrorPresentation = exportError
    ? safeLogError(exportError, t, "logsExportFailed")
    : null;
  const visibleEntries = sessionExpired || isAccessDenied(loadError) ? [] : entries;
  const visibleTrace = sessionExpired || isAccessDenied(traceQuery.error) ? null : trace;
  const retryAvailable = Boolean(sourcesQuery.error || traceQuery.error || loadError);
  const retryRead = async () => {
    const reads: Promise<unknown>[] = [];
    if (sourcesQuery.error) reads.push(sourcesQuery.refetch());
    if (traceQuery.error) reads.push(traceQuery.refetch());
    if (loadError) load(false);
    await Promise.all(reads);
  };

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-white shadow-sm">
      <form
        className="flex flex-wrap items-end gap-2.5 p-3.5 border-b border-border"
        onSubmit={(event) => {
          event.preventDefault();
          setCursor(undefined);
          if (JSON.stringify(filters) === JSON.stringify(applied)) void load(false);
          else
            updateRoute({
              Service: filters.service,
              Level: filters.level,
              Search: filters.q.trim(),
              From: filters.from,
              To: filters.to,
            });
        }}
      >
        <label className="grid gap-[5px] text-ink-muted text-[9px] font-black uppercase">
          <span>{t("logService")}</span>
          <select
            name="log-service"
            autoComplete="off"
            value={filters.service}
            onChange={(event) =>
              setFilters((current) => ({
                ...current,
                service: event.target.value,
              }))
            }
            className="min-h-11 px-3 rounded-xl border border-border bg-white text-ink text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <option value="">{t("allServices")}</option>
            {sources.map((source) => (
              <option key={source}>{source}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-[5px] text-ink-muted text-[9px] font-black uppercase">
          <span>{t("logLevel")}</span>
          <select
            name="log-level"
            autoComplete="off"
            value={filters.level}
            onChange={(event) =>
              setFilters((current) => ({
                ...current,
                level: event.target.value,
              }))
            }
            className="min-h-11 px-3 rounded-xl border border-border bg-white text-ink text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <option value="">{t("allLevels")}</option>
            {["error", "warn", "info", "debug"].map((level) => (
              <option key={level}>{level}</option>
            ))}
          </select>
        </label>
        <label className="min-w-[220px] flex-1 grid gap-[5px] text-ink-muted text-[9px] font-black uppercase">
          <span>{t("searchLogs")}</span>
          <div className="flex items-center gap-[7px] px-3 h-11 rounded-xl border border-border focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20">
            <Search size={16} aria-hidden="true" />
            <input
              name="log-search"
              autoComplete="off"
              spellCheck={false}
              value={filters.q}
              onChange={(event) => setFilters((current) => ({ ...current, q: event.target.value }))}
              placeholder={`${t("searchLogs")}…`}
              className="w-full p-0 border-0 outline-none bg-transparent text-ink text-xs"
            />
          </div>
        </label>
        <label className="grid gap-[5px] text-ink-muted text-[9px] font-black uppercase">
          <span>{t("fromDate")}</span>
          <input
            name="logs-from"
            autoComplete="off"
            type="datetime-local"
            value={filters.from}
            onChange={(event) =>
              setFilters((current) => ({
                ...current,
                from: event.target.value,
              }))
            }
            className="min-h-11 px-3 rounded-xl border border-border bg-white text-ink text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          />
        </label>
        <label className="grid gap-[5px] text-ink-muted text-[9px] font-black uppercase">
          <span>{t("toDate")}</span>
          <input
            name="logs-to"
            autoComplete="off"
            type="datetime-local"
            value={filters.to}
            onChange={(event) => setFilters((current) => ({ ...current, to: event.target.value }))}
            className="min-h-11 px-3 rounded-xl border border-border bg-white text-ink text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          />
        </label>
        <AsyncButton
          pending={loading}
          pendingLabel={t("loading")}
          type="submit"
          className="min-h-11"
        >
          {t("applyFilters")}
        </AsyncButton>
        <button
          className="inline-flex items-center justify-center gap-[7px] min-h-11 px-4 rounded-xl border border-border bg-white text-ink text-xs font-extrabold hover:border-border-dark hover:bg-surface-muted cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          type="button"
          aria-pressed={live}
          onClick={() => updateRoute({ Live: String(!live) })}
        >
          {live ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}
          {live ? t("pauseLiveLogs") : t("resumeLiveLogs")}
        </button>
        <button
          className="inline-flex items-center justify-center gap-[7px] min-h-11 px-4 rounded-xl border border-border bg-white text-ink text-xs font-extrabold hover:border-border-dark hover:bg-surface-muted cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          type="button"
          onClick={() => void exportLogs()}
          aria-label={t("exportJson")}
          aria-describedby="logs-export-note"
        >
          <Download size={15} aria-hidden="true" />
          {t("exportJson")}
        </button>
        <p id="logs-export-note" className="w-full text-ink-muted text-[11px]">
          {t("logsExportInfoOnly")}
        </p>
      </form>
      <div
        className="flex items-center gap-2 px-3.5 py-2 border-b border-border text-ink-muted text-[10px]"
        role="status"
        aria-live="polite"
      >
        <span
          className={`size-2 rounded-full ${live ? "bg-success shadow-[0_0_0_4px_var(--color-success-soft)]" : "bg-slate-400"}`}
        />
        {live ? t("liveLogsActive") : t("liveLogsPaused")}
        <b className="ml-auto">
          {entries.length} {t("logEntries")}
        </b>
      </div>
      {exportNotice && (
        <div
          className="px-4 py-3 border-b border-border bg-surface-muted text-ink-muted text-xs"
          role="status"
          aria-live="polite"
        >
          {exportNotice}
        </div>
      )}
      {errorPresentation && (
        <div
          className="m-0 px-4 py-3 rounded-lg border border-error/20 bg-error-soft text-error-text text-xs"
          role="alert"
        >
          {errorPresentation.message}
          {errorPresentation.requestId && (
            <p className="m-0 mt-1">
              {t("readFailureReference", { requestId: errorPresentation.requestId })}
            </p>
          )}
          {retryAvailable && (
            <AsyncButton
              pending={loading}
              pendingLabel={t("loading")}
              type="button"
              className="mt-2 min-h-11"
              onClick={() => void retryRead()}
            >
              {t("databaseRetryRead")}
            </AsyncButton>
          )}
        </div>
      )}
      {exportErrorPresentation && (
        <div
          className="m-0 px-4 py-3 rounded-lg border border-error/20 bg-error-soft text-error-text text-xs"
          role="alert"
        >
          {exportErrorPresentation.message}
          {exportErrorPresentation.requestId && (
            <p className="m-0 mt-1">
              {t("readFailureReference", { requestId: exportErrorPresentation.requestId })}
            </p>
          )}
        </div>
      )}
      <div className="max-h-[680px] min-h-[240px] overflow-auto p-2.5 bg-brand-black text-slate-100">
        {!loading && logsReadSucceeded && visibleEntries.length === 0 && !errorPresentation && (
          <p className="m-0 p-4 text-slate-400 text-xs">{t("noLogsMatch")}</p>
        )}
        {visibleEntries.map((entry, index) => {
          const id = correlationId(entry);
          const date = logDate(entry.ts);
          const level = entry.level || "unknown";
          return (
            <article
              className={`p-2.5 pl-3 border-l-[3px] border-b border-slate-800 [content-visibility:auto] [contain-intrinsic-size:auto_96px] ${LEVEL_BORDER[level] ?? "border-l-slate-400"}`}
              key={`${entry.ts}-${index}`}
            >
              <header className="flex flex-wrap items-start gap-2.5 mb-[7px] text-slate-400 text-[9px]">
                {date ? (
                  <time dateTime={date.toISOString()}>{formatDateTime(date)}</time>
                ) : (
                  <time>{entry.ts}</time>
                )}
                <span className="px-1.5 py-0.5 rounded bg-slate-800">
                  {entry.service || t("unknownService")}
                </span>
                <b className="px-1.5 py-0.5 rounded bg-slate-800 uppercase">{entry.level || "—"}</b>
                {id && (
                  <button
                    type="button"
                    onClick={() => void inspectTrace(id)}
                    className="ml-auto max-w-[260px] overflow-hidden rounded text-blue-400 font-mono font-semibold text-[9px] text-ellipsis whitespace-nowrap cursor-pointer hover:text-blue-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300"
                  >
                    {id}
                  </button>
                )}
              </header>
              <pre className="m-0 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-[1.55]">
                {entry.message}
              </pre>
              {Object.keys(entry.labels).length > 0 && (
                <details className="mt-[7px] text-slate-400 text-[9px]">
                  <summary className="cursor-pointer">{t("structuredMetadata")}</summary>
                  <pre className="m-0 mt-1.5 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-[1.55]">
                    {JSON.stringify(entry.labels, null, 2)}
                  </pre>
                </details>
              )}
            </article>
          );
        })}
      </div>
      <form
        className="flex flex-wrap items-end gap-2 p-3.5 border-t border-border"
        onSubmit={(event) => {
          event.preventDefault();
          if (traceId.trim()) void inspectTrace(traceId.trim());
        }}
      >
        <label className="grid gap-[5px] flex-1 text-[10px] font-extrabold">
          {t("correlationTrace")}
          <input
            name="correlation-trace"
            autoComplete="off"
            spellCheck={false}
            value={traceId}
            onChange={(event) => setTraceId(event.target.value)}
            placeholder={`${t("correlationId")}…`}
            className="min-h-11 px-3 rounded-xl border border-border bg-white text-ink text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          />
        </label>
        <button className="min-h-11 px-4 rounded-xl border border-border bg-white text-ink text-xs font-bold cursor-pointer hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand">
          {t("inspectTrace")}
        </button>
      </form>
      {visibleTrace && (
        <section className="m-3.5 p-3.5 rounded-lg border border-border">
          <h2 className="m-0 mb-[5px] font-display font-extrabold text-[15px]">
            {t("correlationTrace")}: {visibleTrace.correlation_id}
          </h2>
          <p className="text-ink-muted text-[10px]">
            {visibleTrace.count} {t("logEntries")} · {visibleTrace.duration_ms} ms
          </p>
          {visibleTrace.events.length === 0 ? (
            <p className="m-0 py-2 text-ink-muted text-xs" role="status">
              {t("traceNoEvents")}
            </p>
          ) : (
            visibleTrace.events.map((event, index) => (
              <article key={`${event.ts}-${index}`} className="py-2 border-t border-border">
                <b className="block mb-1 text-[10px]">{event.service || t("unknownService")}</b>
                <pre className="m-0 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-[1.55]">
                  {typeof event.message === "string"
                    ? event.message
                    : JSON.stringify(event.message, null, 2)}
                </pre>
              </article>
            ))
          )}
        </section>
      )}
    </section>
  );
}
