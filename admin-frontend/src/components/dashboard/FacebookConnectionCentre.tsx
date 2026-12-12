import { useLanguage } from "@alphatrade/shared";
import type { FacebookPublishingController } from "@/hooks/useFacebookPublishing";

type Props = {
  controller: FacebookPublishingController;
  compact?: boolean;
  acknowledgementRequired: boolean;
  acknowledged: boolean;
  onAcknowledgedChange: (value: boolean) => void;
};

const statusCopy = {
  ready: "facebookHealthReady",
  not_configured: "facebookHealthNotConfigured",
  reconnect_required: "facebookHealthReconnectRequired",
  permission_missing: "facebookHealthPermissionMissing",
  provider_unavailable: "facebookHealthProviderUnavailable",
  unverified: "facebookHealthUnverified",
} as const;

const checkCopy = {
  configuration: "facebookHealthCheckConfiguration",
  stored_authorization: "facebookHealthCheckStoredAuthorization",
  app_identity: "facebookHealthCheckAppIdentity",
  page_identity: "facebookHealthCheckPageIdentity",
  token_validity: "facebookHealthCheckTokenValidity",
  publish_permission: "facebookHealthCheckPublishPermission",
  expiry: "facebookHealthCheckExpiry",
} as const;

const stateCopy = {
  passed: "facebookHealthCheckPassed",
  failed: "facebookHealthCheckFailed",
  unknown: "facebookHealthCheckUnknown",
  not_applicable: "facebookHealthCheckNotApplicable",
} as const;

function formatDate(value: string | null | undefined, locale: string, unknown: string): string {
  if (!value) return unknown;
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? unknown
    : new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export default function FacebookConnectionCentre({
  controller,
  compact,
  acknowledgementRequired,
  acknowledged,
  onAcknowledgedChange,
}: Props) {
  const { t, language } = useLanguage();
  const page = controller.selectedPage;
  const query = controller.healthQuery;
  const health = query.data;
  if (!page) return null;

  const stale = query.isStale || (query.isError && Boolean(health));
  const unknown = t("unknown");
  const status = health?.status;
  const statusLabel = status ? t(statusCopy[status]) : null;
  const checking = query.isPending || query.isFetching;
  const needsRefresh = query.isError || stale || !health;
  const statusStyle =
    status === "ready" && !stale && !checking
      ? "border-emerald-200 bg-emerald-50 text-emerald-900"
      : "border-amber-200 bg-amber-50 text-amber-950";

  const acknowledgement = acknowledgementRequired && (
    <label className="flex min-h-11 items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
      <input
        type="checkbox"
        checked={acknowledged}
        onChange={(event) => onAcknowledgedChange(event.target.checked)}
        className="mt-1 size-4 shrink-0 accent-amber-700"
      />
      <span>{t("facebookHealthAcknowledgeUnverified")}</span>
    </label>
  );
  const checkStatus = (
    <button
      type="button"
      disabled={checking}
      className="min-h-11 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 disabled:opacity-50"
      onClick={() => void (query.isError ? controller.invalidateAfterChange() : query.refetch())}
    >
      {t("facebookTestConnection")}
    </button>
  );
  const summary = (
    <p
      role={query.isError ? "alert" : "status"}
      className={`min-w-0 rounded-lg border px-3 py-2 text-sm font-semibold ${checking ? "border-slate-200 bg-slate-50 text-slate-600" : statusStyle}`}
    >
      {checking
        ? t("facebookHealthChecking")
        : query.isError
          ? t("facebookHealthReadFailed")
          : needsRefresh
            ? t("facebookHealthStale")
            : statusLabel}
    </p>
  );

  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {summary}
        {(!compact || (!checking && (needsRefresh || acknowledgementRequired))) && checkStatus}
      </div>
      {!checking && !needsRefresh && acknowledgement}
      {!compact && health && (
        <>
          {status === "not_configured" && (
            <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
              <a
                href="https://business.facebook.com/settings/"
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-11 inline-flex items-center font-semibold underline"
              >
                {t("facebookOpenBusinessSettings")}
              </a>
              <a
                href="https://developers.facebook.com/apps/"
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-11 inline-flex items-center font-semibold underline"
              >
                {t("facebookOpenDeveloperDashboard")}
              </a>
            </div>
          )}
          <p className="text-slate-600">
            {t("facebookHealthLastChecked")} · {formatDate(health.checkedAt, language, unknown)}
          </p>
          <details
            key={page.pageId}
            open={status !== "ready" || needsRefresh}
            className="rounded-lg border border-slate-200 px-3"
          >
            <summary className="min-h-11 cursor-pointer py-3 font-semibold text-ink">
              {t("facebookHealthChecksLabel")}
            </summary>
            <p className="mb-2 text-slate-600">{t("facebookHealthNoMetaApprovalClaim")}</p>
            <p className="mb-2 text-slate-600">
              {t("facebookHealthConnectionChanged")} ·{" "}
              {formatDate(page.connectionUpdatedAt, language, unknown)}
            </p>
            <ul className="space-y-1 text-sm" aria-label={t("facebookHealthChecksLabel")}>
              {health.checks.map((check) => (
                <li
                  key={check.key}
                  className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 border-t border-slate-100 pt-2"
                >
                  <span>{t(checkCopy[check.key])}</span>
                  <span className="font-semibold">{t(stateCopy[check.state])}</span>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </div>
  );
}
