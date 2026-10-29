import { useCallback, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  getSecuritySummary,
  getRecordedActivity,
  type AccessRole,
  type SecurityTarget,
} from "../../api/access";
import { useEffectiveAccess } from "../../hooks/useEffectiveAccess";
import { useLanguage } from "../../i18n";
import AccountSecurityPanel, { securityErrorKey } from "./AccountSecurityPanel";
import UserAccessEditor from "./UserAccessEditor";
export default function UserSecurityDetails({
  target,
  roles = [],
  canEdit = false,
  onDirtyChange,
}: {
  target: SecurityTarget;
  roles?: AccessRole[];
  canEdit?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t, formatDateTime } = useLanguage();
  const own = useEffectiveAccess();
  const [tab, setTab] = useState<"overview" | "access" | "sessions" | "activity">("overview");
  const [dirty, setDirty] = useState(false);
  const [page, setPage] = useState(1);
  const updateDirty = useCallback(
    (value: boolean) => {
      setDirty(value);
      onDirtyChange?.(value);
    },
    [onDirtyChange],
  );
  const targetKey = target.kind === "own" ? "own" : `${target.kind}:${target.id}`;
  useEffect(() => {
    setTab("overview");
    setDirty(false);
    setPage(1);
    onDirtyChange?.(false);
  }, [own.principalKey, targetKey, onDirtyChange]);
  const summary = useQuery({
    queryKey: ["security-summary", own.principalKey, targetKey],
    enabled: own.state === "ready",
    queryFn: ({ signal }) => getSecuritySummary(target, signal),
    retry: false,
    refetchOnWindowFocus: "always",
  });
  const activityAllowed =
    summary.data?.activity_availability === "available" &&
    (target.kind !== "staff" || own.can("staff.audit.read"));
  const activity = useQuery({
    queryKey: ["security-activity", own.principalKey, targetKey, page],
    enabled: tab === "activity" && activityAllowed && !summary.isError,
    queryFn: ({ signal }) => getRecordedActivity(target, page, signal),
    retry: false,
  });
  return (
    <div className="space-y-4">
      <nav className="flex flex-wrap gap-2" aria-label={t("securityTitle")}>
        {(["overview", "access", "sessions", "activity"] as const).map((value) => (
          <button
            key={value}
            className="min-h-11 rounded-lg border px-3 font-bold"
            aria-current={value === tab ? "page" : undefined}
            onClick={() => {
              if (dirty && !window.confirm(t("accessUnsaved"))) return;
              setDirty(false);
              onDirtyChange?.(false);
              setTab(value);
            }}
          >
            {t(
              value === "overview"
                ? "securityOverview"
                : value === "access"
                  ? "securityAccess"
                  : value === "sessions"
                    ? "securitySessions"
                    : "securityActivity",
            )}
          </button>
        ))}
      </nav>
      {summary.isPending && <p role="status">{t("loading")}</p>}
      {summary.isError && (
        <div role="alert">
          <p>{t(securityErrorKey(summary.error))}</p>
          <button
            className="min-h-11 border rounded-lg px-4"
            onClick={() => void summary.refetch()}
          >
            {t("retry")}
          </button>
        </div>
      )}
      {summary.data && !summary.isError && own.state === "ready" && (
        <>
          {tab === "overview" && (
            <dl className="grid gap-3 sm:grid-cols-2">
              {[
                [t("staffName"), summary.data.name ?? t("notProvided")],
                [t("emailAddress"), summary.data.email ?? t("notProvided")],
                [t("accessPersona"), summary.data.portal_role ?? t("notProvided")],
                [t("status"), summary.data.status ?? t("notProvided")],
                [t("accessRole"), summary.data.access?.access_role?.name ?? t("notProvided")],
                [
                  t("securityLastActive"),
                  summary.data.last_active_at
                    ? formatDateTime(summary.data.last_active_at)
                    : t("notProvided"),
                ],
                [
                  t("securitySessions"),
                  summary.data.active_session_count ??
                    t(
                      summary.data.sessions_availability === "not_authorized"
                        ? "securityNotAuthorized"
                        : "securityUnavailable",
                    ),
                ],
                [
                  t("securityActions30d"),
                  summary.data.audited_actions_30d ??
                    t(
                      summary.data.activity_availability === "not_authorized"
                        ? "securityNotAuthorized"
                        : "securityUnavailable",
                    ),
                ],
                [t("securityAsOf"), formatDateTime(summary.data.as_of)],
              ].map(([label, value]) => (
                <div key={String(label)}>
                  <dt className="text-sm text-slate-600">{label}</dt>
                  <dd className="font-bold break-words">{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {tab === "access" && (
            <UserAccessEditor
              target={target}
              roles={roles}
              canEdit={canEdit}
              onDirtyChange={updateDirty}
            />
          )}
          {tab === "sessions" &&
            (summary.data.sessions_availability === "available" ? (
              <AccountSecurityPanel
                target={target}
                canRevoke={target.kind !== "staff" || own.can("staff.sessions.revoke")}
              />
            ) : (
              <p>
                {t(
                  summary.data.sessions_availability === "not_authorized"
                    ? "securityNotAuthorized"
                    : "securityUnavailable",
                )}
              </p>
            ))}
          {tab === "activity" && (
            <>
              <p className="text-sm text-slate-600">{t("securityActivityScope")}</p>
              {!activityAllowed && (
                <p>
                  {t(
                    summary.data.activity_availability === "not_authorized"
                      ? "securityNotAuthorized"
                      : "securityUnavailable",
                  )}
                </p>
              )}
              {activityAllowed && activity.isPending && <p role="status">{t("loading")}</p>}
              {activity.isError && <p role="alert">{t(securityErrorKey(activity.error))}</p>}
              {activityAllowed && activity.data && !activity.isError && (
                <>
                  <ul className="space-y-3">
                    {activity.data.items.map((item) => (
                      <li
                        className="rounded-xl border p-3 break-words"
                        key={`${item.source}:${item.id}`}
                      >
                        <strong>{item.event_type}</strong>
                        <p>
                          {item.source} · {item.outcome} · {formatDateTime(item.created_at)}
                        </p>
                        <p>{item.reason}</p>
                      </li>
                    ))}
                  </ul>
                  {activity.data.total === 0 && <p>{t("securityActivityEmpty")}</p>}
                  <div className="flex gap-3">
                    <button
                      className="min-h-11 border rounded-lg px-4"
                      disabled={page === 1}
                      onClick={() => setPage(page - 1)}
                    >
                      {t("paginationPrevious")}
                    </button>
                    <button
                      className="min-h-11 border rounded-lg px-4"
                      disabled={page * activity.data.limit >= activity.data.total}
                      onClick={() => setPage(page + 1)}
                    >
                      {t("paginationNext")}
                    </button>
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
