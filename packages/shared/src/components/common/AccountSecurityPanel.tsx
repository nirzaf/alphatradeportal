import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getSessions,
  revokeSession,
  revokeOtherSessions,
  type SecurityTarget,
  type SessionItem,
  type SessionCommand,
} from "../../api/access";
import { RequestError } from "../../api/client";
import { useOptionalAuth } from "../../contexts/AuthContext";
import { isSupportSession } from "../../auth/support-session";
import { useEffectiveAccess } from "../../hooks/useEffectiveAccess";
import { useLanguage, type TranslationKey } from "../../i18n";
import Dialog from "./Dialog";
import AsyncButton from "./AsyncButton";
import SecurityStepUp from "./SecurityStepUp";
const pendingCommands = new Map<string, SessionCommand>();
const OWN: SecurityTarget = { kind: "own" };
const verification: Record<SessionItem["verification_state"], TranslationKey> = {
  normal: "sessionNormal",
  otp_required: "sessionOtpRequired",
  otp_verified: "sessionOtpVerified",
  elevated: "sessionElevated",
  elevation_required: "sessionElevationRequired",
};
export function securityErrorKey(error: unknown): TranslationKey {
  if (error instanceof RequestError) {
    if (error.code === "EMPTY_SECURITY_UPDATE") return "accessNoChanges";
    if (error.status === 409 || error.status === 428) return "accessConflict";
    if (/STEP_UP|ELEVATION|MFA_REQUIRED/.test(error.code ?? "")) return "accessStepUp";
    if (error.status === 403) return "securityNotAuthorized";
  }
  return "accessUnknown";
}
export default function AccountSecurityPanel({
  target = OWN,
  enabled = true,
  canRead = true,
  canRevoke = true,
}: {
  target?: SecurityTarget;
  enabled?: boolean;
  canRead?: boolean;
  canRevoke?: boolean;
}) {
  const { t, formatDateTime } = useLanguage();
  const auth = useOptionalAuth();
  const access = useEffectiveAccess();
  const client = useQueryClient();
  const [page, setPage] = useState(1);
  const staffRead = target.kind !== "staff" || access.can("staff.sessions.read");
  const staffRevoke = target.kind !== "staff" || access.can("staff.sessions.revoke");
  const allowed = enabled && canRead && staffRead && !isSupportSession() && Boolean(auth?.user);
  const targetKey = target.kind === "own" ? "own" : `${target.kind}:${target.id}`;
  const scope = `${access.principalKey}:${targetKey}`;
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const queryKey = ["security-sessions", access.principalKey, targetKey, page];
  const query = useQuery({
    queryKey,
    enabled: allowed,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: "always",
    queryFn: ({ signal }) => getSessions(target, page, signal),
  });
  const [command, setCommand] = useState<{
    session: SessionItem | null;
    body: SessionCommand;
  } | null>(null);
  const commandKey = (session: SessionItem | null) =>
    `${access.principalKey}:${targetKey}:${session?.id ?? "others"}`;
  const [reason, setReason] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const alive = useRef(true);
  const [message, setMessage] = useState<TranslationKey | null>(null);
  const [stepUp, setStepUp] = useState(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    busy.current = false;
    setPending(false);
    setCommand(null);
    setReason("");
    setConfirmation("");
    setMessage(null);
    setStepUp(false);
    setPage(1);
  }, [scope]);
  const canAct = allowed && canRevoke && staffRevoke && !query.isError;
  const requiredConfirmation = target.kind === "super-admin" ? `USER ${target.id}` : null;
  function begin(session: SessionItem | null) {
    const body = pendingCommands.get(commandKey(session)) ?? {
      operation_id: crypto.randomUUID(),
      reason: target.kind === "own" ? "Self-service session revocation" : "",
    };
    setCommand({ session, body });
    setReason(target.kind === "own" ? "" : body.reason);
    setConfirmation(body.confirmation ?? "");
    setMessage(pendingCommands.has(commandKey(session)) ? "sessionUnknown" : null);
  }
  async function submit() {
    if (
      !command ||
      busy.current ||
      !canAct ||
      (target.kind !== "own" && reason.trim().length < 10) ||
      (requiredConfirmation && confirmation !== requiredConfirmation)
    )
      return;
    const operationScope = scope;
    busy.current = true;
    setPending(true);
    setMessage(null);
    // Persist the exact command and operation UUID across an uncertain result.
    const body = {
      ...command.body,
      ...(target.kind !== "own" ? { reason: command.body.reason || reason.trim() } : {}),
      ...(requiredConfirmation ? { confirmation: command.body.confirmation ?? confirmation } : {}),
    };
    setCommand({ ...command, body });
    pendingCommands.set(commandKey(command.session), body);
    try {
      const result = command.session
        ? await revokeSession(target, command.session.id, body)
        : await revokeOtherSessions(body);
      if (!alive.current || currentScope.current !== operationScope) return;
      setMessage(
        result.outcome === "success"
          ? "sessionSucceeded"
          : result.outcome === "cleanup_pending"
            ? "sessionCleanupPending"
            : "sessionUnknown",
      );
      if (result.current_session_revoked && target.kind === "own") {
        await auth?.logout();
        return;
      }
      if (result.outcome !== "unknown") {
        pendingCommands.delete(commandKey(command.session));
        setCommand(null);
      }
      await client.invalidateQueries({ queryKey: ["security-sessions"] });
      await client.invalidateQueries({ queryKey: ["security-summary"] });
    } catch (error) {
      if (!alive.current || currentScope.current !== operationScope) return;
      if (error instanceof RequestError && [403, 409, 422, 428].includes(error.status)) {
        pendingCommands.delete(commandKey(command.session));
        setCommand({
          ...command,
          body: {
            operation_id: body.operation_id,
            reason: target.kind === "own" ? "Self-service session revocation" : "",
          },
        });
      }
      const key = securityErrorKey(error);
      setMessage(key === "accessUnknown" ? "sessionUnknown" : key);
      setStepUp(key === "accessStepUp");
    } finally {
      if (alive.current && currentScope.current === operationScope) {
        busy.current = false;
        setPending(false);
      }
    }
  }
  if (!allowed) return <p>{t("securityNotAuthorized")}</p>;
  return (
    <section className="space-y-4" aria-label={t("securitySessions")}>
      <header className="flex flex-wrap justify-between gap-3">
        <h3 className="font-bold">{t("securitySessions")}</h3>
        <button
          className="min-h-11 rounded-lg border px-4"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
        >
          {t("refresh")}
        </button>
      </header>
      {query.isPending && <p role="status">{t("loading")}</p>}
      {query.isError && (
        <p role="alert">
          {t(
            securityErrorKey(query.error) === "securityNotAuthorized"
              ? "securityNotAuthorized"
              : "securityUnavailable",
          )}
        </p>
      )}
      {query.data && !query.isError && (
        <>
          <p>
            {t("sessionCount", { count: query.data.active_session_count })} · {t("securityAsOf")}:{" "}
            {formatDateTime(query.data.as_of)}
          </p>
          {query.data.items.length === 0 && <p>{t("sessionEmpty")}</p>}
          <ul className="space-y-3">
            {query.data.items.map((session) => (
              <li key={session.id} className="rounded-xl border border-slate-200 p-4 space-y-2">
                <strong>{t(session.is_current ? "sessionCurrent" : "sessionOther")}</strong>
                {session.device_label && <p>{session.device_label}</p>}
                <p>
                  {t("sessionCreated")}: {formatDateTime(session.created_at)} ·{" "}
                  {t("sessionExpires")}: {formatDateTime(session.expires_at)}
                </p>
                <p>
                  {t(verification[session.verification_state])} ·{" "}
                  {t(session.portal_access_valid ? "sessionValid" : "sessionInvalid")}
                </p>
                {canAct && (
                  <button
                    className="min-h-11 rounded-lg border border-red-300 px-4 text-red-800"
                    onClick={() => begin(session)}
                  >
                    {t("sessionRevoke")}
                  </button>
                )}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-3">
            <button
              className="min-h-11 border rounded-lg px-4"
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
            >
              {t("paginationPrevious")}
            </button>
            <span className="self-center">{page}</span>
            <button
              className="min-h-11 border rounded-lg px-4"
              disabled={page * query.data.limit >= query.data.total}
              onClick={() => setPage(page + 1)}
            >
              {t("paginationNext")}
            </button>
          </div>
          {target.kind === "own" && canAct && (
            <button className="min-h-11 rounded-lg border px-4" onClick={() => begin(null)}>
              {t("signOutOtherSessions")}
            </button>
          )}
        </>
      )}
      {message && <p role="status">{t(message)}</p>}
      {command && (
        <Dialog
          title={t("sessionConfirm")}
          closeLabel={t("close")}
          onClose={() => {
            if (!pending) setCommand(null);
          }}
        >
          <p>{t(command.session?.is_current ? "sessionCurrent" : "sessionConfirm")}</p>
          {!canAct && <p role="alert">{t("securityNotAuthorized")}</p>}
          {target.kind !== "own" && (
            <label className="block">
              {t("accessReason")}
              <textarea
                className="block w-full min-h-24 border rounded-lg p-3"
                minLength={10}
                maxLength={500}
                value={reason}
                disabled={Boolean(command.body.reason)}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
          )}
          {requiredConfirmation && (
            <label className="block">
              {t("sessionConfirmation", { confirmation: requiredConfirmation })}
              <input
                className="block w-full min-h-11 border rounded-lg px-3"
                value={confirmation}
                disabled={Boolean(command.body.confirmation)}
                onChange={(event) => setConfirmation(event.target.value)}
              />
            </label>
          )}
          {message && <p role="alert">{t(message)}</p>}
          {stepUp && (
            <SecurityStepUp
              onVerified={() => {
                setStepUp(false);
                void query.refetch();
              }}
            />
          )}
          <AsyncButton
            pending={pending}
            pendingLabel={t("submitting")}
            disabled={
              !canAct ||
              stepUp ||
              (target.kind !== "own" && reason.trim().length < 10) ||
              Boolean(requiredConfirmation && confirmation !== requiredConfirmation)
            }
            onClick={() => void submit()}
          >
            {t("sessionRevoke")}
          </AsyncButton>
        </Dialog>
      )}
    </section>
  );
}
