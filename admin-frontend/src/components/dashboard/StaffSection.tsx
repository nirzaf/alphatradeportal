import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AsyncButton, Dialog, useLanguage } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import {
  createStaff,
  resendStaffInvitation,
  listStaff,
  resetStaffPassword,
  updateStaff,
  type CatalogStaff,
} from "@/api/staff";

export default function StaffSection() {
  const { t } = useLanguage();
  const query = useQuery({
    queryKey: ["admin", "catalog-staff"],
    queryFn: ({ signal }) => listStaff(signal),
  });
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [editing, setEditing] = useState<CatalogStaff | null>(null);
  const [editName, setEditName] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  async function run(action: () => Promise<unknown>, success: string) {
    if (pending) return;
    setPending(true);
    setError("");
    setMessage("");
    try {
      await action();
      setMessage(success);
      await query.refetch();
    } catch (error) {
      setError(
        t(
          error instanceof RequestError && error.code === "EMAIL_ALREADY_EXISTS"
            ? "emailAlreadyInUse"
            : (error instanceof Error && error.message === "STAFF_INVITATION_UNAVAILABLE") ||
                (error instanceof RequestError && error.code === "STAFF_INVITATION_UNAVAILABLE")
              ? "staffInvitationFailed"
              : "staffActionFailed",
        ),
      );
    } finally {
      setPending(false);
    }
  }
  const fieldClass =
    "min-h-11 w-full rounded-xl border border-slate-300 px-3 focus-visible:outline-brand";
  return (
    <section className="space-y-5 rounded-2xl bg-white p-5 border border-slate-200">
      <h2 className="font-display text-xl font-black">{t("catalogStaff")}</h2>
      <p className="text-sm text-slate-600">{t("catalogStaffPrivileges")}</p>
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const created = await createStaff({ name, email, password });
            if (created.invitation_sent === false) {
              setPassword("");
              await query.refetch();
              throw new Error("STAFF_INVITATION_UNAVAILABLE");
            }
            setName("");
            setEmail("");
            setPassword("");
          }, t("staffCreated"));
        }}
      >
        <label>
          {t("staffName")}
          <input
            className={fieldClass}
            required
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
          />
        </label>
        <label>
          {t("emailAddress")}
          <input
            className={fieldClass}
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
          />
        </label>
        <label>
          {t("staffInitialPassword")}
          <input
            className={fieldClass}
            type="password"
            minLength={8}
            maxLength={20}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
          />
        </label>
        <p className="text-sm text-slate-600 self-center">{t("staffPasswordHint")}</p>
        <AsyncButton type="submit" pending={pending} pendingLabel={t("submitting")}>
          {t("createStaff")}
        </AsyncButton>
      </form>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {query.isPending && <p role="status">{t("loadingPortal")}</p>}
      {query.isError && <p role="alert">{t("staffActionFailed")}</p>}
      {query.data?.length === 0 && <p>{t("noCatalogStaff")}</p>}
      <div className="space-y-3">
        {query.data?.map((staff) => (
          <article
            key={staff.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4"
          >
            <div className="min-w-0">
              <h3 className="font-bold">{staff.name}</h3>
              <p className="break-all text-sm">{staff.email}</p>
              <p className="text-sm">
                {staff.status === "active" ? t("active") : t("staffDisabled")}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                className="min-h-11 px-3 rounded-xl border"
                disabled={pending}
                onClick={() => {
                  setEditing(staff);
                  setEditName(staff.name);
                }}
              >
                {t("edit")}
              </button>
              <button
                className="min-h-11 px-3 rounded-xl border"
                disabled={pending}
                onClick={() =>
                  void run(
                    () =>
                      updateStaff(staff.id, {
                        status: staff.status === "active" ? "disabled" : "active",
                      }),
                    t("staffUpdated"),
                  )
                }
              >
                {staff.status === "active" ? t("disableStaff") : t("reactivateStaff")}
              </button>
              <button
                className="min-h-11 px-3 rounded-xl border"
                disabled={pending || staff.status !== "active"}
                onClick={() =>
                  void run(() => resendStaffInvitation(staff.id), t("staffInvitationSent"))
                }
              >
                {t("staffResendInvitation")}
              </button>
              <button
                className="min-h-11 px-3 rounded-xl border"
                disabled={pending}
                onClick={() => void run(() => resetStaffPassword(staff.id), t("staffResetSent"))}
              >
                {t("resetPassword")}
              </button>
            </div>
          </article>
        ))}
      </div>
      {editing && (
        <Dialog title={t("editStaff")} closeLabel={t("close")} onClose={() => setEditing(null)}>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                await updateStaff(editing.id, { name: editName });
                setEditing(null);
              }, t("staffUpdated"));
            }}
          >
            <label>
              {t("staffName")}
              <input
                className={fieldClass}
                required
                maxLength={120}
                value={editName}
                onChange={(event) => setEditName(event.target.value)}
              />
            </label>
            <AsyncButton type="submit" pending={pending} pendingLabel={t("submitting")}>
              {t("saveChanges")}
            </AsyncButton>
          </form>
        </Dialog>
      )}
    </section>
  );
}
