import { APIError } from "better-auth/api";

export type NormalSessionState = {
  id: string;
  user_id: string;
  role: string | null;
  status: string | null;
  password_change_required: boolean | null;
  cutoff_valid: boolean;
  policy_valid: boolean;
  mfaVerifiedAt: Date | null;
  superAdminVerifiedAt: Date | null;
};
type Database = { query: (text: string, values?: unknown[]) => Promise<unknown> };
/** No cookie cache or JWT claim can stand in for this owning-store check. */
export async function normalSessionState(database: Database, userId: string, sessionId: string) {
  const result = (await database.query(
    `SELECT s.id,s.user_id,p.role,p.status,p.password_change_required,
      (p.sessions_valid_after IS NULL OR s.created_at>p.sessions_valid_after) AS cutoff_valid,
      CASE WHEN p.role IN ('admin','catalog_staff') THEN access_effective_permissions(p.id) IS NOT NULL ELSE true END AS policy_valid,
      s."mfaVerifiedAt",s."superAdminVerifiedAt"
     FROM auth_sessions s LEFT JOIN portal_users p ON p.auth_user_id=s.user_id
     WHERE s.id=$1 AND s.user_id=$2 AND s.expires_at>NOW()`,
    [sessionId, userId],
  )) as { rows: NormalSessionState[] };
  const state = result.rows[0];
  if (!state || !state.cutoff_valid)
    throw APIError.from("UNAUTHORIZED", {
      code: "SESSION_REVOKED",
      message: "Session is no longer valid",
    });
  return state;
}
export function portalAccessValid(state: NormalSessionState) {
  return (
    ["buyer", "admin", "catalog_staff", "super_admin"].includes(state.role ?? "") &&
    state.status === "active" &&
    !state.password_change_required &&
    state.policy_valid
  );
}
