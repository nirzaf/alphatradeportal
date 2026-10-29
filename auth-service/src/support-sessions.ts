import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Hono } from "hono";
import type { AuthService } from "./auth-factory.js";

type Database = {
  query: <T = unknown>(sql: string, values?: readonly unknown[]) => Promise<{ rows: T[] }>;
};
type Options = {
  auth: AuthService;
  database: Database;
  buyerBaseUrl: string;
  adminBaseUrl: string;
  superAdminBaseUrl: string;
};
type SupportGrant = {
  actor_id: number;
  actor_auth_id: string;
  actor_session_id: string;
  target_id: number;
  target_auth_id: string;
  role: "admin" | "buyer" | "catalog_staff";
  reason: string;
  handoff_expires: number;
  expires: number;
};
type Target = { id: number; auth_user_id: string; role: "admin" | "buyer" | "catalog_staff" };
type TargetIdentity = {
  email: string;
  email_verified: boolean;
  phone_number: string | null;
  phone_number_verified: boolean;
};
const hash = (code: string) => createHash("sha256").update(code).digest("hex");

export function matchesPortalOrigin(origin: string | undefined, configured: string): boolean {
  if (!origin) return false;
  const expected = new URL(configured);
  if (origin === expected.origin) return true;
  try {
    const actual = new URL(origin);
    const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
    return (
      loopback.has(expected.hostname) &&
      loopback.has(actual.hostname) &&
      actual.protocol === expected.protocol &&
      actual.port === expected.port &&
      actual.origin === origin
    );
  } catch {
    return false;
  }
}

/** Tab-scoped support grants reuse Better Auth's expiring verification store.
 * Only hashes of single-use handoff codes are stored; no login cookies are issued.
 */
export function createSupportSessionRoutes(options: Options) {
  const { auth, database } = options;
  const app = new Hono();
  const portalOrigin = (role: "admin" | "buyer") =>
    new URL(role === "admin" ? options.adminBaseUrl : options.buyerBaseUrl).origin;

  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    await next();
  });

  app.post("/start", async (c) => {
    if (!matchesPortalOrigin(c.req.header("origin"), options.superAdminBaseUrl))
      return c.json({ error: "SUPPORT_ORIGIN_REJECTED" }, 403);
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.json({ error: "Unauthorized" }, 401);
    const body = await c.req.json().catch(() => null);
    if (
      !body ||
      !Number.isSafeInteger(body.targetUserId) ||
      body.targetUserId <= 0 ||
      !["admin", "buyer"].includes(body.portal) ||
      (body.targetRole !== undefined &&
        (body.targetRole !== "catalog_staff" || body.portal !== "admin")) ||
      (body.reason !== undefined &&
        (typeof body.reason !== "string" ||
          body.reason.trim().length < 10 ||
          body.reason.trim().length > 500))
    )
      return c.json({ error: "INVALID_SUPPORT_REQUEST" }, 422);

    const targetRole = body.targetRole ?? body.portal;

    const actor = (
      await database.query<{ id: number; expires: number }>(
        `SELECT p.id, EXTRACT(EPOCH FROM s.expires_at)::bigint AS expires
       FROM portal_users p JOIN auth_sessions s ON s.user_id=p.auth_user_id
       WHERE s.id=$1 AND s.user_id=$2 AND s.expires_at > NOW()
         AND p.role='super_admin' AND p.status='active'
         AND p.password_change_required=false AND (p.sessions_valid_after IS NULL OR s.created_at>p.sessions_valid_after)
         AND s."superAdminVerifiedAt" BETWEEN NOW() - INTERVAL '15 minutes' AND NOW()`,
        [session.session.id, session.user.id],
      )
    ).rows[0];
    if (!actor) return c.json({ error: "SUPER_ADMIN_STEP_UP_REQUIRED" }, 403);
    const target = (
      await database.query<Target>(
        `SELECT p.id, p.auth_user_id, p.role FROM portal_users p
       JOIN auth_users u ON u.id=p.auth_user_id WHERE p.id=$1 AND p.role=$2`,
        [body.targetUserId, targetRole],
      )
    ).rows[0];
    if (!target) return c.json({ error: "SUPPORT_TARGET_UNAVAILABLE" }, 404);
    const actorId = Number(actor.id);
    const targetId = Number(target.id);
    if (!Number.isSafeInteger(actorId) || !Number.isSafeInteger(targetId))
      return c.json({ error: "SUPPORT_TARGET_UNAVAILABLE" }, 404);

    const now = Math.floor(Date.now() / 1000);
    const id = randomUUID();
    const code = randomBytes(32).toString("base64url");
    const grant: SupportGrant = {
      actor_id: actorId,
      actor_auth_id: session.user.id,
      actor_session_id: session.session.id,
      target_id: targetId,
      target_auth_id: target.auth_user_id,
      role: target.role,
      reason: body.reason?.trim() ?? "Super Admin support access",
      handoff_expires: now + 60,
      expires: Math.min(now + 15 * 60, Number(actor.expires)),
    };
    const result = await database.query<{ id: string }>(
      `WITH recent AS MATERIALIZED (
         SELECT value FROM auth_verifications
         WHERE (identifier LIKE 'support-handoff:%' OR identifier LIKE 'support-session:%')
           AND created_at > NOW() - INTERVAL '1 minute'
       ), grant_row AS (
         INSERT INTO auth_verifications (id,identifier,value,expires_at,created_at,updated_at)
         SELECT $1,$2,$3,$4,NOW(),NOW()
         WHERE (SELECT count(*) FROM recent WHERE value::jsonb->>'actor_session_id'=$5) < 5
         RETURNING id
       ), audit AS (
         INSERT INTO auth_audit_logs (auth_user_id,actor_user_id,portal_user_id,event_type,outcome,metadata,created_at)
         SELECT $6,$7,$8,'support_session_started','success',$9,NOW() FROM grant_row
       ) SELECT id FROM grant_row`,
      [
        id,
        `support-handoff:${hash(code)}`,
        JSON.stringify(grant),
        new Date(grant.expires * 1000),
        session.session.id,
        session.user.id,
        actorId,
        targetId,
        JSON.stringify({ support_session_id: id, role: target.role, reason: grant.reason }),
      ],
    );
    if (!result.rows[0]) return c.json({ error: "SUPPORT_RATE_LIMITED" }, 429);
    return c.json({ code, portal: body.portal, expiresIn: 60 });
  });

  app.post("/exchange", async (c) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.json({ error: "Unauthorized" }, 401);
    const body = await c.req.json().catch(() => null);
    if (
      !body ||
      typeof body.code !== "string" ||
      !/^[A-Za-z0-9_-]{43}$/.test(body.code) ||
      !["admin", "buyer"].includes(body.portal)
    )
      return c.json({ error: "INVALID_SUPPORT_HANDOFF" }, 400);
    if (!matchesPortalOrigin(c.req.header("origin"), portalOrigin(body.portal)))
      return c.json({ error: "SUPPORT_ORIGIN_REJECTED" }, 403);
    // One SQL update consumes the handoff once, even when two tabs race.
    const row = (
      await database.query<{ id: string; value: string }>(
        `WITH handoff AS MATERIALIZED (
         SELECT id,value FROM auth_verifications WHERE identifier=$1 AND expires_at > NOW()
       ) UPDATE auth_verifications v SET identifier='support-session:' || v.id, updated_at=NOW()
       FROM handoff h, auth_sessions s, portal_users actor, portal_users target
       WHERE v.id=h.id AND v.identifier=$1
         AND (h.value::jsonb->>'handoff_expires')::bigint > EXTRACT(EPOCH FROM NOW())
         AND h.value::jsonb->>'actor_session_id'=s.id AND s.id=$2 AND s.user_id=$3
         AND s.expires_at > NOW() AND s."superAdminVerifiedAt" > NOW() - INTERVAL '7 days'
         AND s."superAdminVerifiedAt" <= NOW()
         AND actor.auth_user_id=s.user_id AND actor.role='super_admin' AND actor.status='active'
         AND actor.password_change_required=false AND (actor.sessions_valid_after IS NULL OR s.created_at>actor.sessions_valid_after)
         AND target.auth_user_id=h.value::jsonb->>'target_auth_id'
         AND target.role=h.value::jsonb->>'role'
         AND (($4='buyer' AND target.role='buyer')
           OR ($4='admin' AND target.role IN ('admin','catalog_staff')))
       RETURNING v.id,v.value`,
        [`support-handoff:${hash(body.code)}`, session.session.id, session.user.id, body.portal],
      )
    ).rows[0];
    if (!row) return c.json({ error: "SUPPORT_HANDOFF_EXPIRED" }, 401);
    const grant: SupportGrant = JSON.parse(row.value);
    const target = (
      await database.query<TargetIdentity>(
        `SELECT email,email_verified,phone_number,phone_number_verified FROM auth_users WHERE id=$1`,
        [grant.target_auth_id],
      )
    ).rows[0];
    if (!target) return c.json({ error: "SUPPORT_TARGET_UNAVAILABLE" }, 401);
    const signed = await auth.api.signJWT({
      body: {
        payload: {
          sub: grant.target_auth_id,
          iat: Math.floor(Date.now() / 1000),
          exp: grant.expires,
          jti: row.id,
          support_session_id: row.id,
          support_actor_id: grant.actor_id,
          support_target_id: grant.target_id,
          support_role: grant.role,
          email: target.email,
          email_verified: target.email_verified,
          phone_number: target.phone_number,
          phone_number_verified: target.phone_number_verified,
          mfa: grant.role === "admin" || grant.role === "catalog_staff",
          super_admin_elevated: false,
        },
      },
    });
    return c.json({ token: signed.token });
  });

  app.post("/end", async (c) => {
    const token = c.req.header("authorization")?.replace(/^Bearer /i, "") ?? "";
    const verified = await auth.api.verifyJWT({ body: { token } }).catch(() => null);
    const payload = verified?.payload;
    if (!payload || typeof payload.support_session_id !== "string")
      return c.json({ error: "Unauthorized" }, 401);
    await database.query(
      `WITH ended AS (
         DELETE FROM auth_verifications WHERE id=$1 AND identifier='support-session:' || id
         RETURNING id,value
       ) INSERT INTO auth_audit_logs
         (auth_user_id,actor_user_id,portal_user_id,event_type,outcome,metadata,created_at)
         SELECT value::jsonb->>'actor_auth_id',(value::jsonb->>'actor_id')::bigint,
           (value::jsonb->>'target_id')::bigint,'support_session_ended','success',
           json_build_object('support_session_id',id),NOW() FROM ended`,
      [payload.support_session_id],
    );
    return c.json({ ok: true });
  });
  return app;
}
