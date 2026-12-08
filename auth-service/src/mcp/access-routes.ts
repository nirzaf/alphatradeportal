import { randomBytes, randomUUID } from "node:crypto";
import { Hono, type Context } from "hono";
import type { AuthService } from "../auth-factory.js";
import { SUPER_ADMIN_ELEVATION_TTL_SECONDS } from "../auth-policy.js";
import { matchesPortalOrigin } from "../support-sessions.js";
import { hashMcpToken, MCP_TOKEN_PREFIX, type McpDatabase } from "./credential.js";

const RECENT_STEP_UP_SECONDS = 15 * 60;
const CREATE_CONFIRMATION = "CREATE MCP ACCESS TOKEN";
const REVOKE_CONFIRMATION = "REVOKE MCP ACCESS TOKEN";
const LABEL_RE = /^[^\p{Cc}]{3,80}$/u;
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Operator = {
  auth_user_id: string;
  session_id: string;
  portal_user_id: number;
  session_expires_at: Date;
  elevated_at: Date;
};
type Options = {
  auth: AuthService;
  database: McpDatabase;
  superAdminBaseUrl: string;
  mcpEndpointUrl: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function createMcpAccessRoutes(options: Options) {
  const app = new Hono();
  const { auth, database } = options;

  app.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    c.header("Pragma", "no-cache");
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Content-Type-Options", "nosniff");
    await next();
  });

  async function operator(
    headers: Headers,
    requireRecentStepUp: boolean,
  ): Promise<Operator | null> {
    const session = await auth.api.getSession({ headers });
    if (!session) return null;
    const minimumAge = requireRecentStepUp
      ? RECENT_STEP_UP_SECONDS
      : SUPER_ADMIN_ELEVATION_TTL_SECONDS;
    const row = (
      await database.query<Operator>(
        `SELECT s.user_id AS auth_user_id, s.id AS session_id, p.id AS portal_user_id,
          s.expires_at AS session_expires_at, s."superAdminVerifiedAt" AS elevated_at
         FROM auth_sessions s
         JOIN portal_users p ON p.auth_user_id=s.user_id
         WHERE s.id=$1 AND s.user_id=$2 AND s.expires_at>NOW()
           AND p.role='super_admin' AND p.status='active'
           AND p.password_change_required=false
           AND (p.sessions_valid_after IS NULL OR s.created_at > p.sessions_valid_after)
           AND s."superAdminVerifiedAt" IS NOT NULL
           AND s."superAdminVerifiedAt" <= NOW()
           AND s."superAdminVerifiedAt" > NOW() - ($3::integer * INTERVAL '1 second')`,
        [session.session.id, session.user.id, minimumAge],
      )
    ).rows[0];
    if (!row || Number(row.portal_user_id) <= 0) return null;
    return { ...row, portal_user_id: Number(row.portal_user_id) };
  }

  async function withOperator<T>(
    c: Context,
    recent: boolean,
    action: (actor: Operator) => Promise<T>,
  ): Promise<T | Response> {
    const actor = await operator(c.req.raw.headers, recent);
    if (!actor)
      return c.json(
        { error: recent ? "SUPER_ADMIN_STEP_UP_REQUIRED" : "SUPER_ADMIN_ELEVATION_REQUIRED" },
        403,
      );
    return action(actor);
  }

  function trustedMutationOrigin(origin: string | undefined) {
    return matchesPortalOrigin(origin, options.superAdminBaseUrl);
  }

  app.get("/", async (c) => {
    return withOperator(c, false, async (actor) => {
      const rows = (
        await database.query<{
          id: string;
          label: string;
          created_at: Date;
          expires_at: Date;
        }>(
          `SELECT id, value::jsonb->>'label' AS label, created_at, expires_at
           FROM auth_verifications
           WHERE identifier LIKE 'mcp-token:%'
             AND value::jsonb->>'auth_user_id'=$1
           ORDER BY created_at DESC LIMIT 50`,
          [actor.auth_user_id],
        )
      ).rows;
      return c.json({
        items: rows.map((row) => ({
          id: row.id,
          label: row.label,
          createdAt: row.created_at,
          expiresAt: row.expires_at,
          status: new Date(row.expires_at).getTime() > Date.now() ? "active" : "expired",
        })),
        mcpUrl: options.mcpEndpointUrl,
        rateLimitPerMinute: 60,
        maxTokenLifetimeSeconds: SUPER_ADMIN_ELEVATION_TTL_SECONDS,
      });
    });
  });

  app.post("/", async (c) => {
    if (!trustedMutationOrigin(c.req.header("origin")))
      return c.json({ error: "MCP_ACCESS_ORIGIN_REJECTED" }, 403);
    const body = asRecord(await c.req.json().catch(() => null));
    const label = typeof body?.label === "string" ? body.label.trim() : "";
    if (!body || !LABEL_RE.test(label) || body.confirmation !== CREATE_CONFIRMATION)
      return c.json({ error: "INVALID_MCP_ACCESS_REQUEST" }, 422);
    return withOperator(c, true, async (actor) => {
      const now = Date.now();
      const expiresAt = new Date(
        Math.min(
          new Date(actor.session_expires_at).getTime(),
          new Date(actor.elevated_at).getTime() + SUPER_ADMIN_ELEVATION_TTL_SECONDS * 1000,
        ),
      );
      if (expiresAt.getTime() <= now)
        return c.json({ error: "SUPER_ADMIN_ELEVATION_EXPIRED" }, 403);
      const token = `${MCP_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
      const id = randomUUID();
      const identifier = `mcp-token:${hashMcpToken(token)}`;
      const metadata = {
        auth_user_id: actor.auth_user_id,
        session_id: actor.session_id,
        portal_user_id: actor.portal_user_id,
        label,
        created_at: new Date(now).toISOString(),
        rate_window: 0,
        rate_count: 0,
      };
      const created = (
        await database.query<{ id: string }>(
          `WITH token_row AS (
             INSERT INTO auth_verifications
               (id,identifier,value,expires_at,created_at,updated_at)
             VALUES ($1,$2,$3,$4,NOW(),NOW()) RETURNING id
           ), audit_row AS (
             INSERT INTO auth_audit_logs
               (auth_user_id,portal_user_id,actor_user_id,event_type,outcome,metadata,created_at)
             SELECT $5,$6,$6,'mcp_access_token_created','success',$7::jsonb,NOW()
             FROM token_row
           ) SELECT id FROM token_row`,
          [
            id,
            identifier,
            JSON.stringify(metadata),
            expiresAt,
            actor.auth_user_id,
            actor.portal_user_id,
            JSON.stringify({ token_id: id, label, expires_at: expiresAt.toISOString() }),
          ],
        )
      ).rows[0];
      if (!created) return c.json({ error: "MCP_ACCESS_CREATE_UNCONFIRMED" }, 503);
      return c.json({
        id,
        label,
        token,
        mcpUrl: options.mcpEndpointUrl,
        createdAt: new Date(now).toISOString(),
        expiresAt: expiresAt.toISOString(),
        shownOnce: true,
      });
    });
  });

  app.delete("/:id", async (c) => {
    if (!trustedMutationOrigin(c.req.header("origin")))
      return c.json({ error: "MCP_ACCESS_ORIGIN_REJECTED" }, 403);
    const id = c.req.param("id");
    if (!ID_RE.test(id)) return c.json({ error: "INVALID_MCP_ACCESS_ID" }, 422);
    const body = asRecord(await c.req.json().catch(() => null));
    if (body?.confirmation !== REVOKE_CONFIRMATION)
      return c.json({ error: "INVALID_MCP_ACCESS_REQUEST" }, 422);
    return withOperator(c, true, async (actor) => {
      const revoked = (
        await database.query<{ id: string }>(
          `WITH removed AS (
             DELETE FROM auth_verifications
             WHERE id=$1 AND identifier LIKE 'mcp-token:%'
               AND value::jsonb->>'auth_user_id'=$2
             RETURNING id, value
           ), audit_row AS (
             INSERT INTO auth_audit_logs
               (auth_user_id,portal_user_id,actor_user_id,event_type,outcome,metadata,created_at)
             SELECT $2,$3,$3,'mcp_access_token_revoked','success',
               jsonb_build_object('token_id',removed.id,'label',removed.value::jsonb->>'label'),NOW()
             FROM removed
           ) SELECT id FROM removed`,
          [id, actor.auth_user_id, actor.portal_user_id],
        )
      ).rows[0];
      if (!revoked) return c.json({ error: "MCP_ACCESS_TOKEN_NOT_FOUND" }, 404);
      return c.json({ ok: true, id });
    });
  });

  return app;
}
