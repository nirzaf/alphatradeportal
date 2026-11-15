import { queryPage, useOperationalQuery, useQueryDraft } from "@/hooks/useOperationalQuery";
import type { SubmitEvent } from "react";
import { CircleAlert, MailCheck, RefreshCw, Search } from "lucide-react";
import { Pagination, useLanguage } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { useSuperAdminMailTransactions } from "@/hooks/useSuperAdminData";

const eventTypes = [
  "email.queued",
  "email.sent",
  "email.delivery_delayed",
  "email.delivered",
  "email.bounced",
  "email.rejected",
  "email.rendering_failure",
  "email.complained",
  "email.failed",
  "email.cancelled",
  "email.suppressed",
  "email.opened",
  "email.clicked",
] as const;

function eventLabel(value: string) {
  return value
    .replace("email.", "")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function detailSummary(details: Record<string, unknown> | null) {
  if (!details) return "—";
  for (const key of ["reason", "message", "subType", "url", "platform", "type"]) {
    const value = details[key];
    if (typeof value === "string" && value) return value;
  }
  return "—";
}

function formatTimestamp(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export default function MailTransactionsPanel() {
  const { t, formatNumber } = useLanguage();
  const [route, updateRoute] = useOperationalQuery("mail", { Page: "1", Event: "", Search: "" });
  const page = queryPage(route.Page);
  const eventType = eventTypes.includes(route.Event as (typeof eventTypes)[number])
    ? route.Event
    : "";
  const appliedSearch = route.Search;
  const [search, setSearch] = useQueryDraft(appliedSearch);
  const setPage = (value: number) => updateRoute({ Page: String(value) });
  const transactionsQuery = useSuperAdminMailTransactions({
    page,
    limit: 25,
    event_type: eventType,
    search: appliedSearch,
    date_from: "",
    date_to: "",
  });
  const request =
    transactionsQuery.error instanceof RequestError ? transactionsQuery.error : undefined;
  const denied = request?.status === 401 || request?.status === 403;
  const transactions = denied ? undefined : transactionsQuery.data;
  const loading = transactionsQuery.isFetching;
  const error = transactionsQuery.error
    ? [
        denied
          ? "Access is unavailable."
          : request?.status === 422
            ? "Review the search and event filter."
            : "Could not load mail transactions.",
        transactions ? "Showing the last loaded information." : "",
        request?.requestId ? t("readFailureReference", { requestId: request.requestId }) : "",
      ]
        .filter(Boolean)
        .join(" ")
    : "";
  const items = transactions?.items ?? [];
  const eventCounts = transactions?.eventCounts;
  const load = () => void transactionsQuery.refetch();

  function applySearch(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = search.trim();
    if (page === 1 && normalized === appliedSearch) void transactionsQuery.refetch();
    else updateRoute({ Search: normalized, Page: "1" });
  }

  const importantCounts = [
    "email.delivered",
    "email.opened",
    "email.clicked",
    "email.bounced",
    "email.failed",
  ];

  return (
    <section
      className="mt-4 overflow-hidden rounded-xl border border-border bg-white shadow-sm"
      aria-labelledby="mail-transactions-title"
    >
      <header className="flex flex-col gap-3 border-b border-border p-5 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2 text-brand-dark">
            <MailCheck size={18} aria-hidden="true" />
            <span className="text-[11px] font-extrabold uppercase tracking-[0.14em]">
              {t("mailTransactionsKicker")}
            </span>
          </div>
          <h2 id="mail-transactions-title" className="m-0 font-display text-lg font-extrabold">
            {t("mailTransactionsTitle")}
          </h2>
          <p className="m-0 mt-1 max-w-2xl text-xs leading-relaxed text-ink-muted">
            {t("mailTransactionsDescription")}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-white px-4 text-xs font-extrabold hover:border-brand disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          <RefreshCw size={15} aria-hidden="true" />
          {t("refresh")}
        </button>
      </header>

      <div className="grid grid-cols-2 gap-2 border-b border-border bg-surface-subtle p-4 sm:grid-cols-5">
        {importantCounts.map((type) => (
          <article key={type} className="rounded-lg border border-border bg-white p-3">
            <span className="block text-[10px] font-bold text-ink-muted">{eventLabel(type)}</span>
            <strong className="mt-1 block text-xl tabular-nums">
              {eventCounts ? formatNumber(eventCounts[type] ?? 0) : "—"}
            </strong>
          </article>
        ))}
      </div>

      <form
        className="flex flex-wrap items-center gap-2.5 border-b border-border p-4"
        onSubmit={applySearch}
      >
        <label className="sr-only" htmlFor="mail-transaction-search">
          {t("searchMailTransactions")}
        </label>
        <div className="flex min-h-11 min-w-[240px] flex-1 items-center gap-2 rounded-lg border border-border px-3 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/20">
          <Search size={15} aria-hidden="true" className="text-ink-subtle" />
          <input
            id="mail-transaction-search"
            name="mail-transaction-search"
            autoComplete="off"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("searchMailTransactions")}
            className="min-w-0 flex-1 border-0 bg-transparent text-xs outline-none"
          />
        </div>
        <label className="sr-only" htmlFor="mail-event-filter">
          {t("mailEventType")}
        </label>
        <select
          id="mail-event-filter"
          name="mail-event-filter"
          autoComplete="off"
          value={eventType}
          onChange={(event) => {
            updateRoute({ Event: event.target.value, Page: "1" });
          }}
          className="min-h-11 rounded-lg border border-border bg-white px-3 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
        >
          <option value="">{t("allMailEvents")}</option>
          {eventTypes.map((type) => (
            <option key={type} value={type}>
              {eventLabel(type)}
            </option>
          ))}
        </select>
        <button
          type="submit"
          className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-brand px-4 text-xs font-extrabold text-white hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
        >
          <Search size={15} aria-hidden="true" />
          {t("search")}
        </button>
      </form>

      {error && (
        <div
          role="alert"
          className="m-4 flex items-start gap-2 rounded-lg border border-error/20 bg-error-soft p-3 text-xs text-error-text"
        >
          <CircleAlert size={15} aria-hidden="true" />
          {error}
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] border-collapse text-left text-xs">
          <thead className="bg-surface-subtle text-[10px] uppercase tracking-wide text-ink-muted">
            <tr>
              <th className="px-4 py-3">{t("occurredAt")}</th>
              <th className="px-4 py-3">{t("mailEventType")}</th>
              <th className="px-4 py-3">{t("recipient")}</th>
              <th className="px-4 py-3">{t("subject")}</th>
              <th className="px-4 py-3">{t("mailTemplate")}</th>
              <th className="px-4 py-3">{t("details")}</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id} className="border-t border-border align-top">
                <td className="whitespace-nowrap px-4 py-3 text-ink-muted">
                  {formatTimestamp(item.occurredAt)}
                </td>
                <td className="px-4 py-3">
                  <span className="inline-flex rounded-full bg-surface-muted px-2 py-1 font-bold text-ink">
                    {eventLabel(item.eventType)}
                  </span>
                </td>
                <td className="max-w-[220px] break-all px-4 py-3">
                  {item.recipient || "—"}
                  {item.recipientCount > 1 ? ` +${item.recipientCount - 1}` : ""}
                </td>
                <td className="max-w-[280px] px-4 py-3">
                  <span className="line-clamp-2">{item.subject || "—"}</span>
                  <small className="mt-1 block font-mono text-[9px] text-ink-subtle">
                    {item.providerEmailId}
                  </small>
                </td>
                <td className="px-4 py-3 text-ink-muted">{item.template || "—"}</td>
                <td className="max-w-[260px] break-words px-4 py-3 text-ink-muted">
                  {detailSummary(item.details)}
                  {item.correlationId && (
                    <small className="mt-1 block break-all font-mono text-[9px] text-ink-subtle">
                      {item.correlationId}
                    </small>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && items.length === 0 && !error && (
          <p className="m-0 p-8 text-center text-xs text-ink-muted">{t("noMailTransactions")}</p>
        )}
        {loading && (
          <p className="m-0 p-8 text-center text-xs font-bold text-ink-muted" role="status">
            {t("loading")}
          </p>
        )}
      </div>
      <div className="border-t border-border p-4">
        {transactions && (
          <Pagination
            page={page}
            pageSize={25}
            totalCount={transactions.totalCount}
            onPageChange={setPage}
            disabled={loading}
          />
        )}
      </div>
    </section>
  );
}
