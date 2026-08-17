import { useEffect, useMemo, useState } from "react";
import { useLanguage } from "@alphatrade/shared";
import { CalendarRange, ChartNoAxesColumnIncreasing, CheckCircle2, CircleAlert, RefreshCw } from "lucide-react";
import * as api from "@/api/superAdmin";

function formatInputDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function defaultDateRange() {
  const today = new Date();
  return { from: formatInputDate(new Date(today.getFullYear(), today.getMonth(), 1)), to: formatInputDate(today) };
}

export default function ImageEnhancementUsagePanel() {
  const { t, formatDate } = useLanguage();
  const initialRange = useMemo(defaultDateRange, []);
  const [fromDate, setFromDate] = useState(initialRange.from);
  const [toDate, setToDate] = useState(initialRange.to);
  const [report, setReport] = useState<api.ImageEnhancementUsage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function loadUsage(range = { from: fromDate, to: toDate }) {
    setLoading(true);
    setError("");
    try {
      setReport(await api.imageEnhancementUsage({ date_from: range.from, date_to: range.to }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("unableLoad"));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadUsage(initialRange);
    // The initial range is intentionally loaded once; subsequent queries are explicit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const maximumRequested = Math.max(...(report?.daily.map(day => day.requested) ?? [0]), 1);
  const metrics = report ? [
    { label: t("enhancementUsageRequested"), value: report.requested, tone: "text-[#26364c]" },
    { label: t("enhancementUsageProviderAttempts"), value: report.providerAttempts, tone: "text-[#9d141b]" },
    { label: t("enhancementUsageCompleted"), value: report.completed, tone: "text-[#147552]" },
    { label: t("enhancementUsageFailed"), value: report.failed, tone: "text-[#b42318]" },
  ] : [];

  return (
    <section className="mt-4 overflow-hidden rounded-[13px] border border-[#e0e4ea] bg-white shadow-[0_2px_5px_rgba(20,27,38,.025)]" aria-labelledby="enhancement-usage-title">
      <header className="flex flex-col gap-4 border-b border-[#e5e8ed] p-5 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2 text-brand-dark"><ChartNoAxesColumnIncreasing size={18} aria-hidden="true" /><span className="text-[11px] font-extrabold uppercase tracking-[0.14em]">{t("enhancementUsageKicker")}</span></div>
          <h2 id="enhancement-usage-title" className="m-0 font-display text-lg font-extrabold">{t("enhancementUsageTitle")}</h2>
          <p className="m-0 mt-1 max-w-2xl text-xs leading-relaxed text-[#727b87]">{t("enhancementUsageDescription")}</p>
        </div>
        {report && <span className="inline-flex min-h-9 items-center gap-1.5 self-start rounded-full bg-[#edf8f3] px-3 text-[11px] font-extrabold text-[#147552]"><CheckCircle2 size={14} aria-hidden="true" />{report.dateFrom} – {report.dateTo}</span>}
      </header>

      <form className="flex flex-wrap items-end gap-2.5 border-b border-[#e6e9ed] bg-[#fbfcfd] p-4" onSubmit={event => { event.preventDefault(); void loadUsage(); }}>
        <label className="grid min-w-[150px] flex-1 gap-1 text-[11px] font-extrabold text-[#4e5664]">{t("fromDate")}<span className="flex min-h-11 items-center gap-2 rounded-lg border border-[#d6dbe3] bg-white px-3 focus-within:border-brand focus-within:shadow-[0_0_0_3px_rgba(237,28,36,.12)]"><CalendarRange size={15} className="text-[#8791a0]" aria-hidden="true" /><input aria-label={t("fromDate")} type="date" value={fromDate} max={toDate} onChange={event => setFromDate(event.target.value)} className="min-w-0 flex-1 border-0 bg-transparent text-xs text-[#171a1f] outline-none" /></span></label>
        <label className="grid min-w-[150px] flex-1 gap-1 text-[11px] font-extrabold text-[#4e5664]">{t("toDate")}<span className="flex min-h-11 items-center gap-2 rounded-lg border border-[#d6dbe3] bg-white px-3 focus-within:border-brand focus-within:shadow-[0_0_0_3px_rgba(237,28,36,.12)]"><CalendarRange size={15} className="text-[#8791a0]" aria-hidden="true" /><input aria-label={t("toDate")} type="date" value={toDate} min={fromDate} onChange={event => setToDate(event.target.value)} className="min-w-0 flex-1 border-0 bg-transparent text-xs text-[#171a1f] outline-none" /></span></label>
        <button type="submit" disabled={loading || !fromDate || !toDate} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-brand bg-brand px-4 text-xs font-extrabold text-white transition-colors hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-60"><RefreshCw size={15} aria-hidden="true" />{loading ? t("refreshing") : t("enhancementUsageRunReport")}</button>
      </form>

      {error && <div className="m-4 flex items-start gap-2 rounded-lg border border-[#f0c2c5] bg-[#fff3f4] px-3.5 py-3 text-xs text-[#8f151c]" role="alert"><CircleAlert size={15} className="mt-0.5 shrink-0" aria-hidden="true" />{error}</div>}

      <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map(metric => <article key={metric.label} className="min-h-[108px] rounded-[10px] border border-[#e4e7eb] bg-[#fbfcfd] p-4"><span className="block text-[11px] font-bold text-[#747d89]">{metric.label}</span><strong className={`mt-2 block font-display text-2xl font-extrabold leading-none tabular-nums ${metric.tone}`}>{loading ? "—" : metric.value.toLocaleString()}</strong></article>)}
      </div>

      {report && <>
        <div className="mx-4 mb-4 rounded-[10px] border border-[#e4e7eb] bg-white p-4">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-2"><div><h3 className="m-0 font-display text-sm font-extrabold text-[#26364c]">{t("enhancementUsageDailyTitle")}</h3><p className="m-0 mt-1 text-[11px] text-[#747d89]">{t("enhancementUsageDailyDescription")}</p></div><span className="text-[11px] font-semibold text-[#747d89]">{t("enhancementUsageRequested")}: {report.requested.toLocaleString()}</span></div>
          <div className="flex min-h-[170px] items-end gap-1 overflow-x-auto border-b border-l border-[#e6e9ed] px-2 pb-0 pt-4" role="img" aria-label={t("enhancementUsageChartSummary", { requested: report.requested, from: report.dateFrom, to: report.dateTo })}>
            {report.daily.map(day => <div key={day.date} className="group flex min-w-[18px] flex-1 flex-col items-center justify-end gap-1" title={`${day.date}: ${day.requested}`}><span className="w-full max-w-6 rounded-t bg-brand/80 transition-[height] duration-200 group-hover:bg-brand" style={{ height: `${Math.max((day.requested / maximumRequested) * 130, day.requested ? 8 : 2)}px` }} /><span className="sr-only">{day.date}: {day.requested}</span></div>)}
          </div>
          <table className="sr-only"><caption>{t("enhancementUsageDailyTitle")}</caption><thead><tr><th>{t("date")}</th><th>{t("enhancementUsageRequested")}</th><th>{t("enhancementUsageProviderAttempts")}</th><th>{t("enhancementUsageCompleted")}</th><th>{t("enhancementUsageFailed")}</th></tr></thead><tbody>{report.daily.map(day => <tr key={day.date}><td>{formatDate(day.date)}</td><td>{day.requested}</td><td>{day.providerAttempts}</td><td>{day.completed}</td><td>{day.failed}</td></tr>)}</tbody></table>
        </div>
        <p className="m-0 border-t border-[#e8ebef] px-5 py-3.5 text-[11px] leading-relaxed text-[#747d89]">{t("enhancementUsageNote")}</p>
      </>}
    </section>
  );
}
