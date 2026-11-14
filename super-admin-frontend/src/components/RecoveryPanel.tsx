import { useCallback, useEffect, useMemo, useState } from "react";
import { Archive, Clock, Database, RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";
import { AsyncButton, Dialog, useLanguage } from "@alphatrade/shared";
import { RequestError, resolveErrorPresentation } from "@alphatrade/shared/api";
import * as api from "@/api/superAdmin";
import {
  useSuperAdminRecoveryJobs,
  useSuperAdminRecoveryPoints,
  useSuperAdminRecoverySummary,
} from "@/hooks/useSuperAdminData";

type Props = { onStepUpRequired: () => void };
type Action = {
  kind: "operation" | "stage" | "validate";
  operation?: api.RecoveryOperation;
  recoveryPointId?: string;
  jobId?: string;
  title: string;
  confirmation: string;
};
type RecoveryField = "reason" | "confirmation";
type JobReconciliation = "idle" | "refreshing" | "refreshed" | "failed";

const operationLabels: Record<
  api.RecoveryOperation,
  Parameters<ReturnType<typeof useLanguage>["t"]>[0]
> = {
  sync_media: "syncRecentMedia",
  reconcile_media: "fullMediaReconcile",
  verify_backups: "verifyBackups",
  archive_postgres: "archivePostgres",
  sync_postgres_warm_copy: "syncPostgresWarmCopy",
  restore_drill: "runRestoreDrill",
};

const operationConfirmations: Record<api.RecoveryOperation, string> = {
  sync_media: "RUN SYNC RECENT MEDIA",
  reconcile_media: "RUN FULL MEDIA RECONCILE",
  verify_backups: "RUN VERIFY BACKUPS",
  archive_postgres: "RUN ARCHIVE POSTGRESQL",
  sync_postgres_warm_copy: "RUN SYNC POSTGRESQL WARM COPY",
  restore_drill: "RUN RESTORE DRILL",
};

function statusClass(status: string): string {
  if (status === "healthy") return "bg-success-soft text-success-text";
  if (status === "critical") return "bg-error-soft text-error-text";
  if (status === "degraded") return "bg-warning-soft text-warning-text";
  return "bg-surface-muted text-ink-muted";
}

function readable(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  return String(value);
}

function translatedStatus(status: string, t: ReturnType<typeof useLanguage>["t"]): string {
  if (status === "healthy") return t("healthy");
  if (status === "degraded") return t("degraded");
  if (status === "critical") return t("critical");
  return t("unknown");
}

function requiresStepUp(cause: unknown): boolean {
  return (
    cause instanceof RequestError &&
    [
      "SUPER_ADMIN_STEP_UP_REQUIRED",
      "SUPER_ADMIN_ELEVATION_EXPIRED",
      "SUPER_ADMIN_ELEVATION_REQUIRED",
    ].includes(cause.code || "")
  );
}

export default function RecoveryPanel({ onStepUpRequired }: Props) {
  const { t, formatDate } = useLanguage();
  const summaryQuery = useSuperAdminRecoverySummary();
  const pointsQuery = useSuperAdminRecoveryPoints();
  const jobsQuery = useSuperAdminRecoveryJobs();
  const { refetch: refetchSummary } = summaryQuery;
  const { refetch: refetchPoints } = pointsQuery;
  const { refetch: refetchJobs } = jobsQuery;
  const summary = summaryQuery.data ?? null;
  const points = pointsQuery.data?.items ?? [];
  const summaryIsStale = summary !== null && (summaryQuery.isFetching || summaryQuery.isError);
  const quarantineValue =
    typeof summary?.recoveryQuarantine === "boolean" ? summary.recoveryQuarantine : null;
  const quarantineKnown = quarantineValue !== null;
  const quarantineLabel =
    quarantineValue === null ? t("unknown") : quarantineValue ? t("active") : t("clear");
  const quarantineClass =
    quarantineValue === null || summaryIsStale
      ? statusClass("unknown")
      : statusClass(quarantineValue ? "critical" : "healthy");
  const [action, setAction] = useState<Action | null>(null);
  const [reason, setReason] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [actionOutcomeUnknown, setActionOutcomeUnknown] = useState(false);
  const [unconfirmedAction, setUnconfirmedAction] = useState<Action | null>(null);
  const [validation, setValidation] = useState<{ field: RecoveryField; message: string } | null>(
    null,
  );
  const [jobReconciliation, setJobReconciliation] = useState<JobReconciliation>("idle");
  const loading = summaryQuery.isFetching || pointsQuery.isFetching || jobsQuery.isFetching;
  const queryError = summaryQuery.error ?? pointsQuery.error ?? jobsQuery.error;
  const queryErrorMessage = queryError
    ? requiresStepUp(queryError)
      ? t("superAdminElevationRequired")
      : resolveErrorPresentation(queryError, {
          operation: "read",
          language: "en",
          fallback: "recoveryLoadFailed",
        }).message
    : "";

  const load = useCallback(async () => {
    setError("");
    try {
      const results = await Promise.all([refetchSummary(), refetchPoints(), refetchJobs()]);
      const failed = results.find((result) => result.error);
      if (failed?.error) throw failed.error;
      return true;
    } catch (cause) {
      const stepUpRequired = requiresStepUp(cause);
      if (stepUpRequired) {
        onStepUpRequired();
        setError(t("superAdminElevationRequired"));
      } else {
        setError(
          resolveErrorPresentation(cause, {
            operation: "read",
            language: "en",
            fallback: "recoveryLoadFailed",
          }).message,
        );
      }
      return false;
    }
  }, [onStepUpRequired, refetchJobs, refetchPoints, refetchSummary, t]);

  const reconcileJobHistory = async () => {
    setJobReconciliation("refreshing");
    try {
      const result = await refetchJobs();
      setJobReconciliation(result.error ? "failed" : "refreshed");
    } catch {
      setJobReconciliation("failed");
    }
  };

  useEffect(() => {
    const cause = queryError;
    if (requiresStepUp(cause)) onStepUpRequired();
  }, [onStepUpRequired, queryError]);

  const openAction = (next: Action) => {
    if (unconfirmedAction) return;
    setReason("");
    setConfirmation("");
    setError("");
    setNotice("");
    setActionOutcomeUnknown(false);
    setValidation(null);
    setJobReconciliation("idle");
    setAction(next);
  };
  const expected = action?.confirmation ?? "";
  const canConfirm =
    reason.trim().length >= 10 &&
    confirmation.trim().toLocaleUpperCase() === expected.toLocaleUpperCase();

  const runAction = async () => {
    if (!action || pending || !canConfirm || unconfirmedAction) return;
    setPending(true);
    setError("");
    setValidation(null);
    try {
      const input = { reason: reason.trim(), confirmation: confirmation.trim() };
      let receipt: api.RecoveryJob | undefined;
      if (action.kind === "operation" && action.operation) {
        receipt = await api.startRecoveryOperation(action.operation, input);
      } else if (action.kind === "stage" && action.recoveryPointId) {
        receipt = await api.stageRecoveryPoint(action.recoveryPointId, input);
      } else if (action.kind === "validate" && action.jobId) {
        receipt = await api.validateRecoveryJob(action.jobId, input);
      }
      if (!receipt?.jobId) throw new Error("Recovery job receipt was missing its ID");
      setAction(null);
      const values = {
        operation: action.title,
        jobId: receipt.jobId,
        state: receipt.state || t("unknown"),
      };
      setNotice(
        (await load())
          ? t("recoveryOperationAccepted", values)
          : t("recoveryOperationAcceptedRefreshFailed", values),
      );
    } catch (cause) {
      const stepUpRequired = requiresStepUp(cause);
      if (stepUpRequired) onStepUpRequired();
      const fieldErrors = cause instanceof RequestError ? cause.fieldErrors : [];
      const rejectedField: RecoveryField | null =
        cause instanceof RequestError && cause.status === 422
          ? cause.code === "CONFIRMATION_MISMATCH" ||
            fieldErrors.some(({ field }) => field === "confirmation")
            ? "confirmation"
            : fieldErrors.some(({ field }) => field === "reason")
              ? "reason"
              : null
          : null;
      if (rejectedField) {
        setValidation({
          field: rejectedField,
          message: t(
            rejectedField === "reason" ? "recoveryReasonInvalid" : "recoveryConfirmationInvalid",
          ),
        });
        setError("");
        document.getElementById(`recovery-${rejectedField}`)?.focus();
        return;
      }
      const confirmedRejection =
        cause instanceof RequestError &&
        cause.status >= 400 &&
        cause.status < 500 &&
        cause.status !== 408 &&
        cause.status !== 429;
      const presentation = resolveErrorPresentation(cause, {
        operation: "write",
        outcome: confirmedRejection ? "rejected" : "unknown",
        language: "en",
        fallback: "recoveryOperationRejected",
        unknownOutcomeFallback: "recoveryOperationUnknown",
      });
      setError(stepUpRequired ? t("superAdminElevationRequired") : presentation.message);
      if (!confirmedRejection) {
        setActionOutcomeUnknown(true);
        setUnconfirmedAction(action);
        await reconcileJobHistory();
      }
    } finally {
      setPending(false);
    }
  };

  const currentStatusLabel = translatedStatus(summary?.status ?? "unknown", t);
  const statusLabel = summaryIsStale ? `Last known: ${currentStatusLabel}` : currentStatusLabel;
  const summaryFreshnessMessage = summaryIsStale
    ? summaryQuery.isError
      ? "Refresh failed. Showing the last-known recovery summary."
      : "Refreshing; the displayed recovery summary is last known."
    : "";
  const recentJobs = useMemo(
    () => (jobsQuery.data?.items ?? []).slice(0, 10),
    [jobsQuery.data?.items],
  );
  const operationLabel = (operation: api.RecoveryOperation) => t(operationLabels[operation]);

  return (
    <div className="grid gap-5">
      {unconfirmedAction && (
        <div
          className="space-y-2 rounded-xl border border-warning/30 bg-warning-soft px-4 py-3 text-sm text-warning-text"
          role="status"
          aria-live="polite"
        >
          <p>{t("recoveryReviewRequired", { operation: unconfirmedAction.title })}</p>
          {!action && (
            <>
              {jobReconciliation === "refreshing" && <p>{t("recoveryJobsRefreshing")}</p>}
              {jobReconciliation === "failed" && <p>{t("recoveryJobsRefreshFailed")}</p>}
              {jobReconciliation === "refreshed" && <p>{t("recoveryReviewReady")}</p>}
              {jobReconciliation === "failed" && (
                <button
                  type="button"
                  className="min-h-11 rounded-lg border border-warning/30 bg-white px-3 text-xs font-extrabold text-warning-text hover:bg-warning-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  onClick={() => void reconcileJobHistory()}
                >
                  {t("refreshData")}
                </button>
              )}
              {jobReconciliation === "refreshed" && (
                <button
                  type="button"
                  className="min-h-11 rounded-lg border border-warning/30 bg-white px-3 text-xs font-extrabold text-warning-text hover:bg-warning-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  onClick={() => {
                    setUnconfirmedAction(null);
                    setActionOutcomeUnknown(false);
                    setJobReconciliation("idle");
                    setError("");
                  }}
                >
                  {t("recoveryReviewAcknowledge")}
                </button>
              )}
            </>
          )}
        </div>
      )}
      {error && (
        <div
          className="rounded-xl border border-error/20 bg-error-soft px-4 py-3 text-sm text-error-text"
          role="alert"
        >
          {error}
        </div>
      )}
      {notice && (
        <p
          className="rounded-lg border border-success/20 bg-success-soft px-4 py-3 text-sm text-success-text"
          role="status"
        >
          {notice}
        </p>
      )}
      {!error && queryErrorMessage && (
        <div
          className="rounded-xl border border-error/20 bg-error-soft px-4 py-3 text-sm text-error-text"
          role="alert"
        >
          {queryErrorMessage}
        </div>
      )}
      <section className="rounded-xl border border-border bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <span className="mb-2 block text-[11px] font-extrabold uppercase tracking-[0.14em] text-brand-dark">
              {t("backupRecovery")}
            </span>
            <h2 className="m-0 font-display text-xl font-extrabold">{t("backupHealth")}</h2>
            <p className="mt-1 text-sm text-ink-muted">{t("backupRecoveryMetadataOnly")}</p>
          </div>
          <div
            className={`inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-xs font-extrabold ${statusClass(summaryIsStale ? "unknown" : summary?.status || "unknown")}`}
            role="status"
            aria-live="polite"
            aria-busy={loading}
          >
            {summary?.status === "healthy" && !summaryIsStale ? (
              <ShieldCheck size={15} aria-hidden="true" />
            ) : (
              <ShieldAlert size={15} aria-hidden="true" />
            )}
            {loading ? t("loading") : statusLabel}
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs font-bold text-ink-muted">
          <span className={`rounded-full px-2.5 py-1 ${quarantineClass}`}>
            {t("recoveryQuarantine")}: {quarantineLabel}
            {summaryIsStale && quarantineKnown ? " (last known)" : ""}
          </span>
          <span>
            {t("rpoLabel")}:{" "}
            {summary?.rpo?.recentMediaSeconds
              ? t("rpoSummary", {
                  mediaMinutes: Math.round(summary.rpo.recentMediaSeconds / 60),
                  databaseHours: Math.round((summary.rpo.databaseArchiveSeconds || 0) / 3600),
                })
              : t("notAvailable")}
          </span>
          <span>
            {t("rtoLabel")}: {summary?.rto?.stagedRestore || t("notAvailable")}
          </span>
        </div>
        {summaryFreshnessMessage && (
          <p
            role="status"
            aria-live="polite"
            className="mt-3 rounded-lg border border-warning/20 bg-warning-soft px-3 py-2 text-xs font-semibold text-warning-text"
          >
            {summaryFreshnessMessage}
          </p>
        )}
        <p className="mt-3 rounded-lg border border-warning/20 bg-warning-soft px-3 py-2 text-xs font-semibold text-warning-text">
          {t("recoveryV1Notice")}
        </p>
        <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          {(summary?.checks || []).map((check) => (
            <article
              key={check.name}
              className="rounded-xl border border-border bg-surface-subtle p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-ink-muted">
                  {check.name.replaceAll("-", " ")}
                </span>
                <span
                  className={`rounded-full px-2 py-1 text-[10px] font-extrabold uppercase ${statusClass(summaryIsStale ? "unknown" : check.status)}`}
                >
                  {summaryIsStale
                    ? `Last known: ${translatedStatus(check.status, t)}`
                    : translatedStatus(check.status, t)}
                </span>
              </div>
              <strong className="mt-3 block text-sm font-extrabold">
                {check.completedAt ? formatDate(check.completedAt) : t("notAvailable")}
              </strong>
              <small className="mt-1 block text-xs text-ink-muted">
                {check.ageSeconds === null
                  ? t("backupStatusUnknown")
                  : t("backupAge", { seconds: check.ageSeconds })}
              </small>
            </article>
          ))}
        </div>
        <div className="mt-5 flex flex-wrap gap-2">
          <button
            type="button"
            className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border bg-white px-3.5 text-xs font-extrabold hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            onClick={() => void load()}
          >
            <RefreshCw size={15} aria-hidden="true" />
            {t("refreshData")}
          </button>
          {(Object.keys(operationLabels) as api.RecoveryOperation[]).map((operation) => (
            <button
              key={operation}
              type="button"
              disabled={Boolean(unconfirmedAction)}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-brand bg-brand px-3.5 text-xs font-extrabold text-white hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
              onClick={() =>
                openAction({
                  kind: "operation",
                  operation,
                  title: operationLabel(operation),
                  confirmation: operationConfirmations[operation],
                })
              }
            >
              {operation === "verify_backups" ? (
                <ShieldCheck size={15} aria-hidden="true" />
              ) : (
                <Archive size={15} aria-hidden="true" />
              )}
              {operationLabel(operation)}
            </button>
          ))}
        </div>
      </section>

      <section className="rounded-xl border border-border bg-white shadow-sm">
        <header className="border-b border-border p-5">
          <div className="flex items-center gap-2">
            <Database size={18} aria-hidden="true" />
            <h2 className="m-0 font-display text-lg font-extrabold">{t("recoveryPoints")}</h2>
          </div>
          <p className="mt-1 text-sm text-ink-muted">{t("recoveryPointDescription")}</p>
        </header>
        <div className="divide-y divide-border">
          {points.length === 0 && (
            <p className="p-5 text-sm text-ink-muted">{t("noRecoveryPoints")}</p>
          )}
          {points.map((point) => (
            <article
              key={point.recoveryPointId}
              className="grid gap-4 p-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="font-mono text-sm">{point.recoveryPointId}</strong>
                  <span
                    className={`rounded-full px-2 py-1 text-[10px] font-extrabold uppercase ${statusClass(point.status === "verified" ? "healthy" : "critical")}`}
                  >
                    {point.status}
                  </span>
                </div>
                <div className="mt-2 grid gap-1 text-xs text-ink-muted md:grid-cols-3">
                  <span>
                    {t("createdAt")}: {formatDate(point.createdAt)}
                  </span>
                  <span>
                    {t("releaseSha")}: {readable(point.applicationReleaseSha)}
                  </span>
                  <span>
                    {t("mediaObjects")}: {readable(point.media.objectCount)}
                  </span>
                </div>
              </div>
              <button
                type="button"
                disabled={point.status !== "verified" || Boolean(unconfirmedAction)}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-border bg-white px-3.5 text-xs font-extrabold hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                onClick={() =>
                  openAction({
                    kind: "stage",
                    recoveryPointId: point.recoveryPointId,
                    title: t("stageRestore"),
                    confirmation: `STAGE RESTORE ${point.recoveryPointId}`,
                  })
                }
              >
                {t("stageRestore")}
              </button>
            </article>
          ))}
        </div>
      </section>

      <section className="rounded-xl border border-border bg-white shadow-sm">
        <header className="border-b border-border p-5">
          <div className="flex items-center gap-2">
            <Clock size={18} aria-hidden="true" />
            <h2 className="m-0 font-display text-lg font-extrabold">{t("backupJobs")}</h2>
          </div>
        </header>
        <div className="divide-y divide-border">
          {recentJobs.length === 0 && (
            <p className="p-5 text-sm text-ink-muted">{t("noBackupJobs")}</p>
          )}
          {recentJobs.map((job) => {
            const jobState = job.state || "unknown";
            const jobStatus = !job.state
              ? "unknown"
              : jobState === "completed" || jobState === "validated" || jobState === "staged"
                ? "healthy"
                : jobState === "failed"
                  ? "critical"
                  : "degraded";
            return (
              <article
                key={job.jobId}
                className="flex flex-wrap items-center justify-between gap-3 p-5 text-sm"
              >
                <div>
                  <strong className="block">
                    {job.operation && operationLabels[job.operation as api.RecoveryOperation]
                      ? operationLabel(job.operation as api.RecoveryOperation)
                      : job.operation || t("recoveryOperation")}
                  </strong>
                  <span className="font-mono text-xs text-ink-muted">{job.jobId}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full px-2 py-1 text-[10px] font-extrabold uppercase ${statusClass(jobStatus)}`}
                  >
                    {jobState}
                  </span>
                  {jobState === "staged" && (
                    <button
                      type="button"
                      disabled={Boolean(unconfirmedAction)}
                      className="min-h-11 rounded-lg border border-brand bg-white px-3 text-xs font-extrabold text-brand-dark hover:bg-brand-soft disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                      onClick={() =>
                        openAction({
                          kind: "validate",
                          jobId: job.jobId,
                          title: t("validateRestore"),
                          confirmation: "VALIDATE RESTORE",
                        })
                      }
                    >
                      {t("validateRestore")}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {action && (
        <Dialog
          kicker={t("backupRecovery")}
          title={action.title}
          closeLabel={t("close")}
          onClose={() => !pending && setAction(null)}
        >
          <div className="space-y-4">
            <p className="text-sm text-ink-muted">
              {action.kind === "stage" || action.kind === "validate"
                ? t("stagedRestoreWarning")
                : t("backupOperationWarning")}
            </p>
            <label className="grid gap-1.5 text-sm font-bold" htmlFor="recovery-reason">
              {t("superAdminReason")}
              <textarea
                id="recovery-reason"
                name="recovery-reason"
                autoComplete="off"
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
                value={reason}
                aria-invalid={validation?.field === "reason"}
                aria-describedby={
                  validation?.field === "reason" ? "recovery-reason-error" : undefined
                }
                onChange={(event) => {
                  setReason(event.target.value);
                  if (validation?.field === "reason") setValidation(null);
                }}
                rows={3}
                className="min-h-24 rounded-lg border border-border px-3 py-2 font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              />
              {validation?.field === "reason" && (
                <span
                  id="recovery-reason-error"
                  className="text-xs font-semibold text-error-text"
                  role="alert"
                >
                  {validation.message}
                </span>
              )}
            </label>
            <label className="grid gap-1.5 text-sm font-bold" htmlFor="recovery-confirmation">
              {t("typeConfirmation", { phrase: action.confirmation })}
              <input
                id="recovery-confirmation"
                name="recovery-confirmation"
                autoComplete="off"
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
                value={confirmation}
                aria-invalid={validation?.field === "confirmation"}
                aria-describedby={
                  validation?.field === "confirmation" ? "recovery-confirmation-error" : undefined
                }
                onChange={(event) => {
                  setConfirmation(event.target.value);
                  if (validation?.field === "confirmation") setValidation(null);
                }}
                className="min-h-11 rounded-lg border border-border px-3 font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              />
              {validation?.field === "confirmation" && (
                <span
                  id="recovery-confirmation-error"
                  className="text-xs font-semibold text-error-text"
                  role="alert"
                >
                  {validation.message}
                </span>
              )}
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={pending}
                onClick={() => setAction(null)}
                className="min-h-11 rounded-lg border border-border px-4 text-xs font-bold hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                {actionOutcomeUnknown ? t("close") : t("cancel")}
              </button>
              <AsyncButton
                type="button"
                pending={pending}
                disabled={!canConfirm || actionOutcomeUnknown}
                onClick={() => void runAction()}
              >
                {t("confirm")}
              </AsyncButton>
            </div>
            {actionOutcomeUnknown && (
              <div className="space-y-2 text-sm text-warning-text" role="status" aria-live="polite">
                {jobReconciliation === "refreshing" && <p>{t("recoveryJobsRefreshing")}</p>}
                {jobReconciliation === "refreshed" && <p>{t("recoveryJobsRefreshed")}</p>}
                {jobReconciliation === "failed" && (
                  <>
                    <p>{t("recoveryJobsRefreshFailed")}</p>
                    <button
                      type="button"
                      className="min-h-11 rounded-lg border border-warning/30 bg-white px-3 text-xs font-extrabold text-warning-text hover:bg-warning-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                      onClick={() => void reconcileJobHistory()}
                    >
                      {t("refreshData")}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </Dialog>
      )}
    </div>
  );
}
