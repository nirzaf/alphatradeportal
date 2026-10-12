import { request } from "@alphatrade/shared/api";

export type CatalogStaff = {
  id: number;
  name: string;
  email: string | null;
  role: "catalog_staff";
  status: string;
  invitation_sent?: boolean | null;
  password_change_required?: boolean;
};
export const listStaff = (signal?: AbortSignal) =>
  request<CatalogStaff[]>("/admin/staff", { signal });
export const createStaff = (body: { name: string; email: string; password: string }) =>
  request<CatalogStaff>("/admin/staff", { method: "POST", body: JSON.stringify(body) });
export const updateStaff = (id: number, body: { name?: string; status?: "active" | "disabled" }) =>
  request<CatalogStaff>(`/admin/staff/${id}`, { method: "PATCH", body: JSON.stringify(body) });
export const resetStaffPassword = (id: number) =>
  request<{ ok: boolean }>(`/admin/staff/${id}/password-reset`, { method: "POST" });

export const resendStaffInvitation = (id: number) =>
  request<{ ok: boolean }>(`/admin/staff/${id}/invitation`, { method: "POST" });
