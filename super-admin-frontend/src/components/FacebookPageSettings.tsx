import { useEffect, useRef, useState } from "react";
import { resolvePortalUrl } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { facebookMonitors, verifyFacebookPage, type PageMonitor } from "@/api/superAdmin";

const statusText = {
  ready: "Verified by Meta",
  not_configured: "App configuration required",
  reconnect_required: "Reconnect the Page",
  permission_missing: "Review Page publishing permissions",
  provider_unavailable: "Meta check unavailable",
  unverified: "Access unverified",
};
function date(value: string | null | undefined, fallback = "Not reported") {
  return value ? new Date(value).toUTCString() : fallback;
}
const button =
  "min-h-11 inline-flex items-center justify-center rounded-lg border border-border px-4 text-sm font-bold hover:bg-surface focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-50";

export default function FacebookPageSettings({
  onStepUpRequired,
}: {
  onStepUpRequired: () => void;
}) {
  const [pages, setPages] = useState<PageMonitor[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    [],
  );
  async function load(pageId?: string) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError("");
    try {
      if (pageId) await verifyFacebookPage(pageId, controller.signal);
      if (controller.signal.aborted) return;
      const rows = await facebookMonitors(controller.signal);
      if (!controller.signal.aborted) setPages(rows);
    } catch (e) {
      if (controller.signal.aborted) return;
      setPages(undefined);
      if (e instanceof RequestError && (e.status === 401 || e.status === 403)) {
        setError("Verify your Super Admin access to view Page status.");
        if (
          [
            "SUPER_ADMIN_STEP_UP_REQUIRED",
            "SUPER_ADMIN_ELEVATION_REQUIRED",
            "SUPER_ADMIN_ELEVATION_EXPIRED",
          ].includes(e.code ?? "")
        )
          onStepUpRequired();
      } else setError("Page status unavailable. Refresh before deciding whether to reconnect.");
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  const destination = new URL(resolvePortalUrl("admin"));
  destination.search = "?section=business-content&marketingTab=connections";
  return (
    <section
      className="mb-5 rounded-xl border border-border bg-white p-5"
      aria-label="Facebook Page connections"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-extrabold">Facebook Page connections</h2>
        <button type="button" className={button} disabled={busy} onClick={() => void load()}>
          {busy ? "Checking…" : pages ? "Refresh Page status" : "View Page status"}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {pages && (
        <div aria-live="polite" className="mt-3 space-y-3 text-sm">
          {!pages.length && <p>No connected Facebook Pages.</p>}
          {pages.map(
            ({ pageId, pageName, health, verifiedAt, connectedAt, connectionUpdatedAt }) => {
              const stale = health && Date.now() - Date.parse(health.checkedAt) > 25 * 3600_000;
              const expired = [health?.expiresAt, health?.dataAccessExpiresAt].some(
                (d) => d && Date.parse(d) <= Date.now(),
              );
              return (
                <article
                  key={pageId}
                  className="rounded-lg border border-border p-4 [overflow-wrap:anywhere]"
                >
                  <h3 className="font-bold">{pageName}</h3>
                  <p className="my-2 font-semibold">
                    {expired
                      ? "Reported access deadline passed. Check now."
                      : !health
                        ? "Awaiting first check"
                        : stale
                          ? "Last check is stale. Check now."
                          : statusText[health.status]}
                  </p>
                  <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {[
                      ["Connected", date(connectedAt)],
                      ["Connection updated", date(connectionUpdatedAt)],
                      ["Last checked", date(health?.checkedAt, "Never")],
                      ["Last verified", date(verifiedAt, "Never")],
                      ["Page token expiry", date(health?.expiresAt)],
                      ["Data access expiry", date(health?.dataAccessExpiresAt)],
                    ].map(([label, value]) => (
                      <div key={label}>
                        <dt className="text-ink-muted">{label}</dt>
                        <dd>{value}</dd>
                      </div>
                    ))}
                  </dl>
                  <button
                    className={button + " mt-3"}
                    disabled={busy}
                    type="button"
                    onClick={() => void load(pageId)}
                    aria-label={"Check access for " + pageName}
                  >
                    Check now
                  </button>
                </article>
              );
            },
          )}
          <p>
            Meta can revoke access at any time. A missing date does not guarantee ongoing access. If
            access changes, choose the same Page in Marketing Hub and confirm the new authorization.
          </p>
          <a className={button} href={destination.href} target="_blank" rel="noopener noreferrer">
            {pages.length ? "Reconnect in Marketing Hub" : "Connect in Marketing Hub"}
          </a>
        </div>
      )}
    </section>
  );
}
