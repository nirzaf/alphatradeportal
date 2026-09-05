import { useEffect, useMemo } from "react";
import { useOperationalQuery, useQueryDraft } from "@/hooks/useOperationalQuery";
import { CalendarRange, CheckCircle2, CircleAlert, RefreshCw } from "lucide-react";
import { useLanguage } from "@alphatrade/shared";
import { useSuperAdminCockpit } from "@/hooks/useSuperAdminData";
import CockpitAttentionPanel from "./CockpitAttentionPanel";
import CockpitBusinessPanel from "./CockpitBusinessPanel";
import CockpitOperationsPanel from "./CockpitOperationsPanel";
import CockpitRecentActivity from "./CockpitRecentActivity";
import CockpitSecurityPanel from "./CockpitSecurityPanel";
import CockpitHealthPanel from "./CockpitHealthPanel";
import CockpitOrdersPanel from "./CockpitOrdersPanel";
import CockpitInventoryPanel from "./CockpitInventoryPanel";
import CockpitCommunicationsPanel from "./CockpitCommunicationsPanel";

type Preset = "today" | "last7" | "last30" | "thisMonth" | "custom" | "month";
function inputDate(date: Date) {
  return date.toISOString().slice(0, 10);
}
function monthValue(date: Date) {
  return date.toISOString().slice(0, 7);
}
function defaults() {
  const now = new Date();
  return {
    from: inputDate(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))),
    to: inputDate(now),
    month: monthValue(now),
  };
}
function filterFor(preset: Preset, from: string, to: string, month: string) {
  const now = new Date();
  const today = inputDate(now);
  if (preset === "today") return { date_from: today, date_to: today };
  if (preset === "last7") {
    const start = new Date(now);
    start.setUTCDate(start.getUTCDate() - 6);
    return { date_from: inputDate(start), date_to: today };
  }
  if (preset === "last30") {
    const start = new Date(now);
    start.setUTCDate(start.getUTCDate() - 29);
    return { date_from: inputDate(start), date_to: today };
  }
  if (preset === "thisMonth") return { month: monthValue(now) };
  if (preset === "month") return { month };
  return { date_from: from, date_to: to };
}

export default function CockpitOverview({
  onNavigate,
  refreshKey = 0,
}: {
  onNavigate: (section: string) => void;
  refreshKey?: number;
}) {
  const { t, formatDate } = useLanguage();
  const initial = useMemo(defaults, []);
  const [route, updateRoute] = useOperationalQuery("cockpit", {
    Preset: "thisMonth",
    From: initial.from,
    To: initial.to,
    Month: initial.month,
  });
  const appliedPreset: Preset = [
    "today",
    "last7",
    "last30",
    "thisMonth",
    "custom",
    "month",
  ].includes(route.Preset)
    ? (route.Preset as Preset)
    : "thisMonth";
  const [draft, setDraft] = useQueryDraft({ ...route, Preset: appliedPreset });
  const { Preset: preset, From: from, To: to, Month: month } = draft;
  const setPreset = (Preset: Preset) => setDraft((current) => ({ ...current, Preset }));
  const setFrom = (From: string) => setDraft((current) => ({ ...current, From }));
  const setTo = (To: string) => setDraft((current) => ({ ...current, To }));
  const setMonth = (Month: string) => setDraft((current) => ({ ...current, Month }));
  const appliedFilters = filterFor(appliedPreset, route.From, route.To, route.Month);
  const summaryQuery = useSuperAdminCockpit(appliedFilters);
  const { refetch: refetchSummary } = summaryQuery;
  const summary = summaryQuery.data ?? null;
  const loading = summaryQuery.isFetching;
  const error = summaryQuery.error instanceof Error ? summaryQuery.error.message : "";

  function load() {
    void refetchSummary();
  }
  function selectPreset(next: Preset) {
    if (next === "custom" || next === "month") setPreset(next);
    else {
      const filters = filterFor(next, from, to, month);
      updateRoute({
        Preset: next,
        From: filters.date_from ?? initial.from,
        To: filters.date_to ?? initial.to,
        Month: filters.month ?? month,
      });
    }
  }
  function loadFor(next: Preset) {
    updateRoute({ ...draft, Preset: next });
  }
  useEffect(() => {
    if (refreshKey > 0) void refetchSummary();
  }, [refreshKey, refetchSummary]);
  const presetLabels: Array<[Preset, string]> = [
    ["today", t("cockpitToday")],
    ["last7", t("cockpitLast7")],
    ["last30", t("cockpitLast30")],
    ["thisMonth", t("cockpitThisMonth")],
    ["custom", t("cockpitCustom")],
    ["month", t("cockpitMonth")],
  ];
  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-border bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex min-h-11 items-center gap-2 text-xs font-extrabold text-ink-muted">
            <CalendarRange size={16} aria-hidden="true" />
            {t("cockpitPeriod")}
          </div>
          {presetLabels.map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={preset === key}
              onClick={() => selectPreset(key)}
              className={`min-h-11 rounded-lg px-3 text-xs font-extrabold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${preset === key ? "bg-brand text-white" : "border border-border text-ink hover:border-brand"}`}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => void load()}
            className="ml-auto inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-xs font-extrabold hover:border-brand cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
          >
            <RefreshCw size={15} aria-hidden="true" />
            {t("refreshData")}
          </button>
        </div>
        {(preset === "custom" ||
          preset === "today" ||
          preset === "last7" ||
          preset === "last30") && (
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="grid gap-1 text-[11px] font-bold text-ink-muted">
              {t("fromDate")}
              <input
                name="cockpit-from-date"
                autoComplete="off"
                type="date"
                value={from}
                onChange={(event) => {
                  setFrom(event.target.value);
                  setPreset("custom");
                }}
                className="min-h-11 rounded-lg border border-border px-3 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              />
            </label>
            <label className="grid gap-1 text-[11px] font-bold text-ink-muted">
              {t("toDate")}
              <input
                name="cockpit-to-date"
                autoComplete="off"
                type="date"
                value={to}
                onChange={(event) => {
                  setTo(event.target.value);
                  setPreset("custom");
                }}
                className="min-h-11 rounded-lg border border-border px-3 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              />
            </label>
            {preset === "custom" && (
              <button
                type="button"
                onClick={() => void loadFor("custom")}
                className="min-h-11 rounded-lg border border-brand px-3 text-xs font-extrabold text-brand-dark cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                {t("applyPeriod")}
              </button>
            )}
          </div>
        )}
        {(preset === "month" || preset === "thisMonth") && (
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <label className="grid max-w-[220px] gap-1 text-[11px] font-bold text-ink-muted">
              {t("selectMonth")}
              <input
                name="cockpit-month"
                autoComplete="off"
                type="month"
                value={month}
                onChange={(event) => {
                  setMonth(event.target.value);
                  setPreset("month");
                }}
                className="min-h-11 rounded-lg border border-border px-3 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              />
            </label>
            {preset === "month" && (
              <button
                type="button"
                onClick={() => void loadFor("month")}
                className="min-h-11 rounded-lg border border-brand px-3 text-xs font-extrabold text-brand-dark cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                {t("applyPeriod")}
              </button>
            )}
          </div>
        )}
      </section>
      {loading && (
        <div
          className="rounded-xl border border-border bg-white p-8 text-center text-sm text-ink-muted"
          role="status"
        >
          {t("loadingPortal")}
        </div>
      )}
      {error && (
        <div
          className="flex items-center gap-2 rounded-xl border border-error/20 bg-error-soft p-4 text-sm text-error-text"
          role="alert"
        >
          <CircleAlert size={17} aria-hidden="true" />
          {error}
        </div>
      )}
      {summary && !loading && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="grid gap-1">
              <p className="m-0 text-xs font-bold text-ink-muted">
                {formatDate(summary.period.dateFrom)} – {formatDate(summary.period.dateTo)}
              </p>
              <p className="m-0 text-[11px] text-ink-subtle">
                {t("lastUpdated")}:{" "}
                {new Intl.DateTimeFormat(undefined, {
                  dateStyle: "medium",
                  timeStyle: "short",
                }).format(new Date(summary.generatedAt))}
              </p>
            </div>
            <span
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-[11px] font-extrabold ${summary.health.status === "healthy" ? "bg-success-soft text-success-text" : "bg-warning-soft text-warning-text"}`}
            >
              <CheckCircle2 size={14} aria-hidden="true" />
              {t("cockpitSummaryReady")}
            </span>
          </div>
          <CockpitAttentionPanel summary={summary} onNavigate={onNavigate} />
          <CockpitBusinessPanel summary={summary} onNavigate={onNavigate} />
          <CockpitOrdersPanel summary={summary} onNavigate={onNavigate} />
          <CockpitInventoryPanel summary={summary} onNavigate={onNavigate} />
          <CockpitCommunicationsPanel summary={summary} onNavigate={onNavigate} />
          <CockpitOperationsPanel summary={summary} onNavigate={onNavigate} />
          <div className="grid gap-4 lg:grid-cols-2">
            <CockpitHealthPanel summary={summary} onNavigate={onNavigate} />
            <CockpitSecurityPanel summary={summary} onNavigate={onNavigate} />
          </div>
          <CockpitRecentActivity summary={summary} />
        </>
      )}
    </div>
  );
}
