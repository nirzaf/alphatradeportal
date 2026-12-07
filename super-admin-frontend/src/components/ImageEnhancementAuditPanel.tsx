import { RequestError } from "@alphatrade/shared/api";
import { queryPage, useOperationalQuery } from "@/hooks/useOperationalQuery";
import {
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  ExternalLink,
  Image as ImageIcon,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import * as api from "@/api/superAdmin";
import { useSuperAdminImageAudit } from "@/hooks/useSuperAdminData";

const PAGE_SIZE = 25;

function formatDate(value: string | null) {
  if (!value) return "—";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? "—"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(
        parsed,
      );
}

function formatDiagnosticDate(value: string) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "Unknown time";
  return `${new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(parsed)} UTC`;
}

function modelLabel(value: string | null) {
  if (!value) return "Not recorded";
  if (value.startsWith("mai-")) return "Microsoft MAI";
  if (value.startsWith("gemini-")) return "Google Gemini";
  return value;
}

function enhancementStatusLabel(status: string) {
  if (status === "ready" || status === "pending_approval") return "Completed · ready for review";
  return status.replaceAll("_", " ");
}

function verificationClasses(status: api.ImageEnhancementVerificationStatus) {
  if (status === "verified") return "border-success/30 bg-success-soft text-success-text";
  if (status === "mismatch") return "border-error/30 bg-error-soft text-error-text";
  return "border-border bg-surface-subtle text-ink-muted";
}

function VerificationBadge({ item }: { item: api.ImageEnhancementAuditItem }) {
  const verified = item.modelVerificationStatus === "verified";
  const Icon = verified ? ShieldCheck : ShieldAlert;
  return (
    <div
      className={`rounded-lg border px-3 py-2 text-[11px] leading-relaxed ${verificationClasses(item.modelVerificationStatus)}`}
    >
      <div className="flex items-center gap-1.5 font-extrabold capitalize">
        <Icon size={14} aria-hidden="true" />
        {item.modelVerificationStatus}
      </div>
      <p className="m-0 mt-1">
        {verified
          ? "Verified from the queued model and the provider call"
          : "Model provenance is not verified for this run"}
      </p>
      {item.modelVerificationMethods.length > 0 && (
        <p className="m-0 mt-1 opacity-80">Evidence: {item.modelVerificationMethods.join(" · ")}</p>
      )}
    </div>
  );
}

function Preview({ url, alt, label }: { url: string | null; alt: string; label: string }) {
  if (!url) {
    return (
      <div className="grid aspect-square place-items-center rounded-lg border border-dashed border-border bg-surface-subtle text-[11px] text-ink-muted">
        Unavailable
      </div>
    );
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="group relative block overflow-hidden rounded-lg border border-border bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
      aria-label={`Open ${label} image in a new tab`}
    >
      <img
        src={url}
        alt={alt}
        loading="lazy"
        className="aspect-square w-full object-contain transition-transform duration-200 group-hover:scale-[1.02]"
      />
      <span className="absolute bottom-2 right-2 inline-flex min-h-9 items-center gap-1 rounded-full bg-ink/80 px-2.5 text-[10px] font-bold text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
        <ExternalLink size={12} aria-hidden="true" />
        Open
      </span>
    </a>
  );
}

export default function ImageEnhancementAuditPanel() {
  const [route, updateRoute] = useOperationalQuery("imageAudit", {
    Page: "1",
    Search: "",
    Model: "",
    Status: "",
  });
  const page = queryPage(route.Page);
  const search = route.Search;
  const model = route.Model;
  const status = route.Status;
  const setPage = (value: number) => updateRoute({ Page: String(value) });
  const auditQuery = useSuperAdminImageAudit({
    page,
    limit: PAGE_SIZE,
    search,
    model,
    status,
  });
  const request = auditQuery.error instanceof RequestError ? auditQuery.error : undefined;
  const denied = request?.status === 401 || request?.status === 403;
  const report = denied ? undefined : auditQuery.data;
  const loading = auditQuery.isFetching;
  const error = auditQuery.error
    ? [
        denied
          ? "Access is unavailable."
          : request?.status === 422
            ? "Review the page, status, model, and search filters."
            : "Could not load image enhancement audit records.",
        report ? "Showing the last loaded information." : "",
        request?.requestId ? `Reference: ${request.requestId}` : "",
      ]
        .filter(Boolean)
        .join(" ")
    : "";
  const loadAudit = () => void auditQuery.refetch();

  const updateFilter = (key: "Search" | "Model" | "Status", value: string) => {
    updateRoute({ [key]: value, Page: "1" }, key === "Search");
  };

  return (
    <section
      className="mt-4 overflow-hidden rounded-xl border border-border bg-white shadow-sm"
      aria-labelledby="enhancement-audit-title"
    >
      <header className="flex flex-col gap-3 border-b border-border p-5 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="mb-2 flex items-center gap-2 text-brand-dark">
            <ImageIcon size={18} aria-hidden="true" />
            <span className="text-[11px] font-extrabold uppercase tracking-[0.14em]">
              Image provenance
            </span>
          </div>
          <h2 id="enhancement-audit-title" className="m-0 font-display text-lg font-extrabold">
            Enhancement audit
          </h2>
          <p className="m-0 mt-1 max-w-2xl text-xs leading-relaxed text-ink-muted">
            Review the model requested, the model executed, and the provider evidence for every
            product and Media Gallery enhancement.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAudit()}
          disabled={loading}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-border bg-white px-4 text-xs font-extrabold text-ink transition-colors hover:border-brand hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed disabled:opacity-60"
        >
          <RefreshCw
            size={15}
            aria-hidden="true"
            className={loading ? "animate-spin" : undefined}
          />
          {loading ? "Loading" : "Refresh"}
        </button>
      </header>

      <form
        className="flex flex-wrap items-end gap-2.5 border-b border-border bg-surface-subtle p-4"
        onSubmit={(event) => {
          event.preventDefault();
          setPage(1);
        }}
      >
        <label
          className="grid min-w-[220px] flex-[2] gap-1 text-[11px] font-extrabold text-ink-muted"
          htmlFor="enhancement-audit-search"
        >
          Search
          <input
            id="enhancement-audit-search"
            name="enhancement-audit-search"
            autoComplete="off"
            value={search}
            onChange={(event) => updateFilter("Search", event.target.value)}
            placeholder="Product, title, or filename"
            className="min-h-11 rounded-lg border border-border bg-white px-3 text-sm text-ink outline-none transition focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/20"
          />
        </label>
        <label
          className="grid min-w-[180px] flex-1 gap-1 text-[11px] font-extrabold text-ink-muted"
          htmlFor="enhancement-audit-model"
        >
          Model
          <select
            id="enhancement-audit-model"
            name="enhancement-audit-model"
            value={model}
            onChange={(event) => updateFilter("Model", event.target.value)}
            className="min-h-11 rounded-lg border border-border bg-white px-3 text-sm text-ink outline-none transition focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/20"
          >
            <option value="">All models</option>
            <option value="gemini-3.1-flash-lite-image">Gemini 3.1 Flash Lite Image</option>
            <option value="gemini-3.1-flash-image">Gemini 3.1 Flash Image</option>
            <option value="gemini-3.1-flash-lite-preview">Gemini 3.1 Flash Lite Preview</option>
            <option value="mai-image-2-5-flash">MAI Image 2.5 Flash</option>
            <option value="mai-image-2-6-flash">MAI Image 2.6 Flash (Preview)</option>
          </select>
        </label>
        <label
          className="grid min-w-[160px] flex-1 gap-1 text-[11px] font-extrabold text-ink-muted"
          htmlFor="enhancement-audit-status"
        >
          Verification
          <select
            id="enhancement-audit-status"
            name="enhancement-audit-status"
            value={status}
            onChange={(event) => updateFilter("Status", event.target.value)}
            className="min-h-11 rounded-lg border border-border bg-white px-3 text-sm text-ink outline-none transition focus-visible:border-brand focus-visible:ring-2 focus-visible:ring-brand/20"
          >
            <option value="">All statuses</option>
            <option value="verified">Verified</option>
            <option value="pending">Pending</option>
            <option value="unverified">Unverified</option>
            <option value="mismatch">Mismatch</option>
          </select>
        </label>
        <button
          type="submit"
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-brand bg-brand px-4 text-xs font-extrabold text-white transition-colors hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60"
        >
          <RefreshCw size={15} aria-hidden="true" />
          Apply filters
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

      {loading && !report ? (
        <div
          className="grid min-h-40 place-items-center p-5 text-sm font-semibold text-ink-muted"
          role="status"
        >
          Loading enhancement audit…
        </div>
      ) : report && report.items.length > 0 ? (
        <>
          <div className="grid grid-cols-1 gap-4 p-4 lg:grid-cols-2">
            {report.items.map((item) => (
              <article
                key={`${item.sourceType}-${item.imageId}-${item.jobId ?? "legacy"}`}
                className="rounded-xl border border-border bg-white p-4 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="m-0 text-[10px] font-extrabold uppercase tracking-[0.12em] text-ink-muted">
                      {item.sourceType === "product" ? "Product image" : "Media Gallery"}
                    </p>
                    <h3 className="m-0 mt-1 font-display text-base font-extrabold text-ink">
                      {item.label}
                    </h3>
                    <p className="m-0 mt-1 text-[11px] text-ink-muted">
                      Image #{item.imageId}
                      {item.jobId ? ` · Job #${item.jobId}` : " · Legacy record"}
                    </p>
                  </div>
                  <span className="rounded-full border border-border bg-surface-subtle px-2.5 py-1 text-[11px] font-bold capitalize text-ink-muted">
                    {enhancementStatusLabel(item.status)}
                  </span>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3">
                  <div>
                    <p className="m-0 mb-1 text-[10px] font-extrabold uppercase tracking-[0.1em] text-ink-muted">
                      Original
                    </p>
                    <Preview
                      url={item.originalUrl}
                      alt={`${item.label} original`}
                      label="original"
                    />
                  </div>
                  <div>
                    <p className="m-0 mb-1 text-[10px] font-extrabold uppercase tracking-[0.1em] text-ink-muted">
                      Candidate output
                    </p>
                    <Preview
                      url={item.candidateUrl || item.outputUrl}
                      alt={`${item.label} candidate output`}
                      label="candidate output"
                    />
                  </div>
                </div>
                {item.approvedUrl && item.approvedUrl !== item.candidateUrl && (
                  <div className="mt-3 rounded-lg border border-success/20 bg-success-soft p-3">
                    <p className="m-0 mb-2 text-[10px] font-extrabold uppercase tracking-[0.1em] text-success-text">
                      Approved output
                    </p>
                    <Preview
                      url={item.approvedUrl}
                      alt={`${item.label} approved output`}
                      label="approved output"
                    />
                  </div>
                )}
                <dl className="mt-4 grid grid-cols-1 gap-2 rounded-lg bg-surface-subtle p-3 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-ink-muted">Requested model</dt>
                    <dd className="m-0 mt-0.5 break-all font-bold text-ink">
                      {modelLabel(item.requestedModel)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Executed model</dt>
                    <dd className="m-0 mt-0.5 break-all font-bold text-ink">
                      {modelLabel(item.executedModel)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Provider</dt>
                    <dd className="m-0 mt-0.5 font-bold text-ink">
                      {item.provider ?? "Not recorded"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Provider response</dt>
                    <dd className="m-0 mt-0.5 break-all font-bold text-ink">
                      {item.providerModel ?? "No model echo"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Attempts</dt>
                    <dd className="m-0 mt-0.5 font-bold text-ink">{item.attempts}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Created</dt>
                    <dd className="m-0 mt-0.5 font-bold text-ink">{formatDate(item.createdAt)}</dd>
                  </div>
                  {item.processedAt && (
                    <div>
                      <dt className="text-ink-muted">Processed</dt>
                      <dd className="m-0 mt-0.5 font-bold text-ink">
                        {formatDate(item.processedAt)}
                      </dd>
                    </div>
                  )}
                  {item.reviewedAt && (
                    <div>
                      <dt className="text-ink-muted">Reviewed</dt>
                      <dd className="m-0 mt-0.5 font-bold text-ink">
                        {formatDate(item.reviewedAt)}
                      </dd>
                    </div>
                  )}
                </dl>
                <div className="mt-3">
                  <VerificationBadge item={item} />
                </div>
                {item.lastError && (
                  <div
                    className="m-0 mt-3 rounded-lg border border-error/20 bg-error-soft px-3 py-2 text-xs text-error-text"
                    role="alert"
                  >
                    <p className="m-0 font-bold">{item.lastError}</p>
                    <p className="m-0 mt-1">
                      {item.lastError === "IMAGE_DISPATCH_UNCERTAIN"
                        ? "The provider may already have received this request. Do not reprocess until you have reviewed its current audit status."
                        : "Review this image’s status and retained diagnostics before starting another request."}
                    </p>
                  </div>
                )}
                {item.lastError && item.attemptDiagnostics.length === 0 && (
                  <p className="m-0 mt-2 text-xs text-ink-muted">
                    No per-attempt diagnostics were retained. This failure may predate diagnostic
                    capture or have occurred before provider processing.
                  </p>
                )}
                {item.attemptDiagnostics.length > 0 && (
                  <details
                    open={Boolean(item.lastError && item.attemptDiagnostics.length > 0)}
                    className="mt-3 rounded-lg border border-border bg-surface-subtle px-3 py-2"
                  >
                    <summary className="cursor-pointer py-1 text-xs font-bold text-ink">
                      Recent attempt diagnostics ({item.attemptDiagnostics.length})
                    </summary>
                    <p className="m-0 mt-1 text-xs text-ink-muted">
                      Up to 10 recent failures. Provider messages, prompts, credentials, and image
                      data are not retained here.
                    </p>
                    <ol className="m-0 mt-2 list-decimal space-y-2 pl-5 text-xs text-ink">
                      {item.attemptDiagnostics.map((diagnostic, index) => (
                        <li key={`${diagnostic.attempt}-${diagnostic.occurredAt}-${index}`}>
                          <span className="font-bold">
                            Attempt {diagnostic.attempt}: {diagnostic.errorCode}
                          </span>
                          <span className="text-ink-muted">
                            {` · ${diagnostic.stage} · ${diagnostic.attemptDurationMs} ms · ${formatDiagnosticDate(diagnostic.occurredAt)}`}
                          </span>
                          {(diagnostic.providerHttpStatus !== null ||
                            diagnostic.providerErrorCode ||
                            diagnostic.providerRequestId) && (
                            <dl className="mt-1 grid grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-2">
                              {diagnostic.providerHttpStatus !== null && (
                                <div>
                                  <dt className="inline text-ink-muted">HTTP status: </dt>
                                  <dd className="m-0 inline font-semibold">
                                    {diagnostic.providerHttpStatus}
                                  </dd>
                                </div>
                              )}
                              {diagnostic.providerErrorCode && (
                                <div>
                                  <dt className="inline text-ink-muted">Provider code: </dt>
                                  <dd className="m-0 inline font-semibold">
                                    {diagnostic.providerErrorCode}
                                  </dd>
                                </div>
                              )}
                              {diagnostic.providerRequestId && (
                                <div className="sm:col-span-2">
                                  <dt className="inline text-ink-muted">Provider request ID: </dt>
                                  <dd className="m-0 inline break-all font-mono">
                                    {diagnostic.providerRequestId}
                                  </dd>
                                </div>
                              )}
                              {diagnostic.providerDurationMs !== null && (
                                <div>
                                  <dt className="inline text-ink-muted">Provider duration: </dt>
                                  <dd className="m-0 inline font-semibold">
                                    {diagnostic.providerDurationMs} ms
                                  </dd>
                                </div>
                              )}
                            </dl>
                          )}
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
              </article>
            ))}
          </div>
          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3.5 text-xs text-ink-muted">
            <span>
              Showing {(report.page - 1) * report.limit + 1}–
              {Math.min(report.page * report.limit, report.totalCount)} of {report.totalCount}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Previous audit page"
                disabled={page <= 1 || loading}
                onClick={() => setPage(Math.max(1, page - 1))}
                className="inline-flex size-11 items-center justify-center rounded-lg border border-border bg-white text-ink transition hover:border-brand hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronLeft size={16} aria-hidden="true" />
              </button>
              <span
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg bg-brand px-3 font-extrabold text-white"
                aria-current="page"
              >
                {report.page}
              </span>
              <button
                type="button"
                aria-label="Next audit page"
                disabled={!report.nextPage || loading}
                onClick={() => report.nextPage && setPage(report.nextPage)}
                className="inline-flex size-11 items-center justify-center rounded-lg border border-border bg-white text-ink transition hover:border-brand hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </div>
          </footer>
        </>
      ) : !error ? (
        <div className="grid min-h-40 place-items-center p-5 text-center text-sm text-ink-muted">
          <div>
            <ImageIcon size={22} className="mx-auto mb-2 text-ink-subtle" aria-hidden="true" />
            <p className="m-0">No image enhancement audit records match these filters.</p>
          </div>
        </div>
      ) : null}
    </section>
  );
}
