import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Pause, Play, Search } from "lucide-react";
import { AsyncButton, useLanguage } from "@alphatrade/shared";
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
  const [error, setError] = useState("");
  const [exportNotice, setExportNotice] = useState("");
  const [traceId, setTraceId] = useQueryDraft(route.Trace);
  const [loadRequest, setLoadRequest] = useState({
    incremental: false,
    cursor: undefined as string | undefined,
    token: 0,
  });
  const loadInFlight = useRef(false);
  const sourcesQuery = useSuperAdminLogSources();
  const traceQuery = useSuperAdminLogTrace(route.Trace);
  const sources = sourcesQuery.data?.sources ?? [];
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
      setError("");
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
        if (!response) throw new Error(t("logsLoadFailed"));
        setCursor(response.cursor || undefined);
        setEntries((current) =>
          uniqueLogs(
            loadRequest.incremental ? [...response.results, ...current] : response.results,
          ),
        );
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : t("logsLoadFailed"));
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
  }, [loadRequest, refetchLogs, t]);
  const loading = requesting || logsQuery.isFetching;
  const queryError = sourcesQuery.error ?? traceQuery.error ?? logsQuery.error;
  const exportLogs = async () => {
    setError("");
    setExportNotice("");
    try {
      const downloaded = await api.exportLogs(requestFilters);
      if (downloaded === false) setExportNotice(t("logsExportNoMatches"));
    } catch (cause) {
      const isInvalidResponse =
        cause instanceof Error && cause.message === "LOG_EXPORT_INVALID_RESPONSE";
      setError(
        isInvalidResponse || !(cause instanceof Error) ? t("logsExportFailed") : cause.message,
      );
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
    setError("");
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
      {(error || (queryError instanceof Error ? queryError.message : "")) && (
        <div
          className="m-0 px-4 py-3 rounded-lg border border-error/20 bg-error-soft text-error-text text-xs"
          role="alert"
        >
          {error || (queryError instanceof Error ? queryError.message : "")}
        </div>
      )}
      <div className="max-h-[680px] min-h-[240px] overflow-auto p-2.5 bg-brand-black text-slate-100">
        {!loading && entries.length === 0 && (
          <p className="m-0 p-4 text-slate-400 text-xs">{t("noLogsMatch")}</p>
        )}
        {entries.map((entry, index) => {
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
      {trace && (
        <section className="m-3.5 p-3.5 rounded-lg border border-border">
          <h2 className="m-0 mb-[5px] font-display font-extrabold text-[15px]">
            {t("correlationTrace")}: {trace.correlation_id}
          </h2>
          <p className="text-ink-muted text-[10px]">
            {trace.count} {t("logEntries")} · {trace.duration_ms} ms
          </p>
          {trace.events.map((event, index) => (
            <article key={`${event.ts}-${index}`} className="py-2 border-t border-border">
              <b className="block mb-1 text-[10px]">{event.service || t("unknownService")}</b>
              <pre className="m-0 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-[1.55]">
                {typeof event.message === "string"
                  ? event.message
                  : JSON.stringify(event.message, null, 2)}
              </pre>
            </article>
          ))}
        </section>
      )}
    </section>
  );
}
