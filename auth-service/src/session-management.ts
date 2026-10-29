/** Auth-owned ID-based sessions. Tokens and raw IP/UA never leave this boundary. */
import { createHash } from "node:crypto";
import { Hono } from "hono";

export type AuthQueryResult<T> = { rows: T[]; rowCount: number | null };
export type AuthSql = {
  query: <T = unknown>(sql: string, values?: readonly unknown[]) => Promise<AuthQueryResult<T>>;
};
export type AuthTransaction = AuthSql & { release: () => void };
export type AuthDatabase = AuthSql & { connect?: () => Promise<AuthTransaction> };
export const POLICY_LOCK = 6401042901;
export class SessionPolicyError extends Error {
  constructor(
    public code: string,
    public status: 401 | 403 | 404 | 409 | 422 | 428 | 503,
  ) {
    super(code);
  }
}
export async function inAuthTransaction<T>(
  database: AuthDatabase,
  operation: (client: AuthSql) => Promise<T>,
): Promise<T> {
  if (!database.connect) throw new SessionPolicyError("AUTH_SERVICE_UNAVAILABLE", 503);
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    const result = await operation(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export type SponsorContext = {
  actorId: number | null;
  actorSessionId: string;
  scope: "self" | "staff" | "super_admin";
};
export type Profile = {
  id: number;
  auth_user_id: string;
  role: string;
  status: string;
  password_change_required: boolean;
  sessions_valid_after: string | null;
  email: string | null;
  access_role_id: number | null;
};
type Session = {
  id: string;
  user_id: string;
  created_at: Date;
  expires_at: Date;
  mfaVerifiedAt: Date | null;
  superAdminVerifiedAt: Date | null;
};
const ID = /^[A-Za-z0-9._:-]{1,128}$/;
function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || !value || Array.isArray(value))
    throw new SessionPolicyError("INVALID_SESSION_COMMAND", 422);
  return value as Record<string, unknown>;
}
function identifier(value: unknown): string {
  if (typeof value !== "string" || !ID.test(value))
    throw new SessionPolicyError("INVALID_SESSION_COMMAND", 422);
  return value;
}
function context(body: Record<string, unknown>): SponsorContext {
  if (
    !["self", "staff", "super_admin"].includes(String(body.scope)) ||
    (body.actorId !== null && (!Number.isSafeInteger(body.actorId) || Number(body.actorId) <= 0))
  )
    throw new SessionPolicyError("INVALID_SESSION_COMMAND", 422);
  return {
    actorId: body.actorId as number | null,
    actorSessionId: identifier(body.actorSessionId),
    scope: body.scope as SponsorContext["scope"],
  };
}
function strictKeys(body: Record<string, unknown>, keys: string[]) {
  if (Object.keys(body).some((key) => !keys.includes(key)))
    throw new SessionPolicyError("INVALID_SESSION_COMMAND", 422);
}
function verifiedAt(stamp: Date | null, seconds?: number): boolean {
  return (
    stamp instanceof Date &&
    stamp.getTime() <= Date.now() &&
    (seconds === undefined || stamp.getTime() >= Date.now() - seconds * 1000)
  );
}
export function safeReason(value: unknown, own: boolean): string {
  if (value !== undefined && typeof value !== "string")
    throw new SessionPolicyError("INVALID_SECURITY_REASON", 422);
  const reason =
    typeof value === "string" ? value.trim() : own ? "Self-service session revocation" : "";
  if (reason.length < 10 || reason.length > 500)
    throw new SessionPolicyError("INVALID_SECURITY_REASON", 422);
  return reason;
}

/** All security writers take POLICY_LOCK before ascending profiles, then roles. */
export async function lockSponsor(
  db: AuthSql,
  ctx: SponsorContext,
  targetAuthId: string | null,
  write: boolean,
  proposedRoleId?: number | null,
) {
  await db.query(`SELECT ${write ? "pg_advisory_xact_lock" : "pg_advisory_xact_lock_shared"}($1)`, [
    POLICY_LOCK,
  ]);
  const current = (
    await db.query<Session>(
      'SELECT id,user_id,created_at,expires_at,"mfaVerifiedAt","superAdminVerifiedAt" FROM auth_sessions WHERE id=$1 AND expires_at>NOW()',
      [ctx.actorSessionId],
    )
  ).rows[0];
  if (!current) throw new SessionPolicyError("SESSION_REVOKED", 401);
  const profiles = (
    await db.query<Profile>(
      `SELECT id,auth_user_id,role,status,password_change_required,sessions_valid_after::text AS sessions_valid_after,email,access_role_id FROM portal_users WHERE auth_user_id IN ($1,$2) ORDER BY id ${write ? "FOR UPDATE" : "FOR SHARE"}`,
      [current.user_id, targetAuthId],
    )
  ).rows;
  const actor = profiles.find((p) => p.auth_user_id === current.user_id);
  const target = profiles.find((p) => p.auth_user_id === targetAuthId);
  // pg returns bigint as strings; never trust a claimed actor ID alone.
  if (Number(actor?.id ?? 0) !== (ctx.actorId ?? 0))
    throw new SessionPolicyError("SESSION_REVOKED", 401);
  const roleIds = [
    ...new Set(
      [...profiles.map((p) => p.access_role_id), proposedRoleId].filter(
        (id): id is number => id != null,
      ),
    ),
  ].sort((a, b) => Number(a) - Number(b));
  if (roleIds.length)
    await db.query(
      `SELECT id FROM access_roles WHERE id=ANY($1::bigint[]) ORDER BY id ${write ? "FOR UPDATE" : "FOR SHARE"}`,
      [roleIds],
    );
  const live = (
    await db.query<Session>(
      `SELECT s.id,s.user_id,s.created_at,s.expires_at,s."mfaVerifiedAt",s."superAdminVerifiedAt" FROM auth_sessions s LEFT JOIN portal_users p ON p.auth_user_id=s.user_id WHERE s.id=$1 AND s.user_id=$2 AND s.expires_at>NOW() AND (p.sessions_valid_after IS NULL OR s.created_at>p.sessions_valid_after) ${write ? "FOR UPDATE OF s" : "FOR SHARE OF s"}`,
      [current.id, current.user_id],
    )
  ).rows[0];
  if (!live) throw new SessionPolicyError("SESSION_REVOKED", 401);
  return { actor, target, current: live };
}
function requireStaffSponsor(actor: Profile | undefined, current: Session, recent: boolean) {
  if (
    !actor ||
    actor.status !== "active" ||
    actor.password_change_required ||
    !["admin", "super_admin"].includes(actor.role)
  )
    throw new SessionPolicyError("INSUFFICIENT_PERMISSION", 403);
  if (actor.role === "admin") {
    if (!verifiedAt(current.mfaVerifiedAt)) throw new SessionPolicyError("ADMIN_MFA_REQUIRED", 403);
    if (recent && !verifiedAt(current.mfaVerifiedAt, 900))
      throw new SessionPolicyError("ADMIN_STEP_UP_REQUIRED", 403);
  } else if (!verifiedAt(current.superAdminVerifiedAt, recent ? 900 : 7 * 86400)) {
    throw new SessionPolicyError(
      recent ? "SUPER_ADMIN_STEP_UP_REQUIRED" : "SUPER_ADMIN_ELEVATION_REQUIRED",
      403,
    );
  }
}
export async function requireSponsorPermission(db: AuthSql, actor: Profile, permission: string) {
  if (actor.role === "super_admin") return;
  const grants = (
    await db.query<{ grants: string[] | null }>(
      "SELECT access_effective_permissions($1) AS grants",
      [actor.id],
    )
  ).rows[0]?.grants;
  if (!grants?.includes(permission)) throw new SessionPolicyError("INSUFFICIENT_PERMISSION", 403);
  return grants;
}
export async function authorizeStaffSponsor(
  db: AuthSql,
  ctx: SponsorContext,
  targetAuthId: string | null,
  proposedRoleId?: number | null,
) {
  const proof = await lockSponsor(db, ctx, targetAuthId, true, proposedRoleId);
  requireStaffSponsor(proof.actor, proof.current, true);
  if (
    targetAuthId &&
    (!proof.target ||
      proof.target.role !== "catalog_staff" ||
      Number(proof.target.id) === Number(proof.actor!.id))
  )
    throw new SessionPolicyError("STAFF_NOT_FOUND", 404);
  const grants = await requireSponsorPermission(db, proof.actor!, "staff.manage");
  return { ...proof, grants };
}
export async function authorizeSessionSponsor(
  db: AuthSql,
  targetAuthId: string,
  ctx: SponsorContext,
  write: boolean,
) {
  const proof = await lockSponsor(db, ctx, targetAuthId, write);
  if (ctx.scope === "self") {
    if (proof.current.user_id !== targetAuthId)
      throw new SessionPolicyError("INSUFFICIENT_PERMISSION", 403);
    return proof;
  }
  requireStaffSponsor(proof.actor, proof.current, write);
  if (!proof.target) throw new SessionPolicyError("INSUFFICIENT_PERMISSION", 403);
  if (ctx.scope === "staff") {
    if (
      proof.actor!.role !== "admin" ||
      proof.target.role !== "catalog_staff" ||
      Number(proof.actor!.id) === Number(proof.target.id)
    )
      throw new SessionPolicyError("DELEGATION_NOT_ALLOWED", 403);
    await requireSponsorPermission(
      db,
      proof.actor!,
      write ? "staff.sessions.revoke" : "staff.sessions.read",
    );
  } else if (proof.actor!.role !== "super_admin")
    throw new SessionPolicyError("INSUFFICIENT_PERMISSION", 403);
  return proof;
}

/** Cleanup callers supply the already committed cutoff; a replay cannot widen it. */
export async function cleanupSessionSnapshot(
  db: AuthSql,
  userIds: string[],
  cutoff: string | Record<string, string>,
) {
  await db.query("SELECT pg_advisory_xact_lock($1)", [POLICY_LOCK]);
  const cutoffs =
    typeof cutoff === "string" ? Object.fromEntries(userIds.map((id) => [id, cutoff])) : cutoff;
  const snapshot = JSON.stringify(userIds.map((id) => ({ auth_user_id: id, cutoff: cutoffs[id] })));
  const profiles = (
    await db.query<{ id: number; auth_user_id: string; cutoff_covered: boolean }>(
      `WITH requested AS (SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(auth_user_id text,cutoff timestamptz))
     SELECT p.id,p.auth_user_id,(p.sessions_valid_after>=r.cutoff) AS cutoff_covered FROM portal_users p JOIN requested r ON r.auth_user_id=p.auth_user_id ORDER BY p.id FOR UPDATE OF p`,
      [snapshot],
    )
  ).rows;
  if (profiles.length !== userIds.length || profiles.some((p) => !p.cutoff_covered))
    throw new SessionPolicyError("SECURITY_PRECONDITION_REQUIRED", 428);
  const deleted = await db.query<{ id: string; user_id: string }>(
    `DELETE FROM auth_sessions s USING jsonb_to_recordset($1::jsonb) AS r(auth_user_id text,cutoff timestamptz)
     WHERE s.user_id=r.auth_user_id AND s.created_at<=r.cutoff RETURNING s.id,s.user_id`,
    [snapshot],
  );
  for (const p of profiles) {
    const count = deleted.rows.filter((s) => s.user_id === p.auth_user_id).length;
    if (count)
      await db.query(
        "INSERT INTO auth_audit_logs(auth_user_id,portal_user_id,event_type,outcome,metadata) VALUES($1,$2,'sessions_revoked','success',$3::json)",
        [
          p.auth_user_id,
          p.id,
          JSON.stringify({
            cutoff: cutoffs[p.auth_user_id],
            revoked_count: count,
            source: "committed_security_cutoff",
          }),
        ],
      );
  }
  return deleted.rows.length;
}

export function parseCutoff(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  )
    throw new SessionPolicyError("INVALID_SESSION_CUTOFF", 422);
  const cutoff = new Date(value);
  if (!Number.isFinite(cutoff.getTime()) || cutoff.getTime() > Date.now())
    throw new SessionPolicyError("INVALID_SESSION_CUTOFF", 422);
  return value;
}

function deviceLabel(agent: string | null): string {
  if (!agent) return "Unknown device";
  const browser = /Edg\//.test(agent)
    ? "Edge"
    : /Firefox\//.test(agent)
      ? "Firefox"
      : /Chrome\//.test(agent)
        ? "Chrome"
        : /Safari\//.test(agent)
          ? "Safari"
          : "Browser";
  const os = /iPad/.test(agent)
    ? "iPad"
    : /iPhone/.test(agent)
      ? "iPhone"
      : /Android/.test(agent)
        ? "Android"
        : /Windows/.test(agent)
          ? "Windows"
          : /Macintosh/.test(agent)
            ? "Mac"
            : /Linux/.test(agent)
              ? "Linux"
              : "Unknown device";
  return `${browser} / ${os}`;
}

export function createSessionManagementRoutes(
  database: AuthDatabase,
  internalAuthorized: (value: string | undefined) => boolean,
  redact: (value: string) => string,
) {
  const router = new Hono();
  router.post("/users/:authUserId/sessions/query", async (c) => {
    if (!internalAuthorized(c.req.header("x-internal-auth-admin-token")))
      return c.json({ error: "UNAUTHORIZED" }, 401);
    try {
      const body = object(await c.req.json().catch(() => null));
      strictKeys(body, ["actorId", "actorSessionId", "currentSessionId", "scope", "page", "limit"]);
      const ctx = context(body);
      if (body.currentSessionId !== undefined && body.currentSessionId !== ctx.actorSessionId)
        throw new SessionPolicyError("INVALID_SESSION_COMMAND", 422);
      const targetId = identifier(c.req.param("authUserId"));
      const page = body.page ?? 1,
        limit = body.limit ?? 25;
      if (
        !Number.isSafeInteger(page) ||
        Number(page) < 1 ||
        !Number.isSafeInteger(limit) ||
        Number(limit) < 1 ||
        Number(limit) > 100 ||
        !Number.isSafeInteger((Number(page) - 1) * Number(limit))
      )
        throw new SessionPolicyError("INVALID_SESSION_COMMAND", 422);
      const response = await inAuthTransaction(database, async (db) => {
        const proof = await authorizeSessionSponsor(db, targetId, ctx, false);
        const cutoff = proof.target?.sessions_valid_after ?? null;
        const targetPolicyValid =
          !["admin", "catalog_staff"].includes(proof.target?.role ?? "") ||
          (
            await db.query<{ grants: string[] | null }>(
              "SELECT access_effective_permissions($1) AS grants",
              [proof.target!.id],
            )
          ).rows[0]?.grants != null;
        // One statement provides a consistent count/page/as-of snapshot even
        // when the native authentication adapter creates sessions concurrently.
        const snapshot = (
          await db.query<{
            total: number;
            active_session_count: number;
            as_of: Date;
            items: Array<Session & { user_agent: string | null; cutoff_valid: boolean }>;
          }>(
            `WITH live AS MATERIALIZED (SELECT id,user_id,created_at,expires_at,"mfaVerifiedAt","superAdminVerifiedAt",user_agent,($2::timestamptz IS NULL OR created_at>$2) AS cutoff_valid FROM auth_sessions WHERE user_id=$1 AND expires_at>NOW()),
           page AS (SELECT * FROM live ORDER BY created_at DESC,id DESC LIMIT $3 OFFSET $4)
           SELECT count(*)::int AS total,count(*) FILTER(WHERE $2::timestamptz IS NULL OR created_at>$2)::int AS active_session_count,NOW() AS as_of,
           coalesce((SELECT json_agg(page) FROM page),'[]'::json) AS items FROM live`,
            [targetId, cutoff, limit, (Number(page) - 1) * Number(limit)],
          )
        ).rows[0];
        const rows = snapshot.items.map((s) => ({
          ...s,
          created_at: new Date(s.created_at),
          expires_at: new Date(s.expires_at),
          mfaVerifiedAt: s.mfaVerifiedAt ? new Date(s.mfaVerifiedAt) : null,
          superAdminVerifiedAt: s.superAdminVerifiedAt ? new Date(s.superAdminVerifiedAt) : null,
        }));
        return {
          items: rows.map((s) => ({
            id: s.id,
            created_at: s.created_at,
            expires_at: s.expires_at,
            is_current: s.id === proof.current.id,
            portal_access_valid:
              ["buyer", "admin", "catalog_staff", "super_admin"].includes(
                proof.target?.role ?? "",
              ) &&
              targetPolicyValid &&
              proof.target?.status === "active" &&
              !proof.target.password_change_required &&
              s.cutoff_valid,
            verification_state:
              proof.target?.role === "super_admin"
                ? verifiedAt(s.superAdminVerifiedAt, 7 * 86400)
                  ? "elevated"
                  : "elevation_required"
                : ["admin", "catalog_staff"].includes(proof.target?.role ?? "")
                  ? verifiedAt(s.mfaVerifiedAt)
                    ? "otp_verified"
                    : "otp_required"
                  : "normal",
            device_label: deviceLabel(s.user_agent),
          })),
          total: snapshot.total,
          active_session_count: snapshot.active_session_count,
          as_of: snapshot.as_of,
          page,
          limit,
        };
      });
      return c.json(response);
    } catch (error) {
      if (error instanceof SessionPolicyError) return c.json({ error: error.code }, error.status);
      return c.json({ error: "AUTH_SESSION_UNAVAILABLE" }, 503);
    }
  });
  router.post("/users/:authUserId/sessions/revoke", async (c) => {
    if (!internalAuthorized(c.req.header("x-internal-auth-admin-token")))
      return c.json({ error: "UNAUTHORIZED" }, 401);
    try {
      const body = object(await c.req.json().catch(() => null));
      strictKeys(body, [
        "actorId",
        "actorSessionId",
        "currentSessionId",
        "scope",
        "sessionId",
        "mode",
        "reason",
        "operationId",
        "confirmation",
      ]);
      const ctx = context(body);
      if (body.currentSessionId !== undefined && body.currentSessionId !== ctx.actorSessionId)
        throw new SessionPolicyError("INVALID_SESSION_COMMAND", 422);
      const targetId = identifier(c.req.param("authUserId"));
      if (
        typeof body.operationId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          body.operationId,
        )
      )
        throw new SessionPolicyError("INVALID_SESSION_COMMAND", 422);
      const operationId = body.operationId.toLowerCase(),
        mode = body.mode;
      if (
        !["single", "others", "all"].includes(String(mode)) ||
        (mode === "others" && ctx.scope !== "self") ||
        (mode !== "single" && body.sessionId !== undefined)
      )
        throw new SessionPolicyError("INVALID_SESSION_COMMAND", 422);
      const sessionId = mode === "single" ? identifier(body.sessionId) : null;
      const reason = redact(safeReason(body.reason, ctx.scope === "self"));
      const fingerprint = createHash("sha256")
        .update(
          JSON.stringify([
            ctx.actorId,
            ctx.actorSessionId,
            ctx.scope,
            targetId,
            mode,
            sessionId,
            typeof body.reason === "string" ? body.reason.trim() : null,
          ]),
        )
        .digest("hex");
      const response = await inAuthTransaction(database, async (db) => {
        await db.query("SELECT pg_advisory_xact_lock($1)", [POLICY_LOCK]);
        // Receipt replay is read-only and remains possible after this command
        // revoked its sponsor session. A new intent still requires live proof.
        const previous = (
          await db.query<{ metadata: { fingerprint: string; result: unknown } }>(
            "SELECT metadata FROM auth_audit_logs WHERE auth_user_id=$1 AND event_type='session_command' AND metadata->>'operation_id'=$2 ORDER BY id DESC LIMIT 1",
            [targetId, operationId],
          )
        ).rows[0];
        if (previous) {
          if (previous.metadata.fingerprint !== fingerprint)
            throw new SessionPolicyError("SESSION_OPERATION_CONFLICT", 409);
          return previous.metadata.result;
        }
        const proof = await authorizeSessionSponsor(db, targetId, ctx, true);
        if (ctx.scope === "super_admin") {
          const expected = [`USER ${proof.target?.id}`, proof.target?.email]
            .filter(Boolean)
            .map((x) => String(x).trim().toLowerCase());
          if (
            typeof body.confirmation !== "string" ||
            !expected.includes(body.confirmation.trim().toLowerCase())
          )
            throw new SessionPolicyError("CONFIRMATION_MISMATCH", 422);
        }
        const cutoff = (
          await db.query<{ cutoff: string }>(
            `SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cutoff`,
          )
        ).rows[0].cutoff;
        const deleted = await db.query<{ id: string }>(
          "DELETE FROM auth_sessions WHERE user_id=$1 AND created_at<=$2 AND ($3::text IS NULL OR id=$3) AND ($4::text IS NULL OR id<>$4) RETURNING id",
          [targetId, cutoff, sessionId, mode === "others" ? proof.current.id : null],
        );
        const result = {
          outcome: "success",
          revoked_count: deleted.rows.length,
          current_session_revoked: deleted.rows.some((s) => s.id === proof.current.id),
          cutoff,
          operation_id: operationId,
        };
        await db.query(
          "INSERT INTO auth_audit_logs(auth_user_id,portal_user_id,actor_user_id,event_type,outcome,metadata) VALUES ($1,$2,$3,'session_command','success',$4::json)",
          [
            targetId,
            proof.target?.id ?? null,
            proof.actor?.id ?? null,
            JSON.stringify({
              operation_id: operationId,
              fingerprint,
              mode,
              reason,
              result,
              request_id: /^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$/.test(
                c.req.header("x-request-id") ?? "",
              )
                ? redact(c.req.header("x-request-id")!)
                : null,
            }),
          ],
        );
        return result;
      });
      return c.json(response as Record<string, unknown>);
    } catch (error) {
      if (error instanceof SessionPolicyError) return c.json({ error: error.code }, error.status);
      return c.json({ error: "AUTH_SESSION_OUTCOME_UNCONFIRMED" }, 503);
    }
  });
  return router;
}
