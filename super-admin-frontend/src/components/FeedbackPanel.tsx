import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  Eye,
  Image as ImageIcon,
  LoaderCircle,
  RefreshCw,
  Save,
  Trash2,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Dialog,
  EmptyState,
  Pagination,
  ResponsiveTable,
  Select,
  StatusBadge,
  TextInput,
  localizeErrorCode,
  queryKeys,
  useLanguage,
  useUpdateBlocker,
} from "@alphatrade/shared";
import { RequestError, isAbortError } from "@alphatrade/shared/api";
import * as api from "@/api/superAdmin";
import { useSuperAdminFeedback, useSuperAdminFeedbackDetail } from "@/hooks/useSuperAdminData";
import { queryPage, useOperationalQuery } from "@/hooks/useOperationalQuery";

type Props = {
  selectedFeedbackId: number | null;
  onSelectFeedback: (id: number | null) => void;
  onStepUpRequired: () => void;
};
const statusOptions: api.FeedbackStatus[] = ["new", "in_review", "resolved", "dismissed"];
const sourceOptions: api.FeedbackSource[] = ["buyer", "admin"];
const categoryOptions: api.FeedbackCategory[] = [
  "general",
  "bug",
  "feature_request",
  "support",
  "other",
];
const parseStatus = (value: string): api.FeedbackStatus | "" =>
  statusOptions.includes(value as api.FeedbackStatus) ? (value as api.FeedbackStatus) : "";
const parseSource = (value: string): api.FeedbackSource | "" =>
  sourceOptions.includes(value as api.FeedbackSource) ? (value as api.FeedbackSource) : "";
const parseCategory = (value: string): api.FeedbackCategory | "" =>
  categoryOptions.includes(value as api.FeedbackCategory) ? (value as api.FeedbackCategory) : "";

export default function FeedbackPanel({
  selectedFeedbackId,
  onSelectFeedback,
  onStepUpRequired,
}: Props) {
  const { t, formatDate, language } = useLanguage();
  const queryClient = useQueryClient();
  const [route, updateRoute] = useOperationalQuery("feedback", {
    Page: "1",
    Search: "",
    Status: "",
    Source: "",
    Category: "",
    From: "",
    To: "",
  });
  const page = queryPage(route.Page);
  const setPage = (value: number) => updateRoute({ Page: String(value) });
  const filters = useMemo(
    () => ({
      search: route.Search,
      status: parseStatus(route.Status),
      source_portal: parseSource(route.Source),
      category: parseCategory(route.Category),
      date_from: route.From,
      date_to: route.To,
    }),
    [route],
  );
  const [detail, setDetail] = useState<api.FeedbackDetail | null>(null);
  const observedDetailQuery = useRef<api.FeedbackDetail | null>(null);
  const [draftStatus, setDraftStatus] = useState<api.FeedbackStatus>("new");
  const [draftInternalNotes, setDraftInternalNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [previewAttachment, setPreviewAttachment] = useState<api.FeedbackAttachment | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState(route.Search.trim());
  const feedbackListUpdates = useRef(
    new Map<number, Pick<api.FeedbackListItem, "status" | "updatedAt">>(),
  );
  const previewRequestSequence = useRef(0);
  const previewAbortController = useRef<AbortController | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const dirty = Boolean(
    detail &&
    (draftStatus !== detail.status || draftInternalNotes !== (detail.internalNotes ?? "")),
  );
  useUpdateBlocker(dirty, "dirty_form", "super_admin_feedback");
  const safeError = (cause: unknown, fallback: string) =>
    cause instanceof RequestError
      ? localizeErrorCode(language, cause.code, cause.requestId) || fallback
      : fallback;
  const feedbackQueryFilters = useMemo<api.FeedbackFilters & { page: number }>(
    () => ({
      page,
      search: debouncedSearch || undefined,
      status: filters.status || undefined,
      source_portal: filters.source_portal || undefined,
      category: filters.category || undefined,
      date_from: filters.date_from ? `${filters.date_from}T00:00:00Z` : undefined,
      date_to: filters.date_to ? `${filters.date_to}T23:59:59.999Z` : undefined,
    }),
    [debouncedSearch, filters, page],
  );
  const feedbackQuery = useSuperAdminFeedback(feedbackQueryFilters);
  const detailQuery = useSuperAdminFeedbackDetail(selectedFeedbackId);
  // Keep the table visible while a filter or save refetch is in flight. The
  // local status overlay is intentionally read on every render so a
  // successful save is reflected immediately, before the invalidated query
  // returns its next server snapshot.
  const items = (feedbackQuery.data?.items ?? []).map((item) => ({
    ...item,
    ...(feedbackListUpdates.current.get(item.id) ?? {}),
  }));
  const totalCount = feedbackQuery.data?.totalCount ?? 0;
  const loading = feedbackQuery.isPending;
  const queryError = feedbackQuery.error ?? detailQuery.error;
  const queryErrorMessage = queryError ? safeError(queryError, t("unableLoad")) : "";

  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedSearch(filters.search.trim()),
      filters.search ? 300 : 0,
    );
    return () => window.clearTimeout(timer);
  }, [filters.search]);

  const clearPreviewUrl = useCallback((): void => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
    setPreviewUrl(null);
  }, []);

  const closePreview = useCallback((): void => {
    previewAbortController.current?.abort();
    previewAbortController.current = null;
    previewRequestSequence.current += 1;
    clearPreviewUrl();
    setPreviewAttachment(null);
    setPreviewLoading(false);
    setPreviewError("");
  }, [clearPreviewUrl]);

  useEffect(() => {
    if (!selectedFeedbackId) {
      setDetail(null);
      observedDetailQuery.current = null;
      closePreview();
      return;
    }
    const value = detailQuery.data;
    if (value?.id !== selectedFeedbackId) return;
    if (detail?.id === selectedFeedbackId && observedDetailQuery.current === value) return;
    observedDetailQuery.current = value;
    // Consume refreshes while editing/saving without replaying them when the
    // draft becomes clean. A subsequent clean refresh can update the baseline.
    if (detail?.id === selectedFeedbackId && (dirty || saving)) return;
    setDetail(value);
    setDraftStatus(value.status);
    setDraftInternalNotes(value.internalNotes ?? "");
    setError("");
    setSuccess("");
  }, [closePreview, detail?.id, detailQuery.data, dirty, saving, selectedFeedbackId]);

  useEffect(
    () => () => {
      previewAbortController.current?.abort();
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    },
    [],
  );

  async function loadArtifact(attachment: api.FeedbackAttachment): Promise<void> {
    if (!detail) return;
    if (attachment.kind === "screenshot") {
      previewAbortController.current?.abort();
      const controller = new AbortController();
      const requestId = ++previewRequestSequence.current;
      previewAbortController.current = controller;
      clearPreviewUrl();
      setPreviewAttachment(attachment);
      setPreviewLoading(true);
      setPreviewError("");
      try {
        const file = await api.feedbackAttachment(detail.id, attachment.id, {
          signal: controller.signal,
        });
        if (requestId !== previewRequestSequence.current) return;
        const url = URL.createObjectURL(file.blob);
        previewUrlRef.current = url;
        setPreviewUrl(url);
      } catch (cause) {
        if (requestId === previewRequestSequence.current && !isAbortError(cause, controller.signal))
          setPreviewError(safeError(cause, t("feedbackAttachmentUnavailable")));
      } finally {
        if (requestId === previewRequestSequence.current) setPreviewLoading(false);
      }
      return;
    }
    let file: Awaited<ReturnType<typeof api.feedbackAttachment>>;
    try {
      file = await api.feedbackAttachment(detail.id, attachment.id);
    } catch (cause) {
      setError(safeError(cause, t("feedbackAttachmentUnavailable")));
      return;
    }
    let url: string | undefined;
    try {
      const createdUrl = URL.createObjectURL(file.blob);
      url = createdUrl;
      const anchor = document.createElement("a");
      anchor.href = createdUrl;
      anchor.download = file.filename || attachment.filename;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(createdUrl), 1000);
    } catch {
      if (url) URL.revokeObjectURL(url);
      setError(t("feedbackAttachmentOpenFailed"));
    }
  }

  async function saveUpdate(): Promise<void> {
    if (!detail || !dirty || saving) return;
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const updated = await api.updateFeedback(detail.id, {
        status: draftStatus,
        internalNotes: draftInternalNotes || null,
      });
      setDetail(updated);
      queryClient.setQueryData(queryKeys.superAdminFeedbackDetail(updated.id), updated);
      setDraftStatus(updated.status);
      setDraftInternalNotes(updated.internalNotes ?? "");
      const listUpdate = { status: updated.status, updatedAt: updated.updatedAt } as const;
      feedbackListUpdates.current.set(updated.id, listUpdate);
      await queryClient.invalidateQueries({ queryKey: ["super-admin", "feedback"] });
      // Query notifications and unlocking can be batched into one render.
      // Consume the refetch snapshot before unlocking so it cannot replace
      // the authoritative save response when the effect next runs.
      observedDetailQuery.current =
        queryClient.getQueryData<api.FeedbackDetail>(
          queryKeys.superAdminFeedbackDetail(updated.id),
        ) ?? null;
      setSuccess(t("feedbackUpdated"));
    } catch (cause) {
      if (
        cause instanceof RequestError &&
        [
          "SUPER_ADMIN_STEP_UP_REQUIRED",
          "SUPER_ADMIN_ELEVATION_EXPIRED",
          "SUPER_ADMIN_ELEVATION_REQUIRED",
        ].includes(cause.code || "")
      )
        onStepUpRequired();
      else setError(safeError(cause, t("unableSave")));
    } finally {
      setSaving(false);
    }
  }

  async function deleteSelectedFeedback(): Promise<void> {
    if (!detail || deletePending) return;
    setDeletePending(true);
    setDeleteError("");
    try {
      await api.deleteFeedback(detail.id);
      closePreview();
      queryClient.removeQueries({ queryKey: queryKeys.superAdminFeedbackDetail(detail.id) });
      await queryClient.invalidateQueries({ queryKey: ["super-admin", "feedback"] });
      setDeleteOpen(false);
      onSelectFeedback(null);
    } catch (cause) {
      if (
        cause instanceof RequestError &&
        [
          "SUPER_ADMIN_STEP_UP_REQUIRED",
          "SUPER_ADMIN_ELEVATION_EXPIRED",
          "SUPER_ADMIN_ELEVATION_REQUIRED",
        ].includes(cause.code || "")
      )
        onStepUpRequired();
      else setDeleteError(safeError(cause, t("feedbackDeleteFailed")));
    } finally {
      setDeletePending(false);
    }
  }

  const categoryLabel = (value: api.FeedbackCategory) =>
    ({
      general: t("feedbackCategoryGeneral"),
      bug: t("feedbackCategoryBug"),
      feature_request: t("feedbackCategoryFeature"),
      support: t("feedbackCategorySupport"),
      other: t("feedbackCategoryOther"),
    })[value];
  const statusLabel = (value: api.FeedbackStatus) =>
    ({
      new: t("feedbackStatusNew"),
      in_review: t("feedbackStatusInReview"),
      resolved: t("feedbackStatusResolved"),
      dismissed: t("feedbackStatusDismissed"),
    })[value];
  const sourceLabel = (value: api.FeedbackSource) =>
    value === "buyer" ? t("feedbackSourceBuyer") : t("feedbackSourceAdmin");
  function closeDetail() {
    if (saving) return;
    if (dirty && !window.confirm(t("feedbackUnsavedWarning"))) return;
    onSelectFeedback(null);
  }

  return (
    <section className="space-y-5">
      <div className="rounded-xl border border-border bg-white p-4 shadow-sm">
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_180px_180px_180px_auto]">
          <TextInput
            label={t("search")}
            value={filters.search}
            name="feedback-search"
            autoComplete="off"
            placeholder={t("feedbackSearchPlaceholder")}
            onChange={(event) => {
              updateRoute({ Search: event.target.value, Page: "1" }, true);
            }}
          />
          <Select
            id="feedback-filter-status"
            name="feedback-filter-status"
            autoComplete="off"
            label={t("status")}
            value={filters.status}
            onChange={(event) => {
              updateRoute({ Status: parseStatus(event.target.value), Page: "1" });
            }}
          >
            <option value="">{t("allStatuses")}</option>
            {statusOptions.map((value) => (
              <option key={value} value={value}>
                {statusLabel(value)}
              </option>
            ))}
          </Select>
          <Select
            id="feedback-filter-source"
            name="feedback-filter-source"
            autoComplete="off"
            label={t("feedbackSource")}
            value={filters.source_portal}
            onChange={(event) => {
              updateRoute({ Source: parseSource(event.target.value), Page: "1" });
            }}
          >
            <option value="">{t("allSources")}</option>
            {sourceOptions.map((value) => (
              <option key={value} value={value}>
                {sourceLabel(value)}
              </option>
            ))}
          </Select>
          <Select
            id="feedback-filter-category"
            name="feedback-filter-category"
            autoComplete="off"
            label={t("feedbackCategory")}
            value={filters.category}
            onChange={(event) => {
              updateRoute({ Category: parseCategory(event.target.value), Page: "1" });
            }}
          >
            <option value="">{t("allCategories")}</option>
            {categoryOptions.map((value) => (
              <option key={value} value={value}>
                {categoryLabel(value)}
              </option>
            ))}
          </Select>
          <TextInput
            id="feedback-filter-date-from"
            name="feedback-filter-date-from"
            autoComplete="off"
            label={t("feedbackDateFrom")}
            type="date"
            value={filters.date_from}
            onChange={(event) => {
              updateRoute({ From: event.target.value, Page: "1" });
            }}
          />
          <TextInput
            id="feedback-filter-date-to"
            name="feedback-filter-date-to"
            autoComplete="off"
            label={t("feedbackDateTo")}
            type="date"
            value={filters.date_to}
            onChange={(event) => {
              updateRoute({ To: event.target.value, Page: "1" });
            }}
          />
          <button
            type="button"
            className="mt-auto inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border bg-white px-4 text-xs font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-60"
            onClick={() => void feedbackQuery.refetch()}
            disabled={feedbackQuery.isFetching}
            aria-busy={feedbackQuery.isFetching}
          >
            <RefreshCw
              size={15}
              aria-hidden="true"
              className={feedbackQuery.isFetching ? "animate-spin" : undefined}
            />
            {feedbackQuery.isFetching ? t("loading") : t("refreshData")}
          </button>
        </div>
      </div>
      {queryErrorMessage && (
        <p
          className="rounded-xl border border-error/20 bg-error-soft px-4 py-3 text-xs font-semibold text-error-text"
          role="alert"
        >
          {queryErrorMessage}
        </p>
      )}
      <section className="overflow-hidden rounded-xl border border-border bg-white shadow-sm">
        <ResponsiveTable
          caption={t("feedback")}
          rows={items}
          loading={loading}
          loadingLabel={t("loadingPortal")}
          empty={
            <EmptyState title={t("feedbackNoEntries")} description={t("feedbackNoEntriesDesc")} />
          }
          getRowKey={(row) => row.id}
          getRowLabel={(row) => `${row.subject}, ${statusLabel(row.status)}`}
          onRowActivate={(row) => onSelectFeedback(row.id)}
          columns={[
            {
              key: "subject",
              label: t("feedbackSubject"),
              render: (row) => (
                <div>
                  <button
                    type="button"
                    className="block max-w-full text-left font-bold text-ink underline-offset-2 hover:text-brand hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                    onClick={() => onSelectFeedback(row.id)}
                  >
                    {row.subject}
                  </button>
                  <span className="text-xs text-ink-muted">
                    {row.submitterBusinessName || row.submitterName || t("buyerAccount")}
                  </span>
                </div>
              ),
            },
            {
              key: "source",
              label: t("feedbackSource"),
              render: (row) => sourceLabel(row.sourcePortal),
            },
            {
              key: "category",
              label: t("feedbackCategory"),
              render: (row) => categoryLabel(row.category),
            },
            {
              key: "status",
              label: t("status"),
              render: (row) => (
                <StatusBadge
                  status={
                    row.status === "resolved"
                      ? "ok"
                      : row.status === "dismissed"
                        ? "empty"
                        : row.status === "in_review"
                          ? "info"
                          : "low"
                  }
                  label={statusLabel(row.status)}
                />
              ),
            },
            { key: "created", label: t("createdAt"), render: (row) => formatDate(row.createdAt) },
          ]}
        />
        <Pagination
          page={page}
          pageSize={25}
          totalCount={totalCount}
          disabled={loading}
          onPageChange={setPage}
        />
      </section>
      {detail && detail.id === selectedFeedbackId && (
        <Dialog
          kicker={t("feedbackKicker")}
          title={detail.subject}
          closeLabel={t("close")}
          onClose={closeDetail}
          className="w-[min(720px,calc(100%-30px))]"
        >
          <div className="space-y-5">
            {saving && (
              <p role="status" className="text-xs font-semibold text-ink-muted">
                {t("saving")}
              </p>
            )}
            {error && (
              <p
                className="rounded-xl border border-error/20 bg-error-soft px-4 py-3 text-xs font-semibold text-error-text"
                role="alert"
              >
                {error}
              </p>
            )}
            {success && (
              <p
                className="rounded-xl border border-success/20 bg-success-soft px-4 py-3 text-xs font-semibold text-success-text"
                role="status"
              >
                {success}
              </p>
            )}
            <div className="space-y-5" aria-busy={saving}>
              <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                <div>
                  <span className="block text-ink-muted">{t("feedbackReference")}</span>
                  <strong>#{detail.id}</strong>
                </div>
                <div>
                  <span className="block text-ink-muted">{t("feedbackSource")}</span>
                  <strong>{sourceLabel(detail.sourcePortal)}</strong>
                </div>
                <div>
                  <span className="block text-ink-muted">{t("feedbackCategory")}</span>
                  <strong>{categoryLabel(detail.category)}</strong>
                </div>
                <div>
                  <span className="block text-ink-muted">{t("submittedBy")}</span>
                  <strong>{detail.submitterName || t("buyerAccount")}</strong>
                </div>
                <div>
                  <span className="block text-ink-muted">{t("feedbackEmail")}</span>
                  <strong>{detail.submitterEmail || t("notAvailable")}</strong>
                </div>
                <div>
                  <span className="block text-ink-muted">{t("feedbackBusiness")}</span>
                  <strong>{detail.submitterBusinessName || t("notAvailable")}</strong>
                </div>
                <div>
                  <span className="block text-ink-muted">{t("feedbackRole")}</span>
                  <strong>{detail.submitterRole || t("notAvailable")}</strong>
                </div>
                <div>
                  <span className="block text-ink-muted">{t("feedbackSubmittedAt")}</span>
                  <strong>{formatDate(detail.createdAt)}</strong>
                </div>
              </div>
              <div className="rounded-xl border border-border bg-surface-subtle p-4">
                <p className="m-0 whitespace-pre-wrap text-sm leading-6 text-ink">
                  {detail.message}
                </p>
              </div>
              {detail.pagePath && (
                <code className="block rounded-lg bg-surface-subtle p-3 text-xs text-ink-muted">
                  {t("feedbackPage")}: {detail.pagePath}
                </code>
              )}
              <div className="rounded-xl border border-border p-4 text-xs">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <strong>
                    {t("feedbackArtifactStatus")}: {detail.artifactStatus}
                  </strong>
                  <span>
                    {detail.diagnosticEventCount} {t("feedbackDiagnosticEvents")}
                  </span>
                </div>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {(detail.attachments ?? []).map((attachment) =>
                    attachment.kind === "screenshot" ? (
                      <div
                        key={attachment.id}
                        className="rounded-xl border border-brand/20 bg-brand-soft/30 p-3"
                      >
                        <div className="flex items-start gap-3">
                          <span className="rounded-lg bg-white p-2 text-brand-dark shadow-sm">
                            <ImageIcon size={17} aria-hidden="true" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <strong className="block text-sm text-ink">
                              {t("feedbackScreenshot")}
                            </strong>
                            <span className="block truncate text-xs text-ink-muted">
                              {attachment.filename}
                            </span>
                            <span className="block text-xs text-ink-muted">
                              {attachment.width && attachment.height
                                ? `${attachment.width} × ${attachment.height}`
                                : t("notAvailable")}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand px-3 font-bold text-white transition hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-60"
                          onClick={() => void loadArtifact(attachment)}
                          disabled={previewLoading && previewAttachment?.id === attachment.id}
                          aria-busy={previewLoading && previewAttachment?.id === attachment.id}
                        >
                          <Eye size={15} aria-hidden="true" />
                          {previewLoading && previewAttachment?.id === attachment.id
                            ? t("loadingPortal")
                            : t("feedbackScreenshot")}
                        </button>
                      </div>
                    ) : (
                      <button
                        key={attachment.id}
                        type="button"
                        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border px-3 font-bold transition hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
                        onClick={() => void loadArtifact(attachment)}
                      >
                        <Download size={14} aria-hidden="true" />
                        {t("feedbackDownloadDiagnostics")}
                      </button>
                    ),
                  )}
                </div>
              </div>
              <Select
                id="feedback-detail-status"
                name="feedback-detail-status"
                autoComplete="off"
                label={t("status")}
                value={draftStatus}
                onChange={(event) => {
                  const next = parseStatus(event.target.value);
                  if (next) setDraftStatus(next);
                }}
                disabled={saving}
              >
                {statusOptions.map((value) => (
                  <option key={value} value={value}>
                    {statusLabel(value)}
                  </option>
                ))}
              </Select>
              <label
                className="flex flex-col gap-1.5 text-xs font-bold text-ink"
                htmlFor="feedback-internal-notes"
              >
                {t("feedbackInternalNotes")}
                <textarea
                  id="feedback-internal-notes"
                  name="feedback-internal-notes"
                  autoComplete="off"
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="off"
                  value={draftInternalNotes}
                  disabled={saving}
                  onChange={(event) => setDraftInternalNotes(event.target.value)}
                  maxLength={5000}
                  rows={4}
                  className="w-full rounded-xl border border-border px-3.5 py-3 text-sm font-normal"
                />
              </label>
              <div className="border-t border-border pt-4 text-xs text-ink-muted">
                {t("feedbackResolution")}:{" "}
                {detail.resolvedAt
                  ? `${formatDate(detail.resolvedAt)} · ${detail.resolvedByUserId ?? t("notAvailable")}`
                  : t("feedbackNoResolution")}
              </div>
              <div className="flex flex-wrap justify-between gap-2">
                <button
                  type="button"
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-error/20 bg-error-soft px-4 text-xs font-bold text-error-text disabled:opacity-50"
                  onClick={() => {
                    setDeleteError("");
                    setDeleteOpen(true);
                  }}
                  disabled={saving || deletePending}
                >
                  <Trash2 size={15} aria-hidden="true" />
                  {t("deleteFeedback")}
                </button>
                <button
                  type="button"
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-brand px-4 text-xs font-bold text-white disabled:opacity-50"
                  onClick={() => void saveUpdate()}
                  disabled={saving || !dirty}
                >
                  <Save size={15} aria-hidden="true" />
                  {t("saveFeedback")}
                </button>
              </div>
            </div>
          </div>
        </Dialog>
      )}
      {deleteOpen && detail && (
        <Dialog
          kicker={t("superAdminPortal")}
          title={t("feedbackDeleteTitle")}
          closeLabel={t("close")}
          onClose={() => {
            if (!deletePending) {
              setDeleteOpen(false);
              setDeleteError("");
            }
          }}
        >
          <p className="mb-4">{t("confirmAction")}</p>
          {deleteError && (
            <p
              className="mb-4 rounded-lg border border-error/20 bg-error-soft px-3 py-2 text-xs font-semibold text-error-text"
              role="alert"
              aria-live="assertive"
            >
              {deleteError}
            </p>
          )}
          <div className="flex justify-end gap-2 border-t border-border pt-[15px]">
            <button
              type="button"
              disabled={deletePending}
              onClick={() => setDeleteOpen(false)}
              className="min-h-11 rounded-md border border-border bg-white px-3.5 py-2.5 text-xs text-ink-muted hover:bg-surface-muted disabled:opacity-60"
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              disabled={deletePending}
              onClick={() => void deleteSelectedFeedback()}
              className="min-h-11 rounded-md border border-error/20 bg-error-soft px-3.5 py-2.5 text-xs font-bold text-error-text hover:bg-error-soft/80 disabled:opacity-60"
            >
              {t("confirm")}
            </button>
          </div>
        </Dialog>
      )}
      {previewAttachment && (
        <Dialog
          kicker={t("feedbackKicker")}
          title={t("feedbackScreenshot")}
          closeLabel={t("close")}
          onClose={closePreview}
          className="w-[min(1100px,calc(100%-24px))]"
          contentClassName="bg-slate-950/95 p-4 sm:p-6"
        >
          <div className="flex min-h-[min(72dvh,720px)] items-center justify-center rounded-xl border border-white/10 bg-black/30 p-2 sm:p-4">
            {previewLoading && (
              <div
                className="flex items-center gap-2 text-sm font-semibold text-white"
                role="status"
              >
                <LoaderCircle size={18} className="animate-spin" aria-hidden="true" />
                {t("loadingPortal")}
              </div>
            )}
            {previewError && (
              <p
                className="max-w-md rounded-xl border border-red-300/30 bg-red-950/40 px-4 py-3 text-sm font-semibold text-red-100"
                role="alert"
              >
                {previewError}
              </p>
            )}
            {previewUrl && !previewLoading && !previewError && (
              <img
                src={previewUrl}
                alt={t("feedbackScreenshotAlt")}
                width={
                  previewAttachment.width && previewAttachment.width > 0
                    ? previewAttachment.width
                    : undefined
                }
                height={
                  previewAttachment.height && previewAttachment.height > 0
                    ? previewAttachment.height
                    : undefined
                }
                className="max-h-[min(68dvh,680px)] max-w-full rounded-lg object-contain shadow-2xl"
              />
            )}
          </div>
        </Dialog>
      )}
    </section>
  );
}
