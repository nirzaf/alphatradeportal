import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CalendarRange, CircleAlert, RefreshCw, ServerCog } from "lucide-react";
import { RequestError } from "@alphatrade/shared/api";
import { useOperationalQuery, useQueryDraft } from "@/hooks/useOperationalQuery";
import { useSuperAdminCockpit } from "@/hooks/useSuperAdminData";
import CockpitAttentionPanel from "./CockpitAttentionPanel";
import CockpitBusinessPanel, { CockpitBuyerDetailPanel } from "./CockpitBusinessPanel";
import CockpitOperationsPanel, { CockpitQueueDetail } from "./CockpitOperationsPanel";
import CockpitRecentActivity from "./CockpitRecentActivity";
import CockpitSecurityPanel from "./CockpitSecurityPanel";
import CockpitHealthPanel, { cockpitHealthStatus } from "./CockpitHealthPanel";
import CockpitOrdersPanel from "./CockpitOrdersPanel";
import CockpitInventoryPanel from "./CockpitInventoryPanel";
import CockpitCommunicationsPanel from "./CockpitCommunicationsPanel";
import type { CockpitDestination, CockpitQueueKey } from "./navigation";

type Preset = "today" | "last7" | "last30" | "thisMonth" | "custom" | "month";
type PeriodValues = { Preset: Preset; From: string; To: string; Month: string };
const presetLabels: Record<Preset, string> = {
  today: "Today",
  last7: "Last 7 days",
  last30: "Last 30 days",
  thisMonth: "This month",
  custom: "Custom dates",
  month: "Choose month",
};
const validPresets = Object.keys(presetLabels) as Preset[];
const validQueues: CockpitQueueKey[] = [
  "email",
  "sms",
  "imageEnhancement",
  "mediaProcessing",
  "productUpload",
];
const stepUpCodes = new Set([
  "SUPER_ADMIN_STEP_UP_REQUIRED",
  "SUPER_ADMIN_ELEVATION_EXPIRED",
  "SUPER_ADMIN_ELEVATION_REQUIRED",
]);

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
  if (preset === "last7" || preset === "last30") {
    const start = new Date(now);
    start.setUTCDate(start.getUTCDate() - (preset === "last7" ? 6 : 29));
    return { date_from: inputDate(start), date_to: today };
  }
  if (preset === "thisMonth") return { month: monthValue(now) };
  if (preset === "month") return { month };
  return { date_from: from, date_to: to };
}
function formatDateUtc(value: string) {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}
function formatDateTimeUtc(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unavailable";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  }).format(date);
}
function errorDetails(error: unknown) {
  if (error instanceof RequestError)
    return { status: error.status, code: error.code, requestId: error.requestId };
  return { status: 0, code: null, requestId: null };
}

export default function CockpitOverview({
  onNavigate,
  onStepUpRequired,
}: {
  onNavigate: (destination: CockpitDestination, href: string) => void;
  onStepUpRequired: () => void;
}) {
  const initial = useMemo(defaults, []);
  const [route, updateRoute] = useOperationalQuery("cockpit", {
    Preset: "thisMonth",
    From: initial.from,
    To: initial.to,
    Month: initial.month,
    Queue: "",
  });
  const appliedPreset: Preset = validPresets.includes(route.Preset as Preset)
    ? (route.Preset as Preset)
    : "thisMonth";
  const appliedPeriod: PeriodValues = {
    Preset: appliedPreset,
    From: route.From,
    To: route.To,
    Month: route.Month,
  };
  const [draft, setDraft] = useQueryDraft(appliedPeriod);
  const [periodError, setPeriodError] = useState("");
  const [queueFocusPending, setQueueFocusPending] = useState(false);
  const stepUpErrorHandled = useRef<unknown>(null);
  const refreshButtonRef = useRef<HTMLButtonElement>(null);
  const restoreRefreshFocus = useRef(false);
  const appliedFilters = filterFor(appliedPreset, route.From, route.To, route.Month);
  const summaryQuery = useSuperAdminCockpit(appliedFilters);
  const details = errorDetails(summaryQuery.error);
  const requiresStepUp = details.status === 403 && stepUpCodes.has(details.code ?? "");
  const accessDenied = details.status === 401 || details.status === 403;
  const summary = accessDenied ? null : (summaryQuery.data ?? null);
  const selectedQueue = validQueues.includes(route.Queue as CockpitQueueKey)
    ? (route.Queue as CockpitQueueKey)
    : null;
  const draftUnapplied =
    draft.Preset !== appliedPeriod.Preset ||
    draft.From !== appliedPeriod.From ||
    draft.To !== appliedPeriod.To ||
    draft.Month !== appliedPeriod.Month;
  const loadingWithoutData = !summary && summaryQuery.isFetching && !summaryQuery.error;

  useEffect(() => {
    if (summaryQuery.isFetching && restoreRefreshFocus.current) {
      refreshButtonRef.current?.focus({ preventScroll: true });
    } else if (!summaryQuery.isFetching) {
      restoreRefreshFocus.current = false;
    }
  }, [summaryQuery.isFetching]);

  useEffect(() => {
    const updates: Partial<typeof route> = {};
    if (!validPresets.includes(route.Preset as Preset)) updates.Preset = "thisMonth";
    if (route.Queue && !validQueues.includes(route.Queue as CockpitQueueKey)) updates.Queue = "";
    if (Object.keys(updates).length > 0) updateRoute(updates, true);
  }, [route, updateRoute]);

  useEffect(() => {
    if (!requiresStepUp || stepUpErrorHandled.current === summaryQuery.error) return;
    stepUpErrorHandled.current = summaryQuery.error;
    onStepUpRequired();
  }, [onStepUpRequired, requiresStepUp, summaryQuery.error]);

  const onQueueFocusComplete = useCallback(() => setQueueFocusPending(false), []);

  function selectPreset(next: Preset) {
    setPeriodError("");
    if (next === "custom" || next === "month") {
      setDraft((current) => ({ ...current, Preset: next }));
      return;
    }
    const filters = filterFor(next, draft.From, draft.To, draft.Month);
    updateRoute({
      Preset: next,
      From: filters.date_from ?? route.From,
      To: filters.date_to ?? route.To,
      Month: filters.month ?? route.Month,
    });
  }

  function applyDraft() {
    if (draft.Preset === "custom") {
      if (!draft.From || !draft.To) {
        setPeriodError("Choose both a start date and an end date.");
        return;
      }
      const from = new Date(`${draft.From}T00:00:00Z`);
      const to = new Date(`${draft.To}T00:00:00Z`);
      if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to < from) {
        setPeriodError("The end date must be on or after the start date.");
        return;
      }
      if ((to.getTime() - from.getTime()) / 86_400_000 + 1 > 366) {
        setPeriodError("Choose a date range of 366 days or less.");
        return;
      }
    }
    if (draft.Preset === "month") {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(draft.Month)) {
        setPeriodError("Choose a valid month.");
        return;
      }
      if (draft.Month > monthValue(new Date())) {
        setPeriodError("A future month cannot be selected.");
        return;
      }
    }
    setPeriodError("");
    updateRoute({ ...draft });
  }

  function navigate(destination: CockpitDestination, href: string) {
    if (destination.kind === "queue") {
      setQueueFocusPending(true);
      updateRoute({ Queue: destination.queue });
      return;
    }
    onNavigate(destination, href);
  }

  function closeQueue() {
    if (selectedQueue) document.getElementById(`cockpit-queue-${selectedQueue}`)?.focus();
    updateRoute({ Queue: "" });
  }

  async function refresh() {
    if (summaryQuery.isFetching) return;
    restoreRefreshFocus.current = document.activeElement === refreshButtonRef.current;
    await summaryQuery.refetch();
  }

  return (
    <div className="min-w-0 space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="m-0 text-[11px] font-extrabold uppercase tracking-[0.14em] text-brand-dark">
            Super Admin workspace
          </p>
          <h1 className="m-0 mt-1 font-display text-[clamp(1.75rem,3vw,2rem)] font-extrabold leading-tight tracking-[-0.03em] text-ink">
            Overview
          </h1>
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
          {summary && (
            <span
              className={`inline-flex min-h-10 items-center gap-2 rounded-full border px-3 text-xs font-extrabold capitalize ${cockpitHealthStatus(summary.health) === "critical" ? "border-error-soft bg-error-soft text-error-text" : cockpitHealthStatus(summary.health) === "degraded" ? "border-warning-soft bg-warning-soft text-warning-text" : cockpitHealthStatus(summary.health) === "healthy" ? "border-success-soft bg-success-soft text-success-text" : "border-border bg-surface-subtle text-ink-muted"}`}
            >
              <ServerCog size={15} aria-hidden="true" />
              Services &amp; queues: {cockpitHealthStatus(summary.health)}
            </span>
          )}
          <button
            type="button"
            ref={refreshButtonRef}
            aria-disabled={summaryQuery.isFetching}
            onClick={() => void refresh()}
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-white px-3 text-xs font-extrabold text-ink hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand aria-disabled:cursor-wait"
          >
            <RefreshCw
              size={15}
              aria-hidden="true"
              className={summaryQuery.isFetching ? "animate-spin" : ""}
            />
            {summaryQuery.isFetching ? "Refreshing…" : "Refresh overview"}
          </button>
        </div>
      </header>

      {summary && (
        <p className="m-0 -mt-3 text-xs text-ink-muted" aria-live="polite">
          Updated {formatDateTimeUtc(summary.generatedAt)}
          {summaryQuery.isFetching && <span className="ml-2 font-bold text-ink">Refreshing…</span>}
        </p>
      )}

      {requiresStepUp && (
        <div
          className="rounded-xl border border-warning-soft bg-warning-soft p-4 text-sm text-warning-text"
          role="alert"
        >
          Your elevated session needs verification. Complete the existing step-up prompt to view
          this overview.
        </div>
      )}
      {accessDenied && !requiresStepUp && (
        <div
          className="rounded-xl border border-error-soft bg-error-soft p-4 text-sm text-error-text"
          role="alert"
        >
          Access to the Super Admin overview is unavailable. Sign in again or contact an
          administrator.
        </div>
      )}
      {periodError && (
        <div
          className="rounded-xl border border-warning-soft bg-warning-soft p-3 text-sm text-warning-text"
          role="alert"
        >
          {periodError}
        </div>
      )}
      {summaryQuery.error && !accessDenied && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-error-soft bg-error-soft p-4 text-sm text-error-text"
          role="alert"
        >
          <div className="flex min-w-0 items-start gap-2">
            <CircleAlert size={17} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>
              {summary
                ? `Refresh failed. Showing the last successful summary from ${formatDateTimeUtc(summary.generatedAt)}.`
                : details.status === 422
                  ? "The reporting period was not accepted. Choose a valid period and retry."
                  : "The overview could not be loaded. Retry the read to try again."}
              {details.requestId ? ` Reference: ${details.requestId}` : ""}
            </span>
          </div>
          <button
            type="button"
            aria-disabled={summaryQuery.isFetching}
            onClick={() => void refresh()}
            className="min-h-11 rounded-lg border border-error-text/30 px-3 text-xs font-extrabold hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-error-text"
          >
            Retry
          </button>
        </div>
      )}

      {loadingWithoutData && (
        <div className="grid gap-3" role="status" aria-live="polite" aria-busy="true">
          <span className="sr-only">Loading the selected reporting period.</span>
          <div className="h-24 animate-pulse rounded-xl border border-border bg-white" />
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="h-56 animate-pulse rounded-xl border border-border bg-white" />
            <div className="h-56 animate-pulse rounded-xl border border-border bg-white" />
          </div>
        </div>
      )}
      {summary && (
        <>
          <div className="grid min-w-0 gap-4 min-[1040px]:grid-cols-[7fr_5fr]">
            <CockpitAttentionPanel summary={summary} onNavigate={navigate} />
            <CockpitOperationsPanel summary={summary} onNavigate={navigate} />
          </div>
          {selectedQueue && (
            <CockpitQueueDetail
              summary={summary}
              queue={selectedQueue}
              focus={queueFocusPending}
              onFocusComplete={onQueueFocusComplete}
              onClose={closeQueue}
            />
          )}
        </>
      )}

      <section
        aria-labelledby="cockpit-period-title"
        className="rounded-xl border border-border bg-white p-4 shadow-sm"
      >
        <div className="flex flex-wrap items-end gap-3">
          <div className="grid min-w-[190px] flex-1 gap-1.5">
            <label
              htmlFor="cockpit-period-select"
              id="cockpit-period-title"
              className="flex items-center gap-2 text-sm font-extrabold text-ink"
            >
              <CalendarRange size={16} aria-hidden="true" /> Reporting period
            </label>
            <select
              id="cockpit-period-select"
              name="cockpit-period"
              value={draft.Preset}
              onChange={(event) => selectPreset(event.target.value as Preset)}
              className="min-h-11 w-full rounded-lg border border-border bg-white px-3 text-sm font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              {validPresets.map((preset) => (
                <option key={preset} value={preset}>
                  {presetLabels[preset]}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-0 flex-1 text-xs leading-5 text-ink-muted">
            {summary ? (
              <p className="m-0">
                Showing {formatDateUtc(summary.period.dateFrom)} –{" "}
                {formatDateUtc(summary.period.dateTo)} UTC
              </p>
            ) : (
              <p className="m-0">Loading the applied reporting period.</p>
            )}
            {draftUnapplied && (
              <p className="m-0 font-bold text-warning-text">Draft selection not applied.</p>
            )}
          </div>
          {draft.Preset === "custom" && (
            <>
              <label className="grid gap-1 text-xs font-bold text-ink-muted">
                Start date · UTC
                <input
                  name="cockpit-from-date"
                  autoComplete="off"
                  type="date"
                  value={draft.From}
                  onChange={(event) => {
                    setPeriodError("");
                    setDraft((current) => ({ ...current, From: event.target.value }));
                  }}
                  className="min-h-11 rounded-lg border border-border px-3 text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                />
              </label>
              <label className="grid gap-1 text-xs font-bold text-ink-muted">
                End date · UTC
                <input
                  name="cockpit-to-date"
                  autoComplete="off"
                  type="date"
                  value={draft.To}
                  onChange={(event) => {
                    setPeriodError("");
                    setDraft((current) => ({ ...current, To: event.target.value }));
                  }}
                  className="min-h-11 rounded-lg border border-border px-3 text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                />
              </label>
            </>
          )}
          {draft.Preset === "month" && (
            <label className="grid gap-1 text-xs font-bold text-ink-muted">
              Reporting month · UTC
              <input
                name="cockpit-month"
                autoComplete="off"
                type="month"
                value={draft.Month}
                onChange={(event) => {
                  setPeriodError("");
                  setDraft((current) => ({ ...current, Month: event.target.value }));
                }}
                className="min-h-11 rounded-lg border border-border px-3 text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              />
            </label>
          )}
          {(draft.Preset === "custom" || draft.Preset === "month") && (
            <button
              type="button"
              onClick={applyDraft}
              className="min-h-11 rounded-lg bg-brand-btn px-4 text-sm font-extrabold text-white hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
            >
              Apply period
            </button>
          )}
        </div>
      </section>

      {summary && (
        <>
          <CockpitBusinessPanel summary={summary} onNavigate={navigate} />

          <section className="grid gap-2" aria-label="Supporting reporting detail">
            <Disclosure
              title="Buyers"
              summary={`${summary.buyers.total.toLocaleString("en-LK")} current accounts · ${summary.buyers.withoutRecentOrder.toLocaleString("en-LK")} active buyers without an order in the selected period`}
            >
              <CockpitBuyerDetailPanel summary={summary} onNavigate={navigate} />
            </Disclosure>
            <Disclosure
              title="Order details"
              summary={`${summary.orders.total.toLocaleString("en-LK")} retained orders · ${summary.orders.createdToday.toLocaleString("en-LK")} created today UTC`}
            >
              <CockpitOrdersPanel summary={summary} onNavigate={navigate} />
            </Disclosure>
            <Disclosure
              title="Inventory"
              summary={`${summary.catalog.activeProducts.toLocaleString("en-LK")} active products · ${summary.catalog.inventoryEnabled ? "stock tracking enabled" : "inventory tracking disabled"}`}
            >
              <CockpitInventoryPanel summary={summary} onNavigate={navigate} />
            </Disclosure>
            <Disclosure
              title="Communications"
              summary={`${summary.operations.communications.totalSent.toLocaleString("en-LK")} provider-accepted communications in the selected period`}
            >
              <CockpitCommunicationsPanel summary={summary} onNavigate={navigate} />
            </Disclosure>
            <Disclosure
              title="Security"
              summary={`${summary.security.activeSessions.toLocaleString("en-LK")} active sessions now · ${summary.security.privilegedActions.toLocaleString("en-LK")} Super Admin audit events in the selected period`}
            >
              <CockpitSecurityPanel summary={summary} onNavigate={navigate} />
            </Disclosure>
          </section>

          <details className="group rounded-xl border border-border bg-white p-4 shadow-sm">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 font-bold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand [&::-webkit-details-marker]:hidden">
              <span>Service checks and log sample</span>
              <span aria-hidden="true" className="text-brand-dark group-open:rotate-90">
                ›
              </span>
            </summary>
            <div className="border-t border-border pt-4">
              <CockpitHealthPanel summary={summary} onNavigate={navigate} />
            </div>
          </details>

          <CockpitRecentActivity summary={summary} onNavigate={navigate} />
        </>
      )}
    </div>
  );
}

function Disclosure({
  title,
  summary,
  children,
}: {
  title: string;
  summary: string;
  children: ReactNode;
}) {
  const id = title.toLowerCase().replaceAll(" ", "-");
  return (
    <details className="group rounded-xl border border-border bg-white shadow-sm">
      <summary
        id={`cockpit-disclosure-${id}`}
        className="flex min-h-[60px] cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand [&::-webkit-details-marker]:hidden"
      >
        <span className="min-w-0">
          <span className="block text-sm font-extrabold text-ink">{title}</span>
          <span className="mt-1 block text-xs leading-5 text-ink-muted">{summary}</span>
        </span>
        <span aria-hidden="true" className="shrink-0 text-lg text-brand-dark group-open:rotate-90">
          ›
        </span>
      </summary>
      <div className="border-t border-border p-4">{children}</div>
    </details>
  );
}
