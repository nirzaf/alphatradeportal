import { useLanguage } from "@alphatrade/shared";
import type { FacebookPublishingController } from "@/hooks/useFacebookPublishing";

type Props = {
  controller: FacebookPublishingController;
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
  const statusStyle =
    status === "ready"
      ? "border-emerald-200 bg-emerald-50 text-emerald-900"
      : "border-amber-200 bg-amber-50 text-amber-950";

  return (
    <section
      className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
      aria-labelledby="facebook-connection-centre-title"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h5 id="facebook-connection-centre-title" className="font-bold text-ink">
            {t("facebookConnectionCentreTitle")}
          </h5>
          <p className="break-words text-sm text-slate-700">{page.pageName}</p>
        </div>
        <button
          type="button"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
          className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 disabled:opacity-50"
        >
          {query.isFetching ? t("loading") : t("facebookTestConnection")}
        </button>
      </div>

      {query.isPending && !health ? (
        <p role="status" className="text-sm text-slate-600">
          {t("facebookHealthChecking")}
        </p>
      ) : query.isError && !health ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm font-semibold text-amber-900">
            {t("facebookHealthReadFailed")}
          </p>
          <button
            type="button"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
            className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700 disabled:opacity-50"
          >
            {t("retry")}
          </button>
        </div>
      ) : health ? (
        <>
          <div className={`rounded-lg border p-3 ${statusStyle}`}>
            <p className="font-semibold">{statusLabel}</p>
            <p className="mt-1 text-sm">{t("facebookHealthNoMetaApprovalClaim")}</p>
            {stale && <p className="mt-1 text-sm font-semibold">{t("facebookHealthStale")}</p>}
          </div>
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
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="font-semibold text-slate-700">
                {t("facebookHealthConnectionChanged")}
              </dt>
              <dd className="break-words text-slate-600">
                {formatDate(page.connectionUpdatedAt, language, unknown)}
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-700">{t("facebookHealthLastChecked")}</dt>
              <dd className="break-words text-slate-600">
                {formatDate(health.checkedAt, language, unknown)}
              </dd>
            </div>
          </dl>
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
          {acknowledgementRequired && (
            <label className="flex min-h-11 items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={(event) => onAcknowledgedChange(event.target.checked)}
                className="mt-1 size-4 shrink-0 accent-amber-700"
              />
              <span>{t("facebookHealthAcknowledgeUnverified")}</span>
            </label>
          )}
        </>
      ) : null}
    </section>
  );
}
