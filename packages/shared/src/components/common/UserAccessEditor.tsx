import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getTargetAccess,
  replaceTargetAccess,
  type AccessRole,
  type AccessOverride,
  type SecurityTarget,
} from "../../api/access";
import { useEffectiveAccess } from "../../hooks/useEffectiveAccess";
import { useLanguage, isTranslationKey, type TranslationKey } from "../../i18n";
import AsyncButton from "./AsyncButton";
import SecurityStepUp from "./SecurityStepUp";
import { securityErrorKey } from "./AccountSecurityPanel";
export function permissionLabel(key: string, t: ReturnType<typeof useLanguage>["t"]) {
  const translation = `permission_${key.replaceAll(".", "_")}`;
  return isTranslationKey(translation) ? t(translation) : key;
}
export default function UserAccessEditor({
  target,
  roles,
  canEdit,
  onDirtyChange,
}: {
  target: SecurityTarget;
  roles: AccessRole[];
  canEdit: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t } = useLanguage();
  const own = useEffectiveAccess();
  const client = useQueryClient();
  const targetKey = target.kind === "own" ? "own" : `${target.kind}:${target.id}`;
  const scope = `${own.principalKey}:${targetKey}`;
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const query = useQuery({
    queryKey: ["target-access", own.principalKey, targetKey],
    enabled: own.state === "ready",
    queryFn: ({ signal }) => getTargetAccess(target, signal),
    retry: false,
    refetchOnWindowFocus: "always",
  });
  const [draft, setDraft] = useState<{
    version: number;
    roleId: number;
    overrides: AccessOverride[];
  } | null>(null);
  const [reason, setReason] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [stepUp, setStepUp] = useState(false);
  const [search, setSearch] = useState("");
  useEffect(() => {
    busy.current = false;
    setPending(false);
    setDraft(null);
    setReason("");
    setReviewed(false);
    setError(null);
    setSaved(false);
    setStepUp(false);
  }, [scope]);
  const effective = query.isError || own.state !== "ready" ? undefined : query.data;
  const roleId = draft?.roleId ?? effective?.access_role?.id ?? 0;
  const overrides = draft?.overrides ?? effective?.overrides ?? [];
  const selected = roles.find((role) => role.id === roleId);
  const assignable = roles.filter(
    (role) => role.base_role === effective?.portal_role && !role.archived_at,
  );
  const availableKeys = Array.from(new Set(assignable.flatMap((role) => role.permissions))).sort();
  const writable =
    canEdit && (target.kind !== "staff" || own.can("staff.manage")) && !query.isError;
  useEffect(() => {
    onDirtyChange?.(draft !== null || Boolean(reason.trim()));
    return () => onDirtyChange?.(false);
  }, [draft, reason, onDirtyChange]);
  useEffect(() => {
    if (!draft) return;
    const prevent = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [draft]);
  function change(next: { roleId?: number; overrides?: AccessOverride[] }) {
    if (!effective) return;
    setDraft({ version: draft?.version ?? effective.access_version, roleId, overrides, ...next });
    setReviewed(false);
    setSaved(false);
  }
  const normalizedOverrides = (items: AccessOverride[]) =>
    JSON.stringify(
      items
        .map((item) => ({
          permission: item.permission,
          effect: item.effect,
          reason: item.reason.trim(),
        }))
        .sort((left, right) => left.permission.localeCompare(right.permission)),
    );
  const changed = Boolean(
    effective &&
    (roleId !== effective.access_role?.id ||
      normalizedOverrides(overrides) !== normalizedOverrides(effective.overrides)),
  );
  const stale = Boolean(draft && effective && draft.version !== effective.access_version);
  async function save() {
    if (
      !draft ||
      !changed ||
      !writable ||
      !reviewed ||
      stale ||
      reason.trim().length < 10 ||
      !assignable.some((role) => role.id === draft.roleId) ||
      busy.current
    )
      return;
    if (
      draft.overrides.some(
        (item) => !availableKeys.includes(item.permission) || item.reason.trim().length < 10,
      )
    ) {
      setError("permissionInvalid");
      return;
    }
    const operationScope = scope;
    busy.current = true;
    setPending(true);
    setError(null);
    try {
      await replaceTargetAccess(target, {
        expected_version: draft.version,
        access_role_id: draft.roleId,
        overrides: draft.overrides,
        reason: reason.trim(),
      });
      if (!alive.current || currentScope.current !== operationScope) return;
      setDraft(null);
      setReason("");
      setReviewed(false);
      setSaved(true);
      await Promise.all([
        client.invalidateQueries({ queryKey: ["target-access"] }),
        client.invalidateQueries({ queryKey: ["effective-access"] }),
        client.invalidateQueries({ queryKey: ["security-summary"] }),
      ]);
    } catch (cause) {
      if (!alive.current || currentScope.current !== operationScope) return;
      setReviewed(false);
      const key = securityErrorKey(cause);
      setError(key);
      setStepUp(key === "accessStepUp");
    } finally {
      if (alive.current && currentScope.current === operationScope) {
        busy.current = false;
        setPending(false);
      }
    }
  }
  return (
    <section className="space-y-4" aria-label={t("securityAccess")}>
      {query.isPending && <p role="status">{t("loading")}</p>}
      {query.isError && <p role="alert">{t(securityErrorKey(query.error))}</p>}
      {effective && (
        <>
          <p>
            {t("accessPersona")}: {effective.portal_role} · {t("accessRole")}:{" "}
            {effective.access_role?.name ?? t("notProvided")} · {t("accessVersion")}:{" "}
            {effective.access_version}
          </p>
          <p>
            {t("accessPermissions")}:{" "}
            {effective.effective_permissions.map((key) => permissionLabel(key, t)).join(", ") ||
              t("notProvided")}
          </p>
          <ul>
            {effective.restrictions.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          {writable && ["admin", "catalog_staff"].includes(effective.portal_role) && (
            <>
              <label className="block font-bold">
                {t("accessRole")}
                <select
                  className="block w-full min-h-11 border rounded-lg px-3"
                  value={roleId}
                  onChange={(event) => change({ roleId: Number(event.target.value) })}
                >
                  {!assignable.some((role) => role.id === roleId) && (
                    <option value={roleId}>
                      {effective.access_role?.name ?? t("notProvided")}
                    </option>
                  )}
                  {assignable.map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name} · {t("accessVersion")} {role.version}
                    </option>
                  ))}
                </select>
              </label>
              <details className="border rounded-xl p-3">
                <summary className="min-h-11 cursor-pointer font-bold">
                  {t("accessExceptions")}
                </summary>
                <label className="block">
                  {t("permissionSearch")}
                  <input
                    className="block w-full min-h-11 border rounded-lg px-3"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                </label>
                {Array.from(
                  new Set([...availableKeys, ...overrides.map((item) => item.permission)]),
                )
                  .filter((key) =>
                    `${key} ${permissionLabel(key, t)}`
                      .toLowerCase()
                      .includes(search.toLowerCase()),
                  )
                  .map((key) => {
                    const override = overrides.find((item) => item.permission === key);
                    return (
                      <div key={key} className="border-b py-3 space-y-2">
                        <label className="flex flex-wrap items-center justify-between gap-2">
                          <span>
                            {permissionLabel(key, t)}{" "}
                            <small>
                              ({key}) · {t("accessInherited")}:{" "}
                              {t(
                                selected?.permissions.includes(key) ? "accessAllow" : "accessDeny",
                              )}
                            </small>
                          </span>
                          <select
                            className="min-h-11 border rounded-lg px-3"
                            aria-label={permissionLabel(key, t)}
                            value={override?.effect ?? "inherit"}
                            onChange={(event) =>
                              change({
                                overrides: [
                                  ...overrides.filter((item) => item.permission !== key),
                                  ...(event.target.value === "inherit"
                                    ? []
                                    : [
                                        {
                                          permission: key,
                                          effect: event.target.value as "allow" | "deny",
                                          reason: override?.reason ?? "",
                                        },
                                      ]),
                                ],
                              })
                            }
                          >
                            <option value="inherit">{t("accessInherit")}</option>
                            {availableKeys.includes(key) && (
                              <option value="allow">{t("accessAllow")}</option>
                            )}
                            <option value="deny">{t("accessDeny")}</option>
                          </select>
                        </label>
                        {override && (
                          <label className="block">
                            {t("accessReason")}
                            <input
                              className="block w-full min-h-11 border rounded-lg px-3"
                              value={override.reason}
                              minLength={10}
                              maxLength={500}
                              onChange={(event) =>
                                change({
                                  overrides: overrides.map((item) =>
                                    item.permission === key
                                      ? { ...item, reason: event.target.value }
                                      : item,
                                  ),
                                })
                              }
                            />
                          </label>
                        )}
                      </div>
                    );
                  })}
              </details>
              <label className="block">
                {t("accessReason")}
                <textarea
                  className="block w-full min-h-24 border rounded-lg p-3"
                  minLength={10}
                  maxLength={500}
                  value={reason}
                  onChange={(event) => {
                    setReason(event.target.value);
                    setReviewed(false);
                  }}
                />
              </label>
              {draft && (
                <div className="border rounded-lg p-3 space-y-2">
                  <p>
                    {t("accessRole")}: {selected?.name} · {t("accessVersion")}: {draft.version}
                  </p>
                  <p>
                    {draft.overrides
                      .map(
                        (item) =>
                          `${permissionLabel(item.permission, t)}: ${t(item.effect === "allow" ? "accessAllow" : "accessDeny")}`,
                      )
                      .join(", ") || t("accessInherit")}
                  </p>
                  <label className="flex items-center gap-3 min-h-11">
                    <input
                      className="size-5"
                      type="checkbox"
                      checked={reviewed}
                      onChange={(event) => setReviewed(event.target.checked)}
                    />
                    {t("accessReview")}
                  </label>
                </div>
              )}
              <AsyncButton
                pending={pending}
                pendingLabel={t("submitting")}
                disabled={
                  !draft || !changed || !reviewed || stale || stepUp || reason.trim().length < 10
                }
                onClick={() => void save()}
              >
                {t("saveChanges")}
              </AsyncButton>
            </>
          )}
          {(stale || error === "accessConflict") && <p role="alert">{t("accessConflict")}</p>}
          {(stale || error) && (
            <button
              className="min-h-11 border rounded-lg px-4"
              onClick={async () => {
                const result = await query.refetch();
                if (result.data) {
                  setDraft((current) =>
                    current ? { ...current, version: result.data.access_version } : null,
                  );
                  setReviewed(false);
                  setError(null);
                }
              }}
            >
              {t("accessReload")}
            </button>
          )}
        </>
      )}
      {error && <p role="alert">{t(error)}</p>}
      {saved && <p role="status">{t("accessSaved")}</p>}
      {stepUp && (
        <SecurityStepUp
          onVerified={() => {
            setStepUp(false);
            setReviewed(false);
            setError(null);
          }}
        />
      )}
    </section>
  );
}
