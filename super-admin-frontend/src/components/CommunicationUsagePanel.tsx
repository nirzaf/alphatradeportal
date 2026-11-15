import { RequestError } from "@alphatrade/shared/api";
import { useMemo } from "react";
import { useOperationalQuery, useQueryDraft } from "@/hooks/useOperationalQuery";
import { useLanguage } from "@alphatrade/shared";
import {
  Activity,
  CalendarRange,
  CheckCircle2,
  CircleAlert,
  Mail,
  MessagesSquare,
  MessageSquare,
  RefreshCw,
} from "lucide-react";
import { useSuperAdminCommunicationUsage } from "@/hooks/useSuperAdminData";

function formatInputDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatInputMonth(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

function defaultFilterState() {
  const today = new Date();
  return {
    fromDate: formatInputDate(new Date(today.getFullYear(), today.getMonth(), 1)),
    toDate: formatInputDate(today),
    month: formatInputMonth(today),
  };
}

export default function CommunicationUsagePanel() {
  const { t, formatDate, formatNumber } = useLanguage();
  const defaults = useMemo(defaultFilterState, []);
  const [route, updateRoute] = useOperationalQuery("communication", {
    Mode: "dateRange",
    From: defaults.fromDate,
    To: defaults.toDate,
    Month: defaults.month,
  });
  const [draft, setDraft] = useQueryDraft(route);
  const { Mode: filterMode, From: fromDate, To: toDate, Month: month } = draft;
  const setFilterMode = (Mode: string) => setDraft((current) => ({ ...current, Mode }));
  const setFromDate = (From: string) => setDraft((current) => ({ ...current, From }));
  const setToDate = (To: string) => setDraft((current) => ({ ...current, To }));
  const setMonth = (Month: string) => setDraft((current) => ({ ...current, Month }));
  const appliedFilters =
    route.Mode === "month" ? { month: route.Month } : { date_from: route.From, date_to: route.To };
  const reportQuery = useSuperAdminCommunicationUsage(appliedFilters);
  const request = reportQuery.error instanceof RequestError ? reportQuery.error : undefined;
  const denied = request?.status === 401 || request?.status === 403;
  const report = denied ? undefined : reportQuery.data;
  const loading = reportQuery.isFetching;
  const error = reportQuery.error
    ? [
        denied
          ? "Access is unavailable."
          : request?.status === 422
            ? "Choose a valid month or date range."
            : "Could not load communication usage.",
        report ? "Showing the last loaded information." : "",
        request?.requestId ? t("readFailureReference", { requestId: request.requestId }) : "",
      ]
        .filter(Boolean)
        .join(" ")
    : "";

  function loadUsage() {
    const nextFilters =
      filterMode === "month" ? { month } : { date_from: fromDate, date_to: toDate };
    if (JSON.stringify(nextFilters) === JSON.stringify(appliedFilters)) {
      void reportQuery.refetch();
      return;
    }
    updateRoute(draft);
  }

  const metrics = [
    {
      label: t("emailsSent"),
      value: report?.emailSent,
      icon: Mail,
      tone: "text-brand-dark",
    },
    {
      label: t("smsSent"),
      value: report?.smsSent,
      icon: MessageSquare,
      tone: "text-success-text",
    },
    {
      label: t("totalMessagesSent"),
      value: report?.totalSent,
      icon: Activity,
      tone: "text-ink",
    },
  ];

  return (
    <section
      className="mt-4 overflow-hidden rounded-xl border border-border bg-white shadow-sm"
      aria-labelledby="communication-usage-title"
    >
      <header className="flex flex-col gap-4 border-b border-border p-5 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2 text-brand-dark">
            <MessagesSquare size={18} aria-hidden="true" />
            <span className="text-[11px] font-extrabold uppercase tracking-[0.14em]">
              {t("communicationUsageKicker")}
            </span>
          </div>
          <h2 id="communication-usage-title" className="m-0 font-display text-lg font-extrabold">
            {t("communicationUsageTitle")}
          </h2>
          <p className="m-0 mt-1 max-w-2xl text-xs leading-relaxed text-ink-muted">
            {t("communicationUsageDescription")}
          </p>
        </div>
        {report && (
          <span className="inline-flex min-h-9 items-center gap-1.5 self-start rounded-full bg-success-soft px-3 text-[11px] font-extrabold text-success-text">
            <CheckCircle2 size={14} aria-hidden="true" />
            {formatDate(report.dateFrom)} – {formatDate(report.dateTo)}
          </span>
        )}
      </header>

      <div className="border-b border-border bg-surface-subtle p-4">
        <div className="mb-3 flex items-center gap-2">
          <span className="text-[11px] font-extrabold text-ink-muted">{t("filterMode")}:</span>
          <div className="inline-flex rounded-xl border border-border bg-white p-0.5">
            <button
              type="button"
              aria-pressed={filterMode === "dateRange"}
              onClick={() => setFilterMode("dateRange")}
              className={`min-h-11 rounded-lg px-3.5 text-xs font-bold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                filterMode === "dateRange" ? "bg-brand text-white" : "text-ink-muted hover:text-ink"
              }`}
            >
              {t("communicationDateRange")}
            </button>
            <button
              type="button"
              aria-pressed={filterMode === "month"}
              onClick={() => setFilterMode("month")}
              className={`min-h-11 rounded-lg px-3.5 text-xs font-bold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                filterMode === "month" ? "bg-brand text-white" : "text-ink-muted hover:text-ink"
              }`}
            >
              {t("communicationMonth")}
            </button>
          </div>
        </div>

        <form
          className="flex flex-wrap items-end gap-2.5"
          onSubmit={(event) => {
            event.preventDefault();
            void loadUsage();
          }}
        >
          {filterMode === "dateRange" ? (
            <>
              <label className="grid min-w-[150px] flex-1 gap-1 text-[11px] font-extrabold text-ink-muted">
                {t("fromDate")}
                <span className="flex min-h-11 items-center gap-2 rounded-lg border border-border bg-white px-3 focus-within:border-brand focus-within:shadow-[0_0_0_3px_rgba(237,28,36,.12)]">
                  <CalendarRange size={15} className="text-ink-subtle" aria-hidden="true" />
                  <input
                    aria-label={t("fromDate")}
                    name="communication-from-date"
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
                    name="communication-to-date"
                    autoComplete="off"
                    type="date"
                    value={toDate}
                    min={fromDate}
                    onChange={(event) => setToDate(event.target.value)}
                    className="min-w-0 flex-1 border-0 bg-transparent text-xs text-ink outline-none"
                  />
                </span>
              </label>
            </>
          ) : (
            <label className="grid min-w-[180px] flex-1 gap-1 text-[11px] font-extrabold text-ink-muted">
              {t("selectMonth")}
              <span className="flex min-h-11 items-center gap-2 rounded-lg border border-border bg-white px-3 focus-within:border-brand focus-within:shadow-[0_0_0_3px_rgba(237,28,36,.12)]">
                <CalendarRange size={15} className="text-ink-subtle" aria-hidden="true" />
                <input
                  aria-label={t("selectMonth")}
                  name="communication-month"
                  autoComplete="off"
                  type="month"
                  value={month}
                  onChange={(event) => setMonth(event.target.value)}
                  className="min-w-0 flex-1 border-0 bg-transparent text-xs text-ink outline-none"
                />
              </span>
            </label>
          )}

          <button
            type="submit"
            disabled={loading || (filterMode === "dateRange" ? !fromDate || !toDate : !month)}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-brand bg-brand px-4 text-xs font-extrabold text-white transition-colors hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
          >
            <RefreshCw size={15} aria-hidden="true" />
            {loading ? t("refreshing") : t("runCommunicationReport")}
          </button>
        </form>
      </div>

      {error && (
        <div
          className="m-4 flex items-start gap-2 rounded-lg border border-error/20 bg-error-soft px-3.5 py-3 text-xs text-error-text"
          role="alert"
        >
          <CircleAlert size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-3">
        {metrics.map((metric) => {
          const Icon = metric.icon;
          return (
            <article
              key={metric.label}
              className="flex min-h-[108px] flex-col justify-between rounded-xl border border-border bg-surface-subtle p-4"
            >
              <div className="flex items-center justify-between">
                <span className="block text-[11px] font-bold text-ink-muted">{metric.label}</span>
                <Icon size={18} className="text-ink-subtle" aria-hidden="true" />
              </div>
              <strong
                className={`mt-2 block font-display text-2xl font-extrabold leading-none tabular-nums ${metric.tone}`}
              >
                {loading || metric.value === undefined ? "—" : formatNumber(metric.value)}
              </strong>
            </article>
          );
        })}
      </div>

      <p className="m-0 border-t border-border px-5 py-3.5 text-[11px] leading-relaxed text-ink-muted">
        {t("successfulDeliveriesOnly")}
      </p>
    </section>
  );
}
