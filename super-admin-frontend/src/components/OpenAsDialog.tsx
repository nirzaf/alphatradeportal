import { useState } from "react";
import { AsyncButton, Dialog, resolvePortalUrl } from "@alphatrade/shared";
import { startSupportSession, type SupportPortal } from "@alphatrade/shared/auth";
import { useSuperAdminUsers } from "@/hooks/useSuperAdminData";
import type { ManagedUser } from "@/api/superAdmin";

type Props = { portal: SupportPortal; onClose: () => void; onStepUpRequired: () => void };
const fieldClass =
  "min-h-11 w-full rounded-lg border border-border bg-white p-2.5 text-sm text-ink";

export default function OpenAsDialog({ portal, onClose, onStepUpRequired }: Props) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<ManagedUser | null>(null);
  const [reason, setReason] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const users = useSuperAdminUsers({ role: portal, search, page });
  const valid = Boolean(selected?.id && reason.trim().length >= 10 && confirmation === "OPEN AS");

  async function open() {
    if (!valid || !selected?.id || pending) return;
    // Reserve the tab in the user gesture, then detach the opener before navigating.
    const tab = window.open("about:blank", "_blank");
    if (!tab) {
      setError("Allow pop-ups for this site, then try again.");
      return;
    }
    tab.opener = null;
    setPending(true);
    setError("");
    try {
      const handoff = await startSupportSession({
        targetUserId: selected.id,
        portal,
        reason: reason.trim(),
        confirmation,
      });
      tab.location.replace(
        `${resolvePortalUrl(portal)}#support=${encodeURIComponent(handoff.code)}`,
      );
      onClose();
    } catch (cause) {
      tab.close();
      if (cause instanceof Error && cause.message === "SUPER_ADMIN_STEP_UP_REQUIRED") {
        onStepUpRequired();
      } else setError("Could not open the support session. Check the account and try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      title={`Open as ${portal === "admin" ? "Admin" : "Buyer"}`}
      kicker="Support access"
      closeLabel="Close"
      onClose={() => !pending && onClose()}
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void open();
        }}
      >
        <p className="text-sm text-ink-muted">
          Choose an existing user. Their portal opens in a new tab; your Super Admin dashboard stays
          open.
        </p>
        <label className="grid gap-1 text-sm font-bold">
          Search users
          <input
            className={fieldClass}
            value={search}
            disabled={pending}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            placeholder="Name, business or email"
          />
        </label>
        <fieldset disabled={pending} className="grid gap-2 border-0 p-0">
          <legend className="mb-2 text-sm font-bold">Open as</legend>
          {users.isLoading && <p role="status">Loading users…</p>}
          {users.isError && (
            <p role="alert">
              Could not load users.{" "}
              <button type="button" onClick={() => void users.refetch()}>
                Try again
              </button>
            </p>
          )}
          {users.data?.items
            .filter((user) => user.id && user.role === portal)
            .map((user) => (
              <label
                key={user.auth_user_id}
                className="flex min-h-11 items-start gap-3 rounded-lg border border-border p-3 text-sm cursor-pointer"
              >
                <input
                  type="radio"
                  name="support-user"
                  value={user.id ?? ""}
                  checked={selected?.id === user.id}
                  onChange={() => setSelected(user)}
                  className="mt-1"
                />
                <span>
                  <strong>
                    {user.name || user.business_name || user.email || `User #${user.id}`}
                  </strong>
                  <br />
                  <span className="text-ink-muted">
                    {user.business_name} · {user.email || `User #${user.id}`} · {user.status}
                  </span>
                </span>
              </label>
            ))}
          {users.data?.items.length === 0 && <p>No matching users.</p>}
        </fieldset>
        <div className="flex items-center justify-between gap-3 text-sm">
          <button
            type="button"
            className="min-h-11 px-3"
            disabled={page <= 1 || pending}
            onClick={() => setPage((value) => value - 1)}
          >
            Previous
          </button>
          <span>Page {page}</span>
          <button
            type="button"
            className="min-h-11 px-3"
            disabled={!users.data?.nextPage || pending}
            onClick={() => setPage((value) => value + 1)}
          >
            Next
          </button>
        </div>
        {selected && (
          <p className="text-sm font-bold">
            Selected: {selected.name || selected.business_name || selected.email} ({portal} #
            {selected.id})
          </p>
        )}
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">
          Actions affect the real account and are audited under your Super Admin identity. Existing
          permissions and account restrictions still apply. Sessions last up to 15 minutes;
          password, OTP and account-security changes are unavailable.
        </p>
        <label className="grid gap-1 text-sm font-bold">
          Support reason
          <textarea
            className={fieldClass}
            minLength={10}
            maxLength={500}
            required
            disabled={pending}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </label>
        <label className="grid gap-1 text-sm font-bold">
          Type OPEN AS to confirm
          <input
            className={fieldClass}
            required
            autoComplete="off"
            disabled={pending}
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-error-text">
            {error}
          </p>
        )}
        <AsyncButton type="submit" pending={pending} disabled={!valid}>
          Open in new tab
        </AsyncButton>
      </form>
    </Dialog>
  );
}
