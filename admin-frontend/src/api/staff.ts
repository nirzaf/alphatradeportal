import { request } from "@alphatrade/shared/api";

type StaffWire = import("@alphatrade/shared").components["schemas"]["StaffOut"];
export type CatalogStaff = Omit<StaffWire, "password_change_required" | "access_version"> &
  Partial<Pick<StaffWire, "password_change_required" | "access_version">>;
export const listStaff = (signal?: AbortSignal) =>
  request<CatalogStaff[]>("/admin/staff", { signal });
export const createStaff = (
  body: import("@alphatrade/shared").components["schemas"]["StaffCreate"],
) => request<CatalogStaff>("/admin/staff", { method: "POST", body: JSON.stringify(body) });
export const updateStaff = (id: number, body: { name?: string; status?: "active" | "disabled" }) =>
  request<CatalogStaff>(`/admin/staff/${id}`, { method: "PATCH", body: JSON.stringify(body) });
export const resetStaffPassword = (id: number) =>
  request<{
    ok: boolean;
    security_committed: boolean;
    notification_sent: boolean;
    cutoff: string;
    revoked_count: number;
  }>(`/admin/staff/${id}/password-reset`, { method: "POST", noAutomaticRetry: true });

export const resendStaffInvitation = (id: number) =>
  request<{ ok: boolean; credential_rotated: boolean; invitation_sent: boolean }>(
    `/admin/staff/${id}/invitation`,
    { method: "POST", noAutomaticRetry: true },
  );

export const listStaffAccessRoles = (page = 1, signal?: AbortSignal) =>
  request<import("@alphatrade/shared/api").AccessRolePage>(
    `/admin/staff/access-roles?page=${page}&limit=100`,
    { signal },
  );
export const transitionStaff = (
  id: number,
  body: import("@alphatrade/shared").components["schemas"]["StaffLifecycle"],
) =>
  request<import("@alphatrade/shared").components["schemas"]["LifecycleOut"]>(
    `/admin/staff/${id}/lifecycle`,
    { method: "POST", body: JSON.stringify(body), noAutomaticRetry: true },
  );
