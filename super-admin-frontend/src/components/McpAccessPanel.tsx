import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Clipboard, KeyRound, Plus, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { AsyncButton, Dialog, useLanguage, useUpdateBlocker } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import {
  createMcpAccessToken,
  listMcpAccessTokens,
  revokeMcpAccessToken,
  type IssuedMcpAccessToken,
  type McpAccessList,
  type McpAccessToken,
} from "@/api/mcpAccess";

type Props = { onStepUpRequired: () => void };

function requiresStepUp(error: unknown): boolean {
  return (
    error instanceof RequestError &&
    [
      "SUPER_ADMIN_STEP_UP_REQUIRED",
      "SUPER_ADMIN_ELEVATION_REQUIRED",
      "SUPER_ADMIN_ELEVATION_EXPIRED",
    ].includes(error.code ?? "")
  );
}

function isUncertain(error: unknown): boolean {
  return (
    !(error instanceof RequestError) ||
    error.code === "MCP_ACCESS_RESPONSE_INVALID" ||
    error.status === 0 ||
    error.status === 408 ||
    error.status >= 500
  );
}

function errorMessage(error: unknown): string {
  if (error instanceof RequestError) {
    if (requiresStepUp(error))
      return "Fresh Super Admin email verification is required. Complete verification, then return here and retry.";
    if (error.code === "MCP_ACCESS_ORIGIN_REJECTED")
      return "The request origin was rejected. Reload the Super Admin portal and try again.";
    if (error.status === 422)
      return "The label or typed confirmation is invalid. Review the form and try again.";
    if (error.status === 404)
      return "This token is no longer active. Refresh the list to confirm its current status.";
  }
  return "The access request failed. Review the request reference in system logs if the issue continues.";
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date);
}

export default function McpAccessPanel({ onStepUpRequired }: Props) {
  const { t } = useLanguage();
  const [data, setData] = useState<McpAccessList | null>(null);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [label, setLabel] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [issued, setIssued] = useState<IssuedMcpAccessToken | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<McpAccessToken | null>(null);
  const [revokeConfirmation, setRevokeConfirmation] = useState("");
  const [unknownCreateOutcome, setUnknownCreateOutcome] = useState(false);
  const [unknownRevokeId, setUnknownRevokeId] = useState<string | null>(null);
  const [copyNotice, setCopyNotice] = useState("");
  const busy = useRef(false);
  const tokenInput = useRef<HTMLInputElement>(null);
  const showOneTimeToken = issued !== null;
  useUpdateBlocker(showOneTimeToken, "volatile_work", "super_admin_mcp_token");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await listMcpAccessTokens();
      setData(result);
      setUnknownCreateOutcome(false);
      setUnknownRevokeId(null);
      return true;
    } catch (cause) {
      if (requiresStepUp(cause)) onStepUpRequired();
      setError(errorMessage(cause));
      return false;
    } finally {
      setLoading(false);
    }
  }, [onStepUpRequired]);

  useEffect(() => {
    void load();
  }, [load]);

  const createToken = async () => {
    if (busy.current || confirmation !== "CREATE MCP ACCESS TOKEN" || label.trim().length < 3)
      return;
    busy.current = true;
    setPending(true);
    setError("");
    setNotice("");
    try {
      const result = await createMcpAccessToken(label.trim());
      setIssued(result);
      setCopyNotice("");
      setLabel("");
      setConfirmation("");
      setCreateOpen(false);
      await load();
    } catch (cause) {
      if (requiresStepUp(cause)) onStepUpRequired();
      if (isUncertain(cause)) {
        setUnknownCreateOutcome(true);
        setCreateOpen(false);
        setConfirmation("");
      }
      setError(errorMessage(cause));
      if (isUncertain(cause))
        setNotice(
          "The token may have been created even though its secret was not received. Refresh the list and revoke any unexpected token before trying again.",
        );
    } finally {
      busy.current = false;
      setPending(false);
    }
  };

  const revokeToken = async () => {
    if (busy.current || !revokeTarget || revokeConfirmation !== "REVOKE MCP ACCESS TOKEN") return;
    busy.current = true;
    setPending(true);
    setError("");
    setNotice("");
    try {
      await revokeMcpAccessToken(revokeTarget.id);
      setData((current) =>
        current
          ? { ...current, items: current.items.filter((item) => item.id !== revokeTarget.id) }
          : current,
      );
      setNotice(`Access token “${revokeTarget.label}” was revoked.`);
      setRevokeTarget(null);
      setRevokeConfirmation("");
      setUnknownRevokeId(null);
    } catch (cause) {
      if (requiresStepUp(cause)) onStepUpRequired();
      if (isUncertain(cause)) {
        setUnknownRevokeId(revokeTarget.id);
        setRevokeTarget(null);
        setRevokeConfirmation("");
      }
      setError(errorMessage(cause));
      if (isUncertain(cause))
        setNotice(
          "The revoke outcome is unconfirmed. Refresh the list before deciding whether to retry.",
        );
    } finally {
      busy.current = false;
      setPending(false);
    }
  };

  const copy = async (value: string, labelText: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopyNotice(`${labelText} copied.`);
    } catch {
      tokenInput.current?.focus();
      tokenInput.current?.select();
      setCopyNotice(
        "Clipboard access is unavailable. The token is selected so you can copy it manually.",
      );
    }
  };

  const remoteConfig = issued
    ? `[mcp_servers.alphatrade]\nurl = "${issued.mcpUrl}"\nbearer_token_env_var = "ALPHA_TRADE_MCP_TOKEN"\ndefault_tools_approval_mode = "prompt"`
    : "";
  const canCreate = data !== null && !unknownCreateOutcome && !pending && !loading;
  const activeCount = data?.items.filter((token) => token.status === "active").length ?? 0;

  return (
    <div className="grid gap-5">
      <section className="rounded-xl border border-border bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex gap-3">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand-dark">
              <KeyRound size={21} aria-hidden="true" />
            </span>
            <div>
              <h2 className="m-0 text-lg font-black text-ink">MCP access</h2>
              <p className="mb-0 mt-1 max-w-3xl text-sm leading-6 text-ink-muted">
                Create a personal credential for Codex or another compatible agent. Every request
                uses your current Super Admin identity, session, permissions, email verification and
                audit trail.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-3 text-sm font-bold text-ink hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60"
              onClick={() => void load()}
              disabled={loading || pending}
            >
              <RefreshCw size={16} aria-hidden="true" /> Refresh
            </button>
            <AsyncButton
              type="button"
              disabled={!canCreate}
              onClick={() => {
                setError("");
                setCreateOpen(true);
              }}
            >
              <Plus size={16} aria-hidden="true" /> Create credential
            </AsyncButton>
          </div>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-border-subtle bg-surface-subtle p-3">
            <div className="text-xs font-bold uppercase tracking-wide text-ink-muted">
              Active credentials
            </div>
            <div className="mt-1 text-2xl font-black text-ink">{activeCount}</div>
          </div>
          <div className="rounded-lg border border-border-subtle bg-surface-subtle p-3">
            <div className="text-xs font-bold uppercase tracking-wide text-ink-muted">
              Per-token limit
            </div>
            <div className="mt-1 text-2xl font-black text-ink">
              {data?.rateLimitPerMinute ?? "—"}
              <span className="ml-1 text-sm font-bold">requests/min</span>
            </div>
          </div>
          <div className="rounded-lg border border-border-subtle bg-surface-subtle p-3">
            <div className="text-xs font-bold uppercase tracking-wide text-ink-muted">Lifetime</div>
            <div className="mt-1 text-2xl font-black text-ink">
              {data ? Math.floor(data.maxTokenLifetimeSeconds / 86400) : "—"}
              <span className="ml-1 text-sm font-bold">days max</span>
            </div>
          </div>
        </div>
        <div className="mt-4 rounded-lg border border-sky-200 bg-sky-50 p-4 text-sm leading-6 text-sky-950">
          <div className="flex items-center gap-2 font-extrabold">
            <ShieldCheck size={17} aria-hidden="true" /> Security controls
          </div>
          <ul className="mb-0 mt-2 grid gap-1 pl-5">
            <li>
              Creation and revocation require a fresh Super Admin email verification and typed
              confirmation.
            </li>
            <li>
              Credentials are tied to this account and browser session, expire with the session or
              elevation, and can be revoked here.
            </li>
            <li>
              The secret is displayed once. It is never retrievable from this list; store it in the
              client’s secret store.
            </li>
            <li>
              Write tools also require exact tool confirmation and the existing API’s own permission
              and approval checks.
            </li>
          </ul>
        </div>
      </section>

      {error && !createOpen && !revokeTarget && (
        <p
          role="alert"
          className="m-0 rounded-lg border border-error/20 bg-error-soft p-3 text-sm font-semibold text-error-text"
        >
          {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="m-0 rounded-lg border border-warning/30 bg-warning-soft p-3 text-sm font-semibold text-warning-text"
        >
          {notice}
        </p>
      )}

      {issued && (
        <section
          className="grid gap-4 rounded-xl border-2 border-warning/50 bg-white p-5 shadow-sm"
          aria-labelledby="mcp-token-created"
        >
          <div>
            <h2 id="mcp-token-created" className="m-0 text-lg font-black text-ink">
              Copy this credential now
            </h2>
            <p className="mb-0 mt-1 text-sm leading-6 text-ink-muted">
              This is the only time the secret is shown. Leaving this page or hiding it clears the
              value from memory. The credential expires {formatDate(issued.expiresAt)}.
            </p>
          </div>
          <label className="grid gap-1.5 text-sm font-bold text-ink">
            MCP bearer credential
            <input
              ref={tokenInput}
              readOnly
              value={issued.token}
              autoComplete="off"
              spellCheck={false}
              className="min-h-12 w-full min-w-0 rounded-lg border border-border bg-surface-subtle px-3 font-mono text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              onFocus={(event) => event.currentTarget.select()}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-brand-btn px-4 text-sm font-bold text-white hover:bg-brand-btn-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
              onClick={() => void copy(issued.token, "Credential")}
            >
              <Clipboard size={16} aria-hidden="true" /> Copy credential
            </button>
            <button
              type="button"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm font-bold text-ink hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              onClick={() => void copy(remoteConfig, "Codex MCP configuration")}
            >
              <Clipboard size={16} aria-hidden="true" /> Copy Codex config
            </button>
            <button
              type="button"
              className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-border px-4 text-sm font-bold text-ink hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              onClick={() => setIssued(null)}
            >
              <Check size={16} aria-hidden="true" /> Saved; hide secret
            </button>
          </div>
          <pre className="m-0 overflow-x-auto rounded-lg bg-slate-950 p-4 text-xs leading-5 text-slate-100">
            <code>{remoteConfig}</code>
          </pre>
          <p role="status" className="m-0 text-sm font-semibold text-ink-muted">
            {copyNotice}
          </p>
          <p className="m-0 text-xs leading-5 text-ink-muted">
            Set <code>ALPHA_TRADE_MCP_TOKEN</code> in the MCP client’s secure environment. Never
            commit the token or paste it into chat.
          </p>
        </section>
      )}

      <section className="overflow-hidden rounded-xl border border-border bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div>
            <h2 className="m-0 text-base font-black text-ink">Issued credentials</h2>
            <p className="mb-0 mt-1 text-sm text-ink-muted">
              Only metadata is listed; the secret cannot be recovered.
            </p>
          </div>
          {loading && (
            <span className="text-sm font-semibold text-ink-muted" role="status">
              Loading credentials…
            </span>
          )}
        </div>
        {!data && !loading ? (
          <p className="m-0 p-5 text-sm text-ink-muted">
            Credential status is unavailable. Refresh to try again.
          </p>
        ) : data?.items.length === 0 ? (
          <p className="m-0 p-5 text-sm text-ink-muted">
            No MCP credentials have been issued for this account.
          </p>
        ) : (
          <ul className="m-0 divide-y divide-border-subtle p-0">
            {data?.items.map((token) => (
              <li
                key={token.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
              >
                <div className="min-w-0">
                  <div className="break-words font-bold text-ink">{token.label}</div>
                  <div className="mt-1 text-xs leading-5 text-ink-muted">
                    Created {formatDate(token.createdAt)} · expires {formatDate(token.expiresAt)}
                  </div>
                  <div
                    className={`mt-2 inline-flex rounded-full px-2.5 py-1 text-xs font-extrabold capitalize ${token.status === "active" ? "bg-success-soft text-success-text" : "bg-surface-muted text-ink-muted"}`}
                  >
                    {token.status}
                  </div>
                  {unknownRevokeId === token.id && (
                    <span className="ml-2 text-xs font-semibold text-warning-text">
                      Revocation not yet confirmed; refresh before retrying.
                    </span>
                  )}
                </div>
                {token.status === "active" && (
                  <button
                    type="button"
                    className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-lg border border-error/30 px-3 text-sm font-bold text-error-text hover:bg-error-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-error disabled:opacity-60"
                    disabled={pending || loading}
                    onClick={() => {
                      setRevokeConfirmation("");
                      setRevokeTarget(token);
                    }}
                  >
                    <Trash2 size={16} aria-hidden="true" /> Revoke
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {unknownCreateOutcome && (
          <p className="m-0 border-t border-warning/30 bg-warning-soft p-4 text-sm font-semibold text-warning-text">
            Creation is paused until the list is refreshed, so a token whose one-time secret was
            lost can be identified and revoked.
          </p>
        )}
      </section>

      {createOpen && (
        <Dialog
          title="Create MCP credential"
          kicker={t("superAdminPortal")}
          closeLabel={t("close")}
          onClose={() => {
            if (pending) return;
            setCreateOpen(false);
            setConfirmation("");
          }}
        >
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void createToken();
            }}
          >
            <p className="m-0 text-sm leading-6 text-ink-muted">
              This credential represents your current Super Admin account and session. A fresh email
              OTP verification is required before it can be created.
            </p>
            <label className="grid gap-1.5 text-sm font-bold text-ink">
              Credential label
              <input
                autoFocus
                required
                minLength={3}
                maxLength={80}
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                className="min-h-11 rounded-lg border border-border px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                placeholder="e.g. Codex on my Mac"
              />
            </label>
            <label className="grid gap-1.5 text-sm font-bold text-ink">
              Type <code>CREATE MCP ACCESS TOKEN</code> to confirm
              <input
                required
                autoComplete="off"
                spellCheck={false}
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                className="min-h-11 rounded-lg border border-border px-3 font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              />
            </label>
            {error && (
              <p
                role="alert"
                className="m-0 rounded-lg border border-error/20 bg-error-soft p-3 text-sm font-semibold text-error-text"
              >
                {error}
              </p>
            )}
            <AsyncButton
              type="submit"
              pending={pending}
              pendingLabel="Creating credential…"
              disabled={
                confirmation !== "CREATE MCP ACCESS TOKEN" ||
                label.trim().length < 3 ||
                unknownCreateOutcome
              }
            >
              Create credential
            </AsyncButton>
          </form>
        </Dialog>
      )}

      {revokeTarget && (
        <Dialog
          title="Revoke MCP credential"
          kicker={t("superAdminPortal")}
          closeLabel={t("close")}
          onClose={() => {
            if (pending) return;
            setRevokeTarget(null);
            setRevokeConfirmation("");
          }}
        >
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void revokeToken();
            }}
          >
            <p className="m-0 text-sm leading-6 text-ink-muted">
              Revoking <strong>{revokeTarget.label}</strong> immediately blocks future MCP requests
              made with this credential. It cannot be restored.
            </p>
            <label className="grid gap-1.5 text-sm font-bold text-ink">
              Type <code>REVOKE MCP ACCESS TOKEN</code> to confirm
              <input
                required
                autoComplete="off"
                spellCheck={false}
                value={revokeConfirmation}
                onChange={(event) => setRevokeConfirmation(event.target.value)}
                className="min-h-11 rounded-lg border border-border px-3 font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              />
            </label>
            {error && (
              <p
                role="alert"
                className="m-0 rounded-lg border border-error/20 bg-error-soft p-3 text-sm font-semibold text-error-text"
              >
                {error}
              </p>
            )}
            <AsyncButton
              type="submit"
              pending={pending}
              pendingLabel="Revoking credential…"
              disabled={revokeConfirmation !== "REVOKE MCP ACCESS TOKEN"}
              className="bg-error-text hover:bg-red-800"
            >
              <Trash2 size={16} aria-hidden="true" /> Revoke credential
            </AsyncButton>
          </form>
        </Dialog>
      )}
    </div>
  );
}
