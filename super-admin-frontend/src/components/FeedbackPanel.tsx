import { useEffect, useState } from "react";
import { ExternalLink, RefreshCw, Save } from "lucide-react";
import { Dialog, EmptyState, Pagination, ResponsiveTable, Select, StatusBadge, TextInput, useLanguage } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import * as api from "@/api/superAdmin";

type Props = { selectedFeedbackId: number | null; onSelectFeedback: (id: number | null) => void; onStepUpRequired: () => void };

const statusOptions: api.FeedbackStatus[] = ["new", "in_review", "resolved", "dismissed"];
const sourceOptions: api.FeedbackSource[] = ["buyer", "admin"];
const categoryOptions: api.FeedbackCategory[] = ["general", "bug", "feature_request", "support", "other"];

function parseStatus(value: string): api.FeedbackStatus | "" {
  switch (value) {
    case "new":
    case "in_review":
    case "resolved":
    case "dismissed":
      return value;
    default:
      return "";
  }
}

function parseSource(value: string): api.FeedbackSource | "" {
  switch (value) {
    case "buyer":
    case "admin":
      return value;
    default:
      return "";
  }
}

function parseCategory(value: string): api.FeedbackCategory | "" {
  switch (value) {
    case "general":
    case "bug":
    case "feature_request":
    case "support":
    case "other":
      return value;
    default:
      return "";
  }
}

export default function FeedbackPanel({ selectedFeedbackId, onSelectFeedback, onStepUpRequired }: Props) {
  const { t, formatDate } = useLanguage();
  const [items, setItems] = useState<api.FeedbackListItem[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<{ search: string; status: api.FeedbackStatus | ""; source_portal: api.FeedbackSource | ""; category: api.FeedbackCategory | ""; date_from: string; date_to: string }>({ search: "", status: "", source_portal: "", category: "", date_from: "", date_to: "" });
  const [detail, setDetail] = useState<api.FeedbackDetail | null>(null);
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function loadList() {
    setLoading(true); setError(""); setSuccess("");
    try {
      const response = await api.feedback({
        page,
        search: filters.search || undefined,
        status: filters.status || undefined,
        source_portal: filters.source_portal || undefined,
        category: filters.category || undefined,
        date_from: filters.date_from ? `${filters.date_from}T00:00:00Z` : undefined,
        date_to: filters.date_to ? `${filters.date_to}T23:59:59.999Z` : undefined,
      });
      setItems(response.items); setTotalCount(response.totalCount);
    } catch (cause) { setError(cause instanceof Error ? cause.message : t("unableLoad")); }
    finally { setLoading(false); }
  }

  useEffect(() => { void loadList(); }, [page, filters]);
  useEffect(() => {
    if (!selectedFeedbackId) { setDetail(null); return; }
    let active = true;
    api.feedbackDetail(selectedFeedbackId).then((value) => { if (active) { setDetail(value); setNotes(value.internalNotes ?? ""); } }).catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : t("unableLoad")); });
    return () => { active = false; };
  }, [selectedFeedbackId, t]);

  async function saveUpdate(body: { status?: api.FeedbackStatus; internalNotes?: string | null }) {
    if (!detail || saving) return;
    setSaving(true); setError(""); setSuccess("");
    try {
      const updated = await api.updateFeedback(detail.id, body);
      setDetail(updated); setNotes(updated.internalNotes ?? ""); await loadList(); setSuccess(t("feedbackUpdated"));
    } catch (cause) {
      if (cause instanceof RequestError && ["SUPER_ADMIN_STEP_UP_REQUIRED", "SUPER_ADMIN_ELEVATION_EXPIRED", "SUPER_ADMIN_ELEVATION_REQUIRED"].includes(cause.code || "")) onStepUpRequired();
      else setError(cause instanceof Error ? cause.message : t("unableSave"));
    } finally { setSaving(false); }
  }

  const categoryLabel = (value: api.FeedbackCategory) => ({ general: t("feedbackCategoryGeneral"), bug: t("feedbackCategoryBug"), feature_request: t("feedbackCategoryFeature"), support: t("feedbackCategorySupport"), other: t("feedbackCategoryOther") }[value]);
  const statusLabel = (value: api.FeedbackStatus) => ({ new: t("feedbackStatusNew"), in_review: t("feedbackStatusInReview"), resolved: t("feedbackStatusResolved"), dismissed: t("feedbackStatusDismissed") }[value]);
  const sourceLabel = (value: api.FeedbackSource) => value === "buyer" ? t("feedbackSourceBuyer") : t("feedbackSourceAdmin");

  return (
    <section className="space-y-5">
      <div className="rounded-xl border border-border bg-white p-4 shadow-sm">
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_180px_180px_180px_auto]">
          <TextInput label={t("search")} value={filters.search} name="feedback-search" autoComplete="off" placeholder={t("feedbackSearchPlaceholder")} onChange={(event) => { setPage(1); setFilters((current) => ({ ...current, search: event.target.value })); }} />
          <Select label={t("status")} value={filters.status} name="feedback-status" onChange={(event) => { setPage(1); setFilters((current) => ({ ...current, status: parseStatus(event.target.value) })); }}><option value="">{t("allStatuses")}</option>{statusOptions.map((value) => <option key={value} value={value}>{statusLabel(value)}</option>)}</Select>
          <Select label={t("feedbackSource")} value={filters.source_portal} name="feedback-source" onChange={(event) => { setPage(1); setFilters((current) => ({ ...current, source_portal: parseSource(event.target.value) })); }}><option value="">{t("allSources")}</option>{sourceOptions.map((value) => <option key={value} value={value}>{sourceLabel(value)}</option>)}</Select>
          <Select label={t("feedbackCategory")} value={filters.category} name="feedback-category" onChange={(event) => { setPage(1); setFilters((current) => ({ ...current, category: parseCategory(event.target.value) })); }}><option value="">{t("allCategories")}</option>{categoryOptions.map((value) => <option key={value} value={value}>{categoryLabel(value)}</option>)}</Select>
          <TextInput label={t("feedbackDateFrom")} type="date" value={filters.date_from} name="feedback-date-from" autoComplete="off" onChange={(event) => { setPage(1); setFilters((current) => ({ ...current, date_from: event.target.value })); }} />
          <TextInput label={t("feedbackDateTo")} type="date" value={filters.date_to} name="feedback-date-to" autoComplete="off" onChange={(event) => { setPage(1); setFilters((current) => ({ ...current, date_to: event.target.value })); }} />
          <button type="button" className="mt-auto inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border bg-white px-4 text-xs font-bold text-ink hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand" onClick={() => void loadList()}><RefreshCw size={15} aria-hidden="true" />{t("refreshData")}</button>
        </div>
      </div>
      {error && <p className="rounded-xl border border-error/20 bg-error-soft px-4 py-3 text-xs font-semibold text-error-text" role="alert">{error}</p>}
      {success && <p className="rounded-xl border border-success/20 bg-success-soft px-4 py-3 text-xs font-semibold text-success-text" role="status">{success}</p>}
      <section className="overflow-hidden rounded-xl border border-border bg-white shadow-sm">
        <ResponsiveTable
          caption={t("feedback")}
          rows={items}
          loading={loading}
          loadingLabel={t("loadingPortal")}
          empty={<EmptyState title={t("feedbackNoEntries")} description={t("feedbackNoEntriesDesc")} />}
          getRowKey={(row) => row.id}
          getRowLabel={(row) => `${row.subject}, ${statusLabel(row.status)}`}
          onRowActivate={(row) => onSelectFeedback(row.id)}
          columns={[
            { key: "subject", label: t("feedbackSubject"), render: (row) => <div><strong className="block font-bold text-ink">{row.subject}</strong><span className="text-xs text-ink-muted">{row.submitterBusinessName || row.submitterName || t("buyerAccount")}</span></div> },
            { key: "source", label: t("feedbackSource"), render: (row) => sourceLabel(row.sourcePortal) },
            { key: "category", label: t("feedbackCategory"), render: (row) => categoryLabel(row.category) },
            { key: "status", label: t("status"), render: (row) => <StatusBadge status={row.status === "resolved" ? "ok" : row.status === "dismissed" ? "empty" : row.status === "in_review" ? "info" : "low"} label={statusLabel(row.status)} /> },
            { key: "created", label: t("createdAt"), render: (row) => formatDate(row.createdAt) },
          ]}
        />
        <Pagination page={page} pageSize={25} totalCount={totalCount} disabled={loading} onPageChange={setPage} />
      </section>
      {detail && (
        <Dialog kicker={t("feedbackKicker")} title={detail.subject} closeLabel={t("close")} onClose={() => onSelectFeedback(null)} className="w-[min(720px,calc(100%-30px))]">
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
              <div><span className="block text-ink-muted">{t("feedbackReference")}</span><strong>#{detail.id}</strong></div>
              <div><span className="block text-ink-muted">{t("feedbackSource")}</span><strong>{sourceLabel(detail.sourcePortal)}</strong></div>
              <div><span className="block text-ink-muted">{t("feedbackCategory")}</span><strong>{categoryLabel(detail.category)}</strong></div>
              <div><span className="block text-ink-muted">{t("submittedBy")}</span><strong>{detail.submitterName || t("buyerAccount")}</strong></div>
              <div><span className="block text-ink-muted">{t("feedbackEmail")}</span><strong>{detail.submitterEmail || t("notAvailable")}</strong></div>
              <div><span className="block text-ink-muted">{t("feedbackBusiness")}</span><strong>{detail.submitterBusinessName || t("notAvailable")}</strong></div>
              <div><span className="block text-ink-muted">{t("feedbackRole")}</span><strong>{detail.submitterRole || t("notAvailable")}</strong></div>
              <div><span className="block text-ink-muted">{t("feedbackSubmittedAt")}</span><strong>{formatDate(detail.createdAt)}</strong></div>
            </div>
            <div className="rounded-xl border border-border bg-surface-subtle p-4"><p className="m-0 whitespace-pre-wrap text-sm leading-6 text-ink">{detail.message}</p></div>
            {detail.pagePath && <a className="inline-flex min-h-11 items-center gap-2 text-xs font-bold text-brand-dark hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand" href={detail.pagePath} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden="true" />{t("feedbackPage")}: {detail.pagePath}</a>}
            <Select label={t("status")} value={detail.status} onChange={(event) => { const nextStatus = parseStatus(event.target.value); if (nextStatus) void saveUpdate({ status: nextStatus }); }} disabled={saving}>{statusOptions.map((value) => <option key={value} value={value}>{statusLabel(value)}</option>)}</Select>
            <label className="flex flex-col gap-1.5 text-xs font-bold text-ink" htmlFor="feedback-internal-notes">{t("feedbackInternalNotes")}<textarea id="feedback-internal-notes" value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={5000} rows={4} className="w-full rounded-xl border border-border px-3.5 py-3 text-sm font-normal focus-visible:outline-none focus-visible:border-brand focus-visible:ring-3 focus-visible:ring-brand-soft" /></label>
            <div className="border-t border-border pt-4 text-xs text-ink-muted"><span className="font-bold text-ink">{t("feedbackResolution")}: </span>{detail.resolvedAt ? `${formatDate(detail.resolvedAt)} · ${detail.resolvedByUserId ?? t("notAvailable")}` : t("feedbackNoResolution")}</div>
            <div className="flex justify-end"><button type="button" className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand px-4 text-xs font-bold text-white hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:opacity-50" onClick={() => void saveUpdate({ internalNotes: notes || null })} disabled={saving}><Save size={15} aria-hidden="true" />{t("saveFeedback")}</button></div>
          </div>
        </Dialog>
      )}
    </section>
  );
}
