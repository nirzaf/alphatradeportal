import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, Pause, Play, Search } from "lucide-react";
import { AsyncButton, useLanguage } from "@alphatrade/shared";
import * as api from "@/api/superAdmin";

const MAX_VISIBLE_LOGS = 500;

function localDateToIso(value: string): string | undefined {
  return value ? new Date(value).toISOString() : undefined;
}

function logDate(timestamp: string): Date | null {
  try { return new Date(Number(BigInt(timestamp) / 1_000_000n)); } catch { return null; }
}

function correlationId(entry: api.LogEntry): string | undefined {
  return entry.labels.correlation_id || entry.labels.request_id || entry.labels.trace_id;
}

function uniqueLogs(entries: api.LogEntry[]): api.LogEntry[] {
  const seen = new Set<string>();
  return entries.filter(entry => {
    const key = `${entry.ts}|${entry.service}|${entry.level}|${entry.message}`;
    if (seen.has(key)) return false;
    seen.add(key); return true;
  }).slice(0, MAX_VISIBLE_LOGS);
}

const LEVEL_BORDER: Record<string, string> = {
  error: "border-l-[#ed1c24]", warn: "border-l-[#e6a127]", warning: "border-l-[#e6a127]",
  info: "border-l-[#3a9ae8]", debug: "border-l-[#69717d]",
};

export default function LogsPanel() {
  const { t, formatDate } = useLanguage();
  const [sources, setSources] = useState<string[]>([]);
  const [entries, setEntries] = useState<api.LogEntry[]>([]);
  const [filters, setFilters] = useState({ service: "", level: "", q: "", from: "", to: "" });
  const [applied, setApplied] = useState(filters);
  const [cursor, setCursor] = useState<string>();
  const [live, setLive] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [traceId, setTraceId] = useState("");
  const [trace, setTrace] = useState<api.LogTrace | null>(null);

  useEffect(() => { void api.logSources().then(result => setSources(result.sources)).catch(() => setSources([])); }, []);
  const requestFilters = useMemo<api.LogFilters>(() => ({ service: applied.service || undefined, level: applied.level || undefined, q: applied.q.trim() || undefined, from: localDateToIso(applied.from), to: localDateToIso(applied.to), limit: 200 }), [applied]);
  const load = useCallback(async (incremental: boolean) => {
    setLoading(true); setError("");
    try {
      const result = await api.logs({ ...requestFilters, cursor: incremental && !requestFilters.to ? cursor : undefined });
      setCursor(result.cursor || cursor);
      setEntries(current => uniqueLogs(incremental ? [...result.results, ...current] : result.results));
    } catch (cause) { setError(cause instanceof Error ? cause.message : t("logsLoadFailed")); }
    finally { setLoading(false); }
  }, [requestFilters, cursor, t]);
  useEffect(() => { setCursor(undefined); void load(false); }, [requestFilters]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!live || requestFilters.to) return;
    const timer = window.setInterval(() => void load(true), 5_000);
    return () => window.clearInterval(timer);
  }, [live, load, requestFilters.to]);

  const inspectTrace = async (id: string) => {
    setTraceId(id); setError("");
    try { setTrace(await api.logTrace(id)); }
    catch (cause) { setTrace(null); setError(cause instanceof Error ? cause.message : t("traceLoadFailed")); }
  };

  return <section className="overflow-hidden rounded-[13px] border border-[#e0e4ea] bg-white shadow-[0_2px_5px_rgba(20,27,38,.025)]">
    <form className="flex flex-wrap items-end gap-2.5 p-3.5 border-b border-[#e5e8ed]" onSubmit={event => { event.preventDefault(); setCursor(undefined); setApplied({ ...filters }); }}>
      <label className="grid gap-[5px] text-[#606977] text-[9px] font-black uppercase"><span>{t("logService")}</span><select value={filters.service} onChange={event => setFilters(current => ({ ...current, service: event.target.value }))} className="min-h-10 px-2.5 rounded-md border border-[#d7dce4] bg-white text-[#20242a] text-[11px]"><option value="">{t("allServices")}</option>{sources.map(source => <option key={source}>{source}</option>)}</select></label>
      <label className="grid gap-[5px] text-[#606977] text-[9px] font-black uppercase"><span>{t("logLevel")}</span><select value={filters.level} onChange={event => setFilters(current => ({ ...current, level: event.target.value }))} className="min-h-10 px-2.5 rounded-md border border-[#d7dce4] bg-white text-[#20242a] text-[11px]"><option value="">{t("allLevels")}</option>{["error", "warn", "info", "debug"].map(level => <option key={level}>{level}</option>)}</select></label>
      <label className="min-w-[220px] flex-1 grid gap-[5px] text-[#606977] text-[9px] font-black uppercase"><span>{t("searchLogs")}</span><div className="flex items-center gap-[7px] px-2.5 h-10 rounded-md border border-[#d7dce4] focus-within:border-brand"><Search size={16} /><input value={filters.q} onChange={event => setFilters(current => ({ ...current, q: event.target.value }))} placeholder={t("searchLogs")} className="w-full p-0 border-0 outline-none bg-transparent text-[#20242a] text-[11px]" /></div></label>
      <label className="grid gap-[5px] text-[#606977] text-[9px] font-black uppercase"><span>{t("fromDate")}</span><input type="datetime-local" value={filters.from} onChange={event => setFilters(current => ({ ...current, from: event.target.value }))} className="min-h-10 px-2.5 rounded-md border border-[#d7dce4] bg-white text-[#20242a] text-[11px]" /></label>
      <label className="grid gap-[5px] text-[#606977] text-[9px] font-black uppercase"><span>{t("toDate")}</span><input type="datetime-local" value={filters.to} onChange={event => setFilters(current => ({ ...current, to: event.target.value }))} className="min-h-10 px-2.5 rounded-md border border-[#d7dce4] bg-white text-[#20242a] text-[11px]" /></label>
      <AsyncButton pending={loading} type="submit">{t("applyFilters")}</AsyncButton>
      <button className="inline-flex items-center justify-center gap-[7px] min-h-11 px-4 rounded-lg border border-[#d7dee8] bg-white text-[#26364c] text-xs font-extrabold hover:border-[#aeb9c8] hover:bg-[#f8fafc]" type="button" aria-pressed={live} onClick={() => setLive(value => !value)}>{live ? <Pause size={15} /> : <Play size={15} />}{live ? t("pauseLiveLogs") : t("resumeLiveLogs")}</button>
      <button className="inline-flex items-center justify-center gap-[7px] min-h-11 px-4 rounded-lg border border-[#d7dee8] bg-white text-[#26364c] text-xs font-extrabold hover:border-[#aeb9c8] hover:bg-[#f8fafc]" type="button" onClick={() => void api.exportLogs(requestFilters, "csv")}><Download size={15} />CSV</button>
      <button className="inline-flex items-center justify-center gap-[7px] min-h-11 px-4 rounded-lg border border-[#d7dee8] bg-white text-[#26364c] text-xs font-extrabold hover:border-[#aeb9c8] hover:bg-[#f8fafc]" type="button" onClick={() => void api.exportLogs(requestFilters, "json")}><Download size={15} />JSON</button>
    </form>
    <div className="flex items-center gap-2 px-3.5 py-2 border-b border-[#e5e8ed] text-[#626b78] text-[10px]"><span className={`size-2 rounded-full ${live ? "bg-[#1c9b68] shadow-[0_0_0_4px_#e3f5ed]" : "bg-[#9299a4]"}`} />{live ? t("liveLogsActive") : t("liveLogsPaused")}<b className="ml-auto">{entries.length} {t("logEntries")}</b></div>
    {error && <div className="m-0 px-4 py-3 rounded-lg border border-[#f0c2c5] bg-[#fff3f4] text-[#8f151c] text-xs" role="alert">{error}</div>}
    <div className="max-h-[680px] min-h-[240px] overflow-auto p-2.5 bg-[#14171b] text-[#e7e9ec]" aria-live="polite">{!loading && entries.length === 0 && <p className="m-0 p-4 text-[#9fa7b2] text-xs">{t("noLogsMatch")}</p>}{entries.map((entry, index) => { const id = correlationId(entry); const date = logDate(entry.ts); const level = entry.level || "unknown"; return <article className={`p-2.5 pl-3 border-l-[3px] border-b border-[#292d33] ${LEVEL_BORDER[level] ?? "border-l-[#69717d]"}`} key={`${entry.ts}-${index}`}><header className="flex flex-wrap items-start gap-2.5 mb-[7px] text-[#9fa7b2] text-[9px]"><time>{date ? formatDate(date.toISOString()) : entry.ts}</time><span className="px-1.5 py-0.5 rounded bg-[#272c32]">{entry.service || t("unknownService")}</span><b className="px-1.5 py-0.5 rounded bg-[#272c32] uppercase">{entry.level || "—"}</b>{id && <button type="button" onClick={() => void inspectTrace(id)} className="ml-auto max-w-[260px] overflow-hidden border-0 bg-transparent text-[#78baf0] font-mono font-semibold text-[9px] text-ellipsis whitespace-nowrap">{id}</button>}</header><pre className="m-0 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-[1.55]">{entry.message}</pre>{Object.keys(entry.labels).length > 0 && <details className="mt-[7px] text-[#aab2bd] text-[9px]"><summary>{t("structuredMetadata")}</summary><pre className="m-0 mt-1.5 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-[1.55]">{JSON.stringify(entry.labels, null, 2)}</pre></details>}</article>; })}</div>
    <form className="flex flex-wrap items-end gap-2 p-3.5 border-t border-[#e5e8ed]" onSubmit={event => { event.preventDefault(); if (traceId.trim()) void inspectTrace(traceId.trim()); }}><label className="grid gap-[5px] flex-1 text-[10px] font-extrabold">{t("correlationTrace")}<input value={traceId} onChange={event => setTraceId(event.target.value)} placeholder={t("correlationId")} className="min-h-10 px-2.5 rounded-md border border-[#d7dce4] bg-white text-[#20242a] text-[11px]" /></label><button className="min-h-10 px-3 rounded-md border border-[#d7dce4] bg-white text-[#20242a] text-[11px] font-bold">{t("inspectTrace")}</button></form>
    {trace && <section className="m-3.5 p-3.5 rounded-lg border border-[#dfe3e8]"><h2 className="m-0 mb-[5px] font-display font-extrabold text-[15px]">{t("correlationTrace")}: {trace.correlation_id}</h2><p className="text-[#737c88] text-[10px]">{trace.count} {t("logEntries")} · {trace.duration_ms} ms</p>{trace.events.map((event, index) => <article key={`${event.ts}-${index}`} className="py-2 border-t border-[#e6e9ed]"><b className="block mb-1 text-[10px]">{event.service || t("unknownService")}</b><pre className="m-0 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-[1.55]">{typeof event.message === "string" ? event.message : JSON.stringify(event.message, null, 2)}</pre></article>)}</section>}
  </section>;
}
