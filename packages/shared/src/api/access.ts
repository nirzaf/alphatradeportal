import { request } from "./client";

import type { components } from "./generated";
export type AccessRole = components["schemas"]["AccessRoleOut"];
export type AccessOverride = components["schemas"]["OverrideOut"];
export type EffectiveAccess = components["schemas"]["EffectiveAccessOut"];
export type PermissionDefinition = components["schemas"]["PermissionOut"];
export type AccessRolePage = components["schemas"]["AccessRoleList"];
export type VersionedReason = components["schemas"]["VersionedCommand"];
export type AccessReplacement = components["schemas"]["AccessReplace"];
export type SecurityTarget = { kind: "own" } | { kind: "staff" | "super-admin"; id: number };
export type SessionItem = components["schemas"]["SessionOut"];
export type SessionPage = components["schemas"]["SessionListOut"];
export type SessionCommand = components["schemas"]["RevokeSessionCommand"];
export type SessionResult = components["schemas"]["SessionActionOut"];
export type SecuritySummary = components["schemas"]["UserSecurityOut"];
export type RecordedActivity = components["schemas"]["SecurityEventOut"];
export function securityPath(target: SecurityTarget): string {
  if (target.kind === "own") return "/users/me";
  if (!Number.isSafeInteger(target.id) || target.id <= 0)
    throw new Error("PORTAL_PROFILE_REQUIRED");
  return target.kind === "staff" ? `/admin/staff/${target.id}` : `/super-admin/users/${target.id}`;
}
export const getEffectiveAccess = (signal?: AbortSignal) =>
  request<EffectiveAccess>("/users/me/access", { signal });
export const getTargetAccess = (target: SecurityTarget, signal?: AbortSignal) =>
  request<EffectiveAccess>(`${securityPath(target)}/access`, { signal });
export const replaceTargetAccess = (target: SecurityTarget, body: AccessReplacement) =>
  request<EffectiveAccess>(`${securityPath(target)}/access`, {
    method: "PUT",
    body: JSON.stringify(body),
    noAutomaticRetry: true,
  });
export const getSecuritySummary = (target: SecurityTarget, signal?: AbortSignal) =>
  request<SecuritySummary>(`${securityPath(target)}/security`, { signal });
export const getSessions = (target: SecurityTarget, page = 1, signal?: AbortSignal) =>
  request<SessionPage>(`${securityPath(target)}/sessions?page=${page}&limit=10`, { signal });
export const revokeSession = (target: SecurityTarget, id: string, body: SessionCommand) =>
  request<SessionResult>(`${securityPath(target)}/sessions/${encodeURIComponent(id)}/revoke`, {
    method: "POST",
    body: JSON.stringify(body),
    noAutomaticRetry: true,
  });
export const revokeOtherSessions = (body: SessionCommand) =>
  request<SessionResult>("/users/me/sessions/revoke-others", {
    method: "POST",
    body: JSON.stringify(body),
    noAutomaticRetry: true,
  });
export const getRecordedActivity = (target: SecurityTarget, page = 1, signal?: AbortSignal) =>
  request<{ items: RecordedActivity[]; total: number; page: number; limit: number }>(
    `${securityPath(target)}/activity?page=${page}&limit=10`,
    { signal },
  );
