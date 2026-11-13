import {
  UserSecurityDetails,
  SecurityStepUp,
  useEffectiveAccess,
  securityErrorKey,
} from "@alphatrade/shared";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AsyncButton, Dialog, useLanguage } from "@alphatrade/shared";
import type { TranslationKey } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import {
  createStaff,
  listStaff,
  resendStaffInvitation,
  resetStaffPassword,
  updateStaff,
  listStaffAccessRoles,
  transitionStaff,
  type CatalogStaff,
} from "@/api/staff";

const STAFF_QUERY_KEY = ["admin", "catalog-staff"] as const;

type StaffAction = "suspend" | "disable" | "activate" | "reset" | "resend";
type Confirmation = { action: StaffAction; staff: CatalogStaff };
type PendingOperation = { action: string; staffId?: number } | null;
type Notice = {
  staffId?: number;
  staffName?: string;
  staffEmail?: string | null;
  message: TranslationKey;
  tone: "success" | "warning" | "error";
};

function getRequestErrorKey(error: unknown): TranslationKey {
  if (!(error instanceof RequestError)) return "staffActionOutcomeUnknown";
  switch (error.code) {
    case "EMAIL_ALREADY_EXISTS":
      return "emailAlreadyInUse";
    case "STAFF_NOT_FOUND":
      return "staffTargetChanged";
    case "AUTH_SERVICE_UNAVAILABLE":
      return "staffAuthUnavailable";
    case "STAFF_INVITATION_OUTCOME_UNCONFIRMED":
      return "staffActionOutcomeUnknown";
    case "STAFF_INVITATION_UNAVAILABLE":
      return "staffInvitationRotationPartial";
    case "SUPPORT_SECURITY_ACTION_FORBIDDEN":
      return "staffSupportRestricted";
    case "ADMIN_STEP_UP_REQUIRED":
    case "ADMIN_MFA_REQUIRED":
    case "SUPER_ADMIN_STEP_UP_REQUIRED":
    case "SUPER_ADMIN_ELEVATION_REQUIRED":
    case "SUPER_ADMIN_ELEVATION_EXPIRED":
      return "staffStepUpRequired";
    default:
      if (error.status === 403) return "staffAccessDenied";
      if (error.status === 404) return "staffTargetChanged";
      return "staffActionOutcomeUnknown";
  }
}

function isInvitationPartialFailure(error: unknown) {
  return error instanceof RequestError && error.code === "STAFF_INVITATION_UNAVAILABLE";
}

export default function StaffSection({
  onDirtyChange,
}: {
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t } = useLanguage();
  const access = useEffectiveAccess();
  const canManage = access.can("staff.manage");
  const principal = access.principalKey;
  const currentPrincipal = useRef(principal);
  currentPrincipal.current = principal;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const staffQueryKey = [...STAFF_QUERY_KEY, principal];
  const [rolePage, setRolePage] = useState(1);
  const rolesQuery = useQuery({
    queryKey: ["staff-access-roles", access.principalKey, rolePage],
    enabled: canManage,
    retry: false,
    queryFn: ({ signal }) => listStaffAccessRoles(rolePage, signal),
  });
  const [selectedRoleId, setSelectedRoleId] = useState("");
  const defaultRoleAssignable =
    rolesQuery.data?.items.some((role) => role.key === "system_catalog_staff") ?? false;
  const [securityDirty, setSecurityDirty] = useState(false);
  const [lifecycleReason, setLifecycleReason] = useState("");
  const [stepUp, setStepUp] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const activeTab =
    new URLSearchParams(location.search).get("staffTab") === "create" ? "create" : "manage";
  const query = useQuery({
    queryKey: staffQueryKey,
    enabled: access.can("staff.read"),
    retry: false,
    refetchOnWindowFocus: "always",
    queryFn: ({ signal }) => listStaff(signal),
  });

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "suspended" | "disabled">(
    "all",
  );
  const [editing, setEditing] = useState<CatalogStaff | null>(null);
  const [editName, setEditName] = useState("");
  const [editError, setEditError] = useState<TranslationKey | null>(null);
  const [editStepUp, setEditStepUp] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [confirmationError, setConfirmationError] = useState<TranslationKey | null>(null);
  const [pending, setPending] = useState<PendingOperation>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [uncertainResetId, setUncertainResetId] = useState<number | null>(null);
  const [uncertainInvitationId, setUncertainInvitationId] = useState<number | null>(null);
  const [createdContext, setCreatedContext] = useState<CatalogStaff | null>(null);
  const [createError, setCreateError] = useState<TranslationKey | null>(null);
  const operationInFlight = useRef(false);
  useEffect(() => {
    operationInFlight.current = false;
    setPending(null);
    setName("");
    setEmail("");
    setPassword("");
    setEditing(null);
    setConfirmation(null);
    setNotice(null);
    setCreateError(null);
    setStepUp(false);
    setUncertainResetId(null);
    setUncertainInvitationId(null);
    setSelectedRoleId("");
    setSecurityDirty(false);
  }, [principal]);

  const detailId = Number(new URLSearchParams(location.search).get("staffId")) || null;
  const setDetail = (id: number | null) => {
    const params = new URLSearchParams(location.search);
    if (id) params.set("staffId", String(id));
    else params.delete("staffId");
    navigate({ pathname: location.pathname, search: params.toString() });
  };
  useEffect(() => {
    onDirtyChange?.(securityDirty || Boolean(name || email || password));
    return () => onDirtyChange?.(false);
  }, [securityDirty, name, email, password, onDirtyChange]);
  const staffUrl = (tab: "manage" | "create") => {
    const params = new URLSearchParams(location.search);
    params.set("section", "staff");
    if (tab === "create") params.set("staffTab", "create");
    else params.delete("staffTab");
    const search = params.toString();
    return {
      pathname: location.pathname,
      search: search ? `?${search}` : "",
      hash: location.hash,
    };
  };

  useEffect(() => {
    if (activeTab === "manage") setPassword("");
  }, [activeTab]);

  const staff = useMemo(
    () => (query.data ?? []).filter((person) => person.role === "catalog_staff"),
    [query.data],
  );
  const matchingStaff = useMemo(() => {
    const normalizedSearch = search.trim().toLocaleLowerCase();
    return staff
      .filter((person) => statusFilter === "all" || person.status === statusFilter)
      .filter(
        (person) =>
          !normalizedSearch ||
          `${person.name} ${person.email ?? ""}`.toLocaleLowerCase().includes(normalizedSearch),
      )
      .sort((left, right) => {
        if (createdContext?.id === left.id) return -1;
        if (createdContext?.id === right.id) return 1;
        return 0;
      });
  }, [createdContext?.id, search, staff, statusFilter]);

  function replaceCachedStaff(updated: CatalogStaff) {
    queryClient.setQueryData<CatalogStaff[]>(staffQueryKey, (current) => {
      if (!current) return [updated];
      const found = current.some((person) => person.id === updated.id);
      return found
        ? current.map((person) => (person.id === updated.id ? updated : person))
        : [updated, ...current];
    });
  }

  async function refreshAfterMutation(
    target: Pick<CatalogStaff, "id" | "name" | "email">,
    successMessage: TranslationKey,
  ) {
    const operationPrincipal = principal;
    setNotice({
      staffId: target.id,
      staffName: target.name,
      staffEmail: target.email,
      message: successMessage,
      tone: "success",
    });
    const result = await query.refetch();
    if (!alive.current || currentPrincipal.current !== operationPrincipal) return;
    if (result.isError) {
      setNotice({
        staffId: target.id,
        staffName: target.name,
        staffEmail: target.email,
        message: "staffSavedButRefreshFailed",
        tone: "warning",
      });
    }
  }

  function beginOperation(action: string, staffId?: number) {
    if (operationInFlight.current) return false;
    operationInFlight.current = true;
    setPending({ action, staffId });
    return true;
  }

  function endOperation() {
    operationInFlight.current = false;
    setPending(null);
  }

  async function submitCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (name.trim().length < 2) {
      setCreateError("staffNameTooShort");
      return;
    }
    if (
      !canManage ||
      (!selectedRoleId && !defaultRoleAssignable) ||
      (selectedRoleId && !rolesQuery.data?.items.some((role) => role.id === Number(selectedRoleId)))
    )
      return;
    if (!beginOperation("create")) return;
    setCreateError(null);
    setNotice(null);
    const operationPrincipal = principal;
    try {
      const created = await createStaff({
        name: name.trim(),
        email: email.trim(),
        password,
        ...(selectedRoleId ? { access_role_id: Number(selectedRoleId) } : {}),
      });
      if (!alive.current || currentPrincipal.current !== operationPrincipal) return;
      replaceCachedStaff(created);
      setCreatedContext(created);
      setSelectedRoleId("");
      setName("");
      setEmail("");
      setPassword("");
      setSearch("");
      setStatusFilter("all");
      if (created.invitation_sent === true) {
        setNotice({
          staffId: created.id,
          staffName: created.name,
          staffEmail: created.email,
          message: "staffCreated",
          tone: "success",
        });
      } else if (created.invitation_sent === false) {
        setNotice({
          staffId: created.id,
          staffName: created.name,
          staffEmail: created.email,
          message: "staffCreatedInvitationFailed",
          tone: "warning",
        });
      } else {
        setNotice({
          staffId: created.id,
          staffName: created.name,
          staffEmail: created.email,
          message: "staffCreatedDeliveryUnknown",
          tone: "warning",
        });
      }
      onDirtyChange?.(false);
      navigate(staffUrl("manage"), { replace: true });
      await query.refetch();
    } catch (error) {
      if (!alive.current || currentPrincipal.current !== operationPrincipal) return;
      setStepUp(securityErrorKey(error) === "accessStepUp");
      setCreateError(getRequestErrorKey(error));
    } finally {
      if (alive.current && currentPrincipal.current === operationPrincipal) endOperation();
    }
  }

  function openConfirmation(action: StaffAction, person: CatalogStaff) {
    setConfirmationError(null);
    setLifecycleReason("");
    setStepUp(false);
    setConfirmation({ action, staff: person });
  }

  async function submitConfirmation() {
    if (
      !canManage ||
      !confirmation ||
      ((confirmation.action === "disable" ||
        confirmation.action === "activate" ||
        confirmation.action === "suspend") &&
        (lifecycleReason.trim().length < 10 || !confirmation.staff.access_version)) ||
      !beginOperation(confirmation.action, confirmation.staff.id)
    )
      return;
    setConfirmationError(null);
    const { action, staff: target } = confirmation;
    const operationPrincipal = principal;
    try {
      if (action === "disable" || action === "activate" || action === "suspend") {
        const updated = await transitionStaff(target.id, {
          expected_version: target.access_version!,
          status: action === "disable" ? "disabled" : action === "suspend" ? "suspended" : "active",
          reason: lifecycleReason.trim(),
        });
        if (!alive.current || currentPrincipal.current !== operationPrincipal) return;
        replaceCachedStaff({ ...target, ...updated });
        if (updated.cleanup_status === "pending") {
          setConfirmation(null);
          setNotice({ staffId: target.id, message: "sessionCleanupPending", tone: "warning" });
          await query.refetch();
          return;
        }
      } else if (action === "reset") {
        const reset = await resetStaffPassword(target.id);
        if (!alive.current || currentPrincipal.current !== operationPrincipal) return;
        if (reset.security_committed && reset.notification_sent === false) {
          setConfirmation(null);
          setNotice({
            staffId: target.id,
            message: "securityResetDeliveryPending",
            tone: "warning",
          });
          await query.refetch();
          return;
        }
      } else {
        const invitation = await resendStaffInvitation(target.id);
        if (!alive.current || currentPrincipal.current !== operationPrincipal) return;
        setPassword("");
        replaceCachedStaff({ ...target, password_change_required: true });
        if (invitation.credential_rotated && invitation.invitation_sent === false) {
          setConfirmation(null);
          setNotice({
            staffId: target.id,
            message: "staffInvitationRotationPartial",
            tone: "warning",
          });
          await query.refetch();
          return;
        }
        if (invitation.ok === false) {
          setConfirmationError("staffActionOutcomeUnknown");
          await query.refetch();
          return;
        }
      }
      if (!alive.current || currentPrincipal.current !== operationPrincipal) return;
      setConfirmation(null);
      const successMessage: Record<StaffAction, TranslationKey> = {
        suspend: "accountSuspendedTitle",
        disable: "staffAccountDisabled",
        activate: "staffAccountActivated",
        reset: "staffResetSent",
        resend: "staffInvitationSent",
      };
      await refreshAfterMutation(target, successMessage[action]);
    } catch (error) {
      if (!alive.current || currentPrincipal.current !== operationPrincipal) return;
      if (error instanceof RequestError && error.code === "AUTH_SECURITY_OUTCOME_UNCONFIRMED") {
        setUncertainResetId(target.id);
        setConfirmation(null);
        setNotice({ staffId: target.id, message: "staffActionOutcomeUnknown", tone: "warning" });
        await query.refetch();
        return;
      }
      if (error instanceof RequestError && error.code === "STAFF_INVITATION_OUTCOME_UNCONFIRMED") {
        setPassword("");
        setUncertainInvitationId(target.id);
        setConfirmation(null);
        setNotice({ staffId: target.id, message: "staffActionOutcomeUnknown", tone: "warning" });
        await query.refetch();
        return;
      }
      const securityKey = securityErrorKey(error);
      setStepUp(securityKey === "accessStepUp");
      setConfirmationError(
        action === "resend" && isInvitationPartialFailure(error)
          ? "staffInvitationRotationPartial"
          : securityKey === "accessConflict" || securityKey === "accessStepUp"
            ? securityKey
            : getRequestErrorKey(error),
      );
      if (
        error instanceof RequestError &&
        (error.code === "STAFF_NOT_FOUND" || error.status === 409)
      )
        void query.refetch();
    } finally {
      if (alive.current && currentPrincipal.current === operationPrincipal) endOperation();
    }
  }

  async function submitEdit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (editName.trim().length < 2) {
      setEditError("staffNameTooShort");
      return;
    }
    if (!canManage || !editing || !beginOperation("edit", editing.id)) return;
    setEditError(null);
    const operationPrincipal = principal;
    try {
      const updated = await updateStaff(editing.id, { name: editName.trim() });
      if (!alive.current || currentPrincipal.current !== operationPrincipal) return;
      replaceCachedStaff(updated);
      setEditing(null);
      await refreshAfterMutation(updated, "staffUpdated");
    } catch (error) {
      if (!alive.current || currentPrincipal.current !== operationPrincipal) return;
      const securityKey = securityErrorKey(error);
      setEditStepUp(securityKey === "accessStepUp");
      setEditError(
        securityKey === "accessStepUp"
          ? "staffStepUpRequired"
          : securityKey === "accessConflict"
            ? securityKey
            : getRequestErrorKey(error),
      );
      if (error instanceof RequestError && error.code === "STAFF_NOT_FOUND") {
        void query.refetch();
      }
    } finally {
      if (alive.current && currentPrincipal.current === operationPrincipal) endOperation();
    }
  }

  const fieldClass =
    "min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand";
  const tabClass = (selected: boolean) =>
    `inline-flex min-h-11 items-center rounded-t-xl border-b-2 px-4 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 ${selected ? "border-brand text-brand-dark" : "border-transparent text-slate-600 hover:bg-slate-50 hover:text-slate-900"}`;

  return (
    <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
      <header className="space-y-2">
        <h2 className="font-display text-xl font-black text-slate-900">{t("catalogStaff")}</h2>
        <p className="text-sm text-slate-600">{t("catalogStaffPrivileges")}</p>
      </header>

      <nav
        className="flex flex-wrap gap-x-2 border-b border-slate-200"
        aria-label={t("catalogStaff")}
      >
        <Link
          to={staffUrl("manage")}
          className={tabClass(activeTab === "manage")}
          aria-current={activeTab === "manage" ? "page" : undefined}
        >
          {t("staffManageTab")}
        </Link>
        {canManage && (
          <Link
            to={staffUrl("create")}
            className={tabClass(activeTab === "create")}
            aria-current={activeTab === "create" ? "page" : undefined}
          >
            {t("staffAddTab")}
          </Link>
        )}
      </nav>

      <div
        role="region"
        aria-label={activeTab === "manage" ? t("staffManageTab") : t("staffAddTab")}
      >
        {activeTab === "create" && canManage ? (
          <div className="space-y-4">
            <div>
              <h3 className="text-lg font-extrabold text-slate-900">{t("staffAddTab")}</h3>
            </div>
            {createError && (
              <div
                className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900"
                role="alert"
              >
                <p>{t(createError)}</p>
                {(createError === "staffActionOutcomeUnknown" ||
                  createError === "staffInvitationRotationPartial") && (
                  <Link
                    className="inline-flex min-h-11 items-center font-bold underline"
                    to={staffUrl("manage")}
                  >
                    {t("staffManageTab")}
                  </Link>
                )}
              </div>
            )}
            {stepUp && (
              <SecurityStepUp
                onVerified={() => {
                  setStepUp(false);
                  setCreateError(null);
                }}
              />
            )}
            <form
              className="grid gap-4 sm:grid-cols-2"
              onSubmit={(event) => void submitCreate(event)}
            >
              <label className="space-y-1 text-sm font-semibold text-slate-700">
                <span>{t("staffName")}</span>
                <input
                  className={fieldClass}
                  required
                  minLength={2}
                  maxLength={120}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  autoComplete="name"
                />
              </label>
              <label className="space-y-1 text-sm font-semibold text-slate-700">
                <span>{t("emailAddress")}</span>
                <input
                  className={fieldClass}
                  type="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  autoComplete="email"
                />
              </label>
              <label className="space-y-1 text-sm font-semibold text-slate-700">
                <span>{t("staffInitialPassword")}</span>
                <input
                  className={fieldClass}
                  type="password"
                  minLength={8}
                  maxLength={20}
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="new-password"
                />
              </label>
              <p className="self-center text-sm text-slate-600">{t("staffPasswordHint")}</p>
              <label className="space-y-1 text-sm font-semibold">
                <span>{t("accessRole")}</span>
                <select
                  className={fieldClass}
                  value={selectedRoleId}
                  disabled={rolesQuery.isError || rolesQuery.isPending}
                  onChange={(event) => setSelectedRoleId(event.target.value)}
                >
                  <option value="">{t("accessInherit")}</option>
                  {rolesQuery.data?.items.map((role) => (
                    <option key={role.id} value={role.id}>
                      {role.name} · {t("accessVersion")} {role.version}
                    </option>
                  ))}
                </select>
              </label>
              {rolesQuery.isError && <p role="alert">{t("accessUnavailable")}</p>}
              {rolesQuery.data && rolesQuery.data.total > rolesQuery.data.limit && (
                <div className="flex gap-3">
                  <button
                    type="button"
                    className="min-h-11 border rounded-lg px-4"
                    disabled={rolePage === 1}
                    onClick={() => setRolePage(rolePage - 1)}
                  >
                    {t("paginationPrevious")}
                  </button>
                  <button
                    type="button"
                    className="min-h-11 border rounded-lg px-4"
                    disabled={rolePage * rolesQuery.data.limit >= rolesQuery.data.total}
                    onClick={() => setRolePage(rolePage + 1)}
                  >
                    {t("paginationNext")}
                  </button>
                </div>
              )}

              <div className="sm:col-span-2">
                <AsyncButton
                  type="submit"
                  disabled={
                    !canManage ||
                    stepUp ||
                    rolesQuery.isError ||
                    rolesQuery.isPending ||
                    (!selectedRoleId && !defaultRoleAssignable)
                  }
                  pending={pending?.action === "create"}
                  pendingLabel={t("submitting")}
                >
                  {t("createStaff")}
                </AsyncButton>
              </div>
            </form>
          </div>
        ) : (
          <div className="space-y-4" aria-live="off">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">{t("staffManageTab")}</h3>
              </div>
              <button
                type="button"
                className="min-h-11 rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60"
                onClick={() => void query.refetch()}
                disabled={query.isFetching || pending !== null}
              >
                {query.isFetching ? t("refreshing") : t("refresh")}
              </button>
            </div>

            {notice && (
              <div
                className={`space-y-2 rounded-xl border p-4 text-sm ${notice.tone === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-950" : notice.tone === "warning" ? "border-amber-300 bg-amber-50 text-amber-950" : "border-red-200 bg-red-50 text-red-900"}`}
                role={notice.tone === "success" ? "status" : "alert"}
              >
                <p>{t(notice.message)}</p>
                {notice.staffName && (
                  <p className="font-semibold">
                    {notice.staffName} · {notice.staffEmail ?? t("notProvided")}
                  </p>
                )}
                {createdContext &&
                  notice.staffId === createdContext.id &&
                  (notice.message === "staffCreatedInvitationFailed" ||
                    notice.message === "staffCreatedDeliveryUnknown") && (
                    <button
                      type="button"
                      className="min-h-11 font-bold underline"
                      onClick={() => openConfirmation("resend", createdContext)}
                    >
                      {t("staffResendInvitation")}
                    </button>
                  )}
              </div>
            )}

            {query.isPending && (
              <p className="py-6 text-sm text-slate-600" role="status">
                {t("loading")}
              </p>
            )}
            {query.isError && query.data === undefined && (
              <div
                className="space-y-3 rounded-xl border border-red-200 bg-red-50 p-4"
                role="alert"
              >
                <p className="text-sm text-red-900">
                  {t(
                    getRequestErrorKey(query.error) === "staffActionOutcomeUnknown"
                      ? "staffListLoadFailed"
                      : getRequestErrorKey(query.error),
                  )}
                </p>
                <button
                  type="button"
                  className="min-h-11 rounded-xl border border-red-300 px-4 font-bold text-red-900 hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  onClick={() => void query.refetch()}
                >
                  {t("retry")}
                </button>
              </div>
            )}
            {query.data !== undefined && (
              <>
                {query.isRefetchError && (
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"
                    role="status"
                  >
                    <span>{t("staffListStale")}</span>
                    <button
                      type="button"
                      className="min-h-11 px-2 font-bold underline"
                      onClick={() => void query.refetch()}
                    >
                      {t("retry")}
                    </button>
                  </div>
                )}
                <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-xl bg-slate-50 p-3">
                    <dt className="text-xs font-bold uppercase tracking-wide text-slate-600">
                      {t("total")}
                    </dt>
                    <dd className="mt-1 text-xl font-extrabold text-slate-900">{staff.length}</dd>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3">
                    <dt className="text-xs font-bold uppercase tracking-wide text-slate-600">
                      {t("active")}
                    </dt>
                    <dd className="mt-1 text-xl font-extrabold text-slate-900">
                      {staff.filter((person) => person.status === "active").length}
                    </dd>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3">
                    <dt className="text-xs font-bold uppercase tracking-wide text-slate-600">
                      {t("staffDisabled")}
                    </dt>
                    <dd className="mt-1 text-xl font-extrabold text-slate-900">
                      {staff.filter((person) => person.status !== "active").length}
                    </dd>
                  </div>
                </dl>
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_220px]">
                  <label className="space-y-1 text-sm font-semibold text-slate-700">
                    <span>{t("staffSearchLabel")}</span>
                    <input
                      className={fieldClass}
                      type="search"
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                    />
                  </label>
                  <label className="space-y-1 text-sm font-semibold text-slate-700">
                    <span>{t("filterByStatus")}</span>
                    <select
                      className={fieldClass}
                      value={statusFilter}
                      onChange={(event) =>
                        setStatusFilter(event.target.value as typeof statusFilter)
                      }
                    >
                      <option value="all">{t("allStatuses")}</option>
                      <option value="active">{t("active")}</option>
                      <option value="disabled">{t("staffDisabled")}</option>
                      <option value="suspended">{t("suspended")}</option>
                    </select>
                  </label>
                </div>
                {staff.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-600">
                    {t("noCatalogStaff")}
                  </p>
                ) : matchingStaff.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-600">
                    {t("staffNoMatches")}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {matchingStaff.map((person) => (
                      <article
                        key={person.id}
                        id={`catalog-staff-${person.id}`}
                        className={`space-y-4 rounded-xl border p-4 ${createdContext?.id === person.id ? "border-amber-400 bg-amber-50/40" : "border-slate-200"}`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h4 className="break-words font-bold text-slate-900">{person.name}</h4>
                            <p className="mt-1 break-all text-sm text-slate-600">
                              {person.email ?? t("notProvided")}
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <span
                              className={`inline-flex min-h-8 items-center rounded-full px-3 text-xs font-bold ${person.status === "active" ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-700"}`}
                            >
                              {person.status === "active"
                                ? t("active")
                                : person.status === "suspended"
                                  ? t("suspended")
                                  : t("staffDisabled")}
                            </span>
                            <span className="inline-flex min-h-8 items-center rounded-full bg-blue-50 px-3 text-xs font-semibold text-blue-900">
                              {person.password_change_required === true
                                ? t("staffSetupRequired")
                                : person.password_change_required === false
                                  ? t("staffSetupComplete")
                                  : t("staffSetupUnknown")}
                            </span>
                          </div>
                        </div>
                        <button
                          className="min-h-11 rounded-lg border px-4"
                          onClick={() => setDetail(person.id)}
                        >
                          {t("securityTitle")}
                        </button>
                        {canManage && (
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
                            <button
                              type="button"
                              className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm font-bold text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60"
                              disabled={pending !== null}
                              onClick={() => {
                                setEditing(person);
                                setEditName(person.name);
                                setEditError(null);
                                setEditStepUp(false);
                              }}
                            >
                              {t("edit")}
                            </button>
                            <button
                              type="button"
                              className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm font-bold text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60"
                              disabled={pending !== null || uncertainResetId === person.id}
                              onClick={() => openConfirmation("reset", person)}
                            >
                              {t("resetPassword")}
                            </button>
                            <button
                              type="button"
                              className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm font-bold text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:opacity-60"
                              disabled={pending !== null}
                              onClick={() =>
                                openConfirmation(
                                  person.status === "active" ? "disable" : "activate",
                                  person,
                                )
                              }
                            >
                              {person.status === "active"
                                ? t("disableStaff")
                                : t("reactivateStaff")}
                            </button>
                            <button
                              type="button"
                              className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm font-bold text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed disabled:opacity-50"
                              disabled={
                                pending !== null ||
                                person.status !== "active" ||
                                uncertainInvitationId === person.id
                              }
                              onClick={() => openConfirmation("resend", person)}
                            >
                              {t("staffResendInvitation")}
                            </button>
                            {person.status === "active" && (
                              <button
                                className="min-h-11 rounded-lg border px-4"
                                disabled={pending !== null}
                                onClick={() => openConfirmation("suspend", person)}
                              >
                                {t("staffSuspend")}
                              </button>
                            )}
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                )}
                {query.isFetching && (
                  <p className="text-sm text-slate-600" role="status">
                    {t("refreshing")}
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {detailId !== null && (
        <Dialog title={t("securityTitle")} closeLabel={t("close")} onClose={() => setDetail(null)}>
          <UserSecurityDetails
            key={detailId}
            target={{ kind: "staff", id: detailId }}
            roles={rolesQuery.data?.items ?? []}
            canEdit={canManage}
            onDirtyChange={setSecurityDirty}
          />
        </Dialog>
      )}
      {editing && canManage && (
        <Dialog
          title={t("editStaff")}
          closeLabel={t("close")}
          onClose={() => {
            if (pending?.action !== "edit") setEditing(null);
          }}
        >
          {editStepUp && (
            <SecurityStepUp
              onVerified={() => {
                setEditStepUp(false);
                setEditError(null);
              }}
            />
          )}
          <form className="space-y-4" onSubmit={(event) => void submitEdit(event)}>
            {editError && (
              <p
                className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900"
                role="alert"
              >
                {t(editError)}
              </p>
            )}
            <label className="block space-y-1 text-sm font-semibold text-slate-700">
              <span>{t("staffName")}</span>
              <input
                className={fieldClass}
                required
                minLength={2}
                maxLength={120}
                value={editName}
                onChange={(event) => setEditName(event.target.value)}
              />
            </label>
            <div className="space-y-1 text-sm">
              <p className="font-semibold text-slate-700">{t("emailAddress")}</p>
              <p className="min-h-11 break-all rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-slate-600">
                {editing.email ?? t("notProvided")}
              </p>
            </div>
            <p className="text-sm text-slate-600">
              {t("role")}: {t("catalogStaff")}
            </p>
            <div className="flex flex-wrap gap-2">
              <AsyncButton
                type="submit"
                pending={pending?.action === "edit"}
                pendingLabel={t("submitting")}
              >
                {t("saveChanges")}
              </AsyncButton>
              <button
                type="button"
                className="min-h-11 rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-800 disabled:opacity-60"
                disabled={pending?.action === "edit"}
                onClick={() => setEditing(null)}
              >
                {t("cancel")}
              </button>
            </div>
          </form>
        </Dialog>
      )}

      {confirmation && (
        <Dialog
          title={t(
            confirmation.action === "suspend"
              ? "staffSuspend"
              : (`staffConfirm${confirmation.action[0].toUpperCase()}${confirmation.action.slice(1)}Title` as TranslationKey),
          )}
          closeLabel={t("close")}
          onClose={() => {
            if (!pending) setConfirmation(null);
          }}
        >
          <div className="space-y-4">
            <div className="rounded-xl bg-slate-50 p-4 text-sm text-slate-800">
              <p className="font-bold">{confirmation.staff.name}</p>
              <p className="mt-1 break-all text-slate-600">
                {confirmation.staff.email ?? t("notProvided")}
              </p>
            </div>
            <p className="text-sm leading-6 text-slate-700">
              {t(
                confirmation.action === "suspend"
                  ? "accountSuspendedDesc"
                  : (`staffConfirm${confirmation.action[0].toUpperCase()}${confirmation.action.slice(1)}Help` as TranslationKey),
              )}
            </p>
            {confirmation.action === "reset" && confirmation.staff.status !== "active" && (
              <p className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
                {t("staffResetDisabledNote")}
              </p>
            )}
            {["activate", "disable", "suspend"].includes(confirmation.action) && (
              <label className="block">
                {t("accessReason")}
                <textarea
                  className="block w-full min-h-24 border rounded-lg p-3"
                  minLength={10}
                  maxLength={500}
                  value={lifecycleReason}
                  onChange={(event) => setLifecycleReason(event.target.value)}
                />
              </label>
            )}
            {!canManage && <p role="alert">{t("securityNotAuthorized")}</p>}
            {confirmationError === "accessConflict" && (
              <button
                className="min-h-11 border rounded-lg px-4"
                onClick={async () => {
                  const result = await query.refetch();
                  const current = result.data?.find((item) => item.id === confirmation.staff.id);
                  if (current) {
                    setConfirmation({ ...confirmation, staff: current });
                    setConfirmationError(null);
                  }
                }}
              >
                {t("accessReload")}
              </button>
            )}
            {stepUp && (
              <SecurityStepUp
                onVerified={() => {
                  setStepUp(false);
                  setConfirmationError(null);
                }}
              />
            )}
            {confirmationError && (
              <p
                className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-900"
                role="alert"
              >
                {t(confirmationError)}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <AsyncButton
                type="button"
                disabled={
                  !canManage ||
                  stepUp ||
                  (["activate", "disable", "suspend"].includes(confirmation.action) &&
                    lifecycleReason.trim().length < 10)
                }
                pending={pending?.action === confirmation.action}
                pendingLabel={t("submitting")}
                onClick={() => void submitConfirmation()}
              >
                {t(
                  (
                    {
                      suspend: "staffSuspend",
                      disable: "disableStaff",
                      activate: "reactivateStaff",
                      reset: "resetPassword",
                      resend: "staffConfirmResendButton",
                    } satisfies Record<StaffAction, TranslationKey>
                  )[confirmation.action],
                )}
              </AsyncButton>
              <button
                type="button"
                className="min-h-11 rounded-xl border border-slate-300 px-4 text-sm font-bold text-slate-800 disabled:opacity-60"
                disabled={pending !== null}
                onClick={() => setConfirmation(null)}
              >
                {t("cancel")}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  );
}
