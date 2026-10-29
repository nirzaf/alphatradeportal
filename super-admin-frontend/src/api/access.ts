import {
  request,
  type AccessRole,
  type AccessRolePage,
  type PermissionDefinition,
  type VersionedReason,
} from "@alphatrade/shared/api";
export type RoleDraft = {
  name: string;
  base_role: "admin" | "catalog_staff";
  description: string | null;
  permissions: string[];
  reason: string;
};
export const listAccessRoles = (
  filters: {
    page?: number;
    search?: string;
    base_role?: string;
    archived?: boolean;
    limit?: number;
  } = {},
  signal?: AbortSignal,
) => {
  const params = new URLSearchParams({
    page: String(filters.page ?? 1),
    limit: String(filters.limit ?? 10),
    search: filters.search ?? "",
    archived: String(filters.archived ?? false),
  });
  if (filters.base_role) params.set("base_role", filters.base_role);
  return request<AccessRolePage>(`/super-admin/access/roles?${params}`, { signal });
};
export const getAccessRole = (id: number, signal?: AbortSignal) =>
  request<AccessRole>(`/super-admin/access/roles/${id}`, { signal });
export const getPermissionCatalog = (signal?: AbortSignal) =>
  request<{ version: number; items: PermissionDefinition[] }>("/super-admin/access/permissions", {
    signal,
  });
export const createAccessRole = (body: RoleDraft) =>
  request<AccessRole>("/super-admin/access/roles", {
    method: "POST",
    body: JSON.stringify(body),
    noAutomaticRetry: true,
  });
export const patchAccessRole = (id: number, body: Omit<RoleDraft, "base_role"> & VersionedReason) =>
  request<AccessRole>(`/super-admin/access/roles/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    noAutomaticRetry: true,
  });
export const archiveAccessRole = (id: number, body: VersionedReason) =>
  request<AccessRole>(`/super-admin/access/roles/${id}/archive`, {
    method: "POST",
    body: JSON.stringify(body),
    noAutomaticRetry: true,
  });
