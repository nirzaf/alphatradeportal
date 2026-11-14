import { RequestError } from "@alphatrade/shared/api";
import { useMemo } from "react";
import { useOperationalQuery, useQueryDraft } from "@/hooks/useOperationalQuery";
import { useLanguage } from "@alphatrade/shared";
import {
  CalendarRange,
  ChartNoAxesColumnIncreasing,
  CheckCircle2,
  CircleAlert,
  RefreshCw,
} from "lucide-react";
import { useSuperAdminImageUsage } from "@/hooks/useSuperAdminData";

function formatInputDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function defaultDateRange() {
  const today = new Date();
  return {
    from: formatInputDate(new Date(today.getFullYear(), today.getMonth(), 1)),
    to: formatInputDate(today),
  };
}

export default function ImageEnhancementUsagePanel() {
  const { t, formatDate, formatNumber } = useLanguage();
  const initialRange = useMemo(defaultDateRange, []);
  const [route, updateRoute] = useOperationalQuery("imageUsage", {
    From: initialRange.from,
    To: initialRange.to,
  });
  const appliedRange = { from: route.From, to: route.To };
  const [draft, setDraft] = useQueryDraft(appliedRange);
  const { from: fromDate, to: toDate } = draft;
  const setFromDate = (from: string) => setDraft((current) => ({ ...current, from }));
  const setToDate = (to: string) => setDraft((current) => ({ ...current, to }));
  const reportQuery = useSuperAdminImageUsage({
    date_from: appliedRange.from,
    date_to: appliedRange.to,
  });
  const request = reportQuery.error instanceof RequestError ? reportQuery.error : undefined;
  const denied = request?.status === 401 || request?.status === 403;
  const report = denied ? undefined : reportQuery.data;
  const loading = reportQuery.isFetching;
  const error = reportQuery.error
    ? [
        denied
          ? "Access is unavailable."
          : request?.status === 422
            ? "Choose an ordered date range of up to 366 days."
            : "Could not load image enhancement usage.",
        report ? "Showing the last loaded information." : "",
        request?.requestId ? `Reference: ${request.requestId}` : "",
      ]
        .filter(Boolean)
        .join(" ")
    : "";

  function loadUsage() {
    const nextRange = { from: fromDate, to: toDate };
    if (nextRange.from === appliedRange.from && nextRange.to === appliedRange.to) {
      void reportQuery.refetch();
      return;
    }
    updateRoute({ From: nextRange.from, To: nextRange.to });
  }

  const maximumRequested = Math.max(...(report?.daily.map((day) => day.requested) ?? [0]), 1);
  const metrics = [
    {
      label: t("enhancementUsageRequested"),
      value: report?.requested,
      tone: "text-ink",
    },
    {
      label: t("enhancementUsageProviderAttempts"),
      value: report?.providerAttempts,
      tone: "text-brand-dark",
    },
    {
      label: t("enhancementUsageCompleted"),
      value: report?.completed,
      tone: "text-success-text",
    },
    {
      label: t("enhancementUsageFailed"),
      value: report?.failed,
      tone: "text-error-text",
    },
  ];

  return (
    <section
      className="mt-4 overflow-hidden rounded-xl border border-border bg-white shadow-sm"
      aria-labelledby="enhancement-usage-title"
    >
      <header className="flex flex-col gap-4 border-b border-border p-5 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2 text-brand-dark">
            <ChartNoAxesColumnIncreasing size={18} aria-hidden="true" />
            <span className="text-[11px] font-extrabold uppercase tracking-[0.14em]">
              {t("enhancementUsageKicker")}
            </span>
          </div>
          <h2 id="enhancement-usage-title" className="m-0 font-display text-lg font-extrabold">
            {t("enhancementUsageTitle")}
          </h2>
          <p className="m-0 mt-1 max-w-2xl text-xs leading-relaxed text-ink-muted">
            {t("enhancementUsageDescription")}
          </p>
        </div>
        {report && (
          <span className="inline-flex min-h-9 items-center gap-1.5 self-start rounded-full bg-success-soft px-3 text-[11px] font-extrabold text-success-text">
            <CheckCircle2 size={14} aria-hidden="true" />
            {formatDate(report.dateFrom)} – {formatDate(report.dateTo)}
          </span>
        )}
      </header>

      <form
        className="flex flex-wrap items-end gap-2.5 border-b border-border bg-surface-subtle p-4"
        onSubmit={(event) => {
          event.preventDefault();
          void loadUsage();
        }}
      >
        <label className="grid min-w-[150px] flex-1 gap-1 text-[11px] font-extrabold text-ink-muted">
          {t("fromDate")}
          <span className="flex min-h-11 items-center gap-2 rounded-lg border border-border bg-white px-3 focus-within:border-brand focus-within:shadow-[0_0_0_3px_rgba(237,28,36,.12)]">
            <CalendarRange size={15} className="text-ink-subtle" aria-hidden="true" />
            <input
              aria-label={t("fromDate")}
              name="enhancement-from-date"
              autoComplete="off"
              type="date"
              value={fromDate}
              max={toDate}
              onChange={(event) => setFromDate(event.target.value)}
              className="min-w-0 flex-1 border-0 bg-transparent text-xs text-ink outline-none"
            />
          </span>
        </label>
        <label className="grid min-w-[150px] flex-1 gap-1 text-[11px] font-extrabold text-ink-muted">
          {t("toDate")}
          <span className="flex min-h-11 items-center gap-2 rounded-lg border border-border bg-white px-3 focus-within:border-brand focus-within:shadow-[0_0_0_3px_rgba(237,28,36,.12)]">
            <CalendarRange size={15} className="text-ink-subtle" aria-hidden="true" />
            <input
              aria-label={t("toDate")}
              name="enhancement-to-date"
              autoComplete="off"
              type="date"
              value={toDate}
              min={fromDate}
              onChange={(event) => setToDate(event.target.value)}
              className="min-w-0 flex-1 border-0 bg-transparent text-xs text-ink outline-none"
            />
          </span>
        </label>
        <button
          type="submit"
          disabled={loading || !fromDate || !toDate}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-brand bg-brand px-4 text-xs font-extrabold text-white transition-colors hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          <RefreshCw size={15} aria-hidden="true" />
          {loading ? t("refreshing") : t("enhancementUsageRunReport")}
        </button>
      </form>

      {error && (
        <div
          className="m-4 flex items-start gap-2 rounded-lg border border-error/20 bg-error-soft px-3.5 py-3 text-xs text-error-text"
          role="alert"
        >
          <CircleAlert size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map((metric) => (
          <article
            key={metric.label}
            className="min-h-[108px] rounded-xl border border-border bg-surface-subtle p-4"
          >
            <span className="block text-[11px] font-bold text-ink-muted">{metric.label}</span>
            <strong
              className={`mt-2 block font-display text-2xl font-extrabold leading-none tabular-nums ${metric.tone}`}
            >
              {loading || !report ? "—" : formatNumber(metric.value ?? 0)}
            </strong>
          </article>
        ))}
      </div>

      {report && (
        <>
          <div className="mx-4 mb-4 rounded-xl border border-border bg-white p-4">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
              <div>
                <h3 className="m-0 font-display text-sm font-extrabold text-ink">
                  {t("enhancementUsageDailyTitle")}
                </h3>
                <p className="m-0 mt-1 text-[11px] text-ink-muted">
                  {t("enhancementUsageDailyDescription")}
                </p>
              </div>
              <span className="text-[11px] font-semibold text-ink-muted">
                {t("enhancementUsageRequested")}: {formatNumber(report.requested)}
              </span>
            </div>
            <div
              className="flex min-h-[170px] items-end gap-1 overflow-x-auto border-b border-l border-border px-2 pb-0 pt-4"
              role="img"
              aria-label={t("enhancementUsageChartSummary", {
                requested: report.requested,
                from: report.dateFrom,
                to: report.dateTo,
              })}
            >
              {report.daily.map((day) => (
                <div
                  key={day.date}
                  className="group flex min-w-[18px] flex-1 flex-col items-center justify-end gap-1"
                  title={`${day.date}: ${day.requested}`}
                >
                  <span
                    className="h-[130px] w-full max-w-6 origin-bottom rounded-t bg-brand/80 transition-transform duration-200 group-hover:bg-brand"
                    style={{
                      transform: `scaleY(${Math.max(day.requested / maximumRequested, day.requested ? 8 / 130 : 2 / 130)})`,
                    }}
                  />
                  <span className="sr-only">
                    {day.date}: {day.requested}
                  </span>
                </div>
              ))}
            </div>
            <table className="sr-only">
              <caption>{t("enhancementUsageDailyTitle")}</caption>
              <thead>
                <tr>
                  <th>{t("date")}</th>
                  <th>{t("enhancementUsageRequested")}</th>
                  <th>{t("enhancementUsageProviderAttempts")}</th>
                  <th>{t("enhancementUsageCompleted")}</th>
                  <th>{t("enhancementUsageFailed")}</th>
                </tr>
              </thead>
              <tbody>
                {report.daily.map((day) => (
                  <tr key={day.date}>
                    <td>{formatDate(day.date)}</td>
                    <td>{day.requested}</td>
                    <td>{day.providerAttempts}</td>
                    <td>{day.completed}</td>
                    <td>{day.failed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="m-0 border-t border-border px-5 py-3.5 text-[11px] leading-relaxed text-ink-muted">
            {t("enhancementUsageNote")}
          </p>
        </>
      )}
    </section>
  );
}
