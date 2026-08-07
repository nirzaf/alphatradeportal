import { serve } from "@hono/node-server";
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import { auth } from "./auth.js";
import { database } from "./auth.js";
import { assertProductionSecrets, config } from "./config.js";
import { sendTemplateMail } from "./mailer.js";
import { isMailTemplate } from "./templates.js";

assertProductionSecrets();

const app = new Hono();

app.get("/health", (c) => c.json({ status: "ok" }));

function codeHash(sessionId: string, code: string): string {
  return createHmac("sha256", config.secret).update(`${sessionId}:${code}`).digest("hex");
}

function internalAuthorized(token: string | undefined): boolean {
  if (!token) return false;
  const received = Buffer.from(token);
  const expected = Buffer.from(config.internalAuthAdminToken);
  return received.length === expected.length && timingSafeEqual(received, expected);
}

async function currentSession(c: Context): Promise<any | null> {
  const result = await (auth.api as any).getSession({ headers: c.req.raw.headers });
  return result?.session && result?.user ? result : null;
}

async function auditAuthEvent(userId: string, eventType: string, outcome: "success" | "failure", metadata: Record<string, unknown> = {}): Promise<void> {
  await database.query(
    "INSERT INTO auth_audit_logs (auth_user_id, event_type, outcome, metadata, created_at) VALUES ($1,$2,$3,$4,NOW())",
    [userId, eventType, outcome, metadata],
  ).catch(() => undefined);
}

// Better Auth does not answer CORS preflights itself, so the Hono CORS
// middleware serves OPTIONS and stamps headers on trusted-origin responses.
app.use(
  "/api/auth/*",
  cors({
    origin: config.trustedOrigins,
    credentials: true,
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization", "Idempotency-Key"],
    maxAge: 86400,
  }),
);

app.post("/api/auth/admin/request-otp", async (c) => {
  const sessionResult = await currentSession(c);
  if (!sessionResult) return c.json({ error: "Unauthorized" }, 401);
  const { session, user } = sessionResult;
  const profile = await database.query<{ role: string; status: string; contact_name: string | null }>(
    "SELECT role, status, contact_name FROM portal_users WHERE auth_user_id = $1", [user.id],
  );
  if (profile.rows[0]?.role !== "admin" || profile.rows[0]?.status !== "active") {
    await auditAuthEvent(user.id, "admin_email_otp_requested", "failure");
    return c.json({ error: "Administrator verification is unavailable" }, 403);
  }
  const previous = await database.query<{ last_sent_at: Date }>(
    "SELECT last_sent_at FROM auth_super_admin_challenges WHERE session_id = $1 AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1", [session.id],
  );
  if (previous.rows[0] && Date.now() - new Date(previous.rows[0].last_sent_at).getTime() < 60_000) {
    return c.json({ error: "Please wait before requesting another code" }, 429);
  }
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await database.query(
    "INSERT INTO auth_super_admin_challenges (id,user_id,session_id,code_hash,expires_at,last_sent_at) VALUES ($1,$2,$3,$4,NOW() + INTERVAL '5 minutes',NOW())",
    [crypto.randomUUID(), user.id, session.id, codeHash(session.id, code)],
  );
  await sendTemplateMail("admin-otp", user.email, { name: profile.rows[0]?.contact_name ?? user.name, code });
  await auditAuthEvent(user.id, "admin_email_otp_requested", "success");
  return c.json({ ok: true, expiresIn: 300 });
});

app.post("/api/auth/admin/verify-otp", async (c) => {
  const sessionResult = await currentSession(c);
  if (!sessionResult) return c.json({ error: "Unauthorized" }, 401);
  const code = String((await c.req.json().catch(() => ({})) as { code?: unknown }).code ?? "");
  if (!/^\d{6}$/.test(code)) return c.json({ error: "Invalid verification code" }, 422);
  const { session, user } = sessionResult;
  const challenge = await database.query<{ id: string; code_hash: string; attempts: number }>(
    "SELECT id, code_hash, attempts FROM auth_super_admin_challenges WHERE user_id=$1 AND session_id=$2 AND consumed_at IS NULL AND expires_at > NOW() ORDER BY created_at DESC LIMIT 1", [user.id, session.id],
  );
  const current = challenge.rows[0];
  const suppliedHash = codeHash(session.id, code);
  const valid = current && current.attempts < 5 && timingSafeEqual(Buffer.from(current.code_hash), Buffer.from(suppliedHash));
  if (!valid) {
    if (current) await database.query("UPDATE auth_super_admin_challenges SET attempts = attempts + 1 WHERE id=$1", [current.id]);
    await auditAuthEvent(user.id, "admin_email_otp_verified", "failure");
    return c.json({ error: "Invalid verification code" }, 403);
  }
  await database.query("UPDATE auth_super_admin_challenges SET consumed_at=NOW() WHERE id=$1", [current.id]);
  await database.query('UPDATE auth_sessions SET "mfaVerifiedAt"=NOW() WHERE id=$1', [session.id]);
  await auditAuthEvent(user.id, "admin_email_otp_verified", "success");
  return c.json({ ok: true });
});

app.post("/api/auth/super-admin/request-otp", async (c) => {
  const sessionResult = await currentSession(c);
  if (!sessionResult) return c.json({ error: "Unauthorized" }, 401);
  const { session, user } = sessionResult;
  const profile = await database.query<{ role: string; status: string; contact_name: string | null }>(
    "SELECT role, status, contact_name FROM portal_users WHERE auth_user_id = $1",
    [user.id],
  );
  if (profile.rows[0]?.role !== "super_admin" || profile.rows[0]?.status !== "active") {
    await auditAuthEvent(user.id, "super_admin_otp_requested", "failure");
    return c.json({ error: "Super Admin verification is unavailable" }, 403);
  }
  const previous = await database.query<{ last_sent_at: Date }>(
    "SELECT last_sent_at FROM auth_super_admin_challenges WHERE session_id = $1 AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1",
    [session.id],
  );
  if (previous.rows[0] && Date.now() - new Date(previous.rows[0].last_sent_at).getTime() < 60_000) {
    return c.json({ error: "Please wait before requesting another code" }, 429);
  }
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const id = crypto.randomUUID();
  await database.query(
    "INSERT INTO auth_super_admin_challenges (id,user_id,session_id,code_hash,expires_at,last_sent_at) VALUES ($1,$2,$3,$4,NOW() + INTERVAL '5 minutes',NOW())",
    [id, user.id, session.id, codeHash(session.id, code)],
  );
  await sendTemplateMail("super-admin-otp", user.email, { name: profile.rows[0]?.contact_name ?? user.name, code });
  await auditAuthEvent(user.id, "super_admin_otp_requested", "success");
  return c.json({ ok: true, expiresIn: 300 });
});

app.post("/api/auth/super-admin/verify-otp", async (c) => {
  const sessionResult = await currentSession(c);
  if (!sessionResult) return c.json({ error: "Unauthorized" }, 401);
  const code = String((await c.req.json().catch(() => ({})) as { code?: unknown }).code ?? "");
  if (!/^\d{6}$/.test(code)) return c.json({ error: "Invalid verification code" }, 422);
  const { session, user } = sessionResult;
  const challenge = await database.query<{ id: string; code_hash: string; attempts: number }>(
    "SELECT id, code_hash, attempts FROM auth_super_admin_challenges WHERE user_id=$1 AND session_id=$2 AND consumed_at IS NULL AND expires_at > NOW() ORDER BY created_at DESC LIMIT 1",
    [user.id, session.id],
  );
  const current = challenge.rows[0];
  const suppliedHash = codeHash(session.id, code);
  const valid = current && current.attempts < 5 && timingSafeEqual(Buffer.from(current.code_hash), Buffer.from(suppliedHash));
  if (!valid) {
    if (current) await database.query("UPDATE auth_super_admin_challenges SET attempts = attempts + 1 WHERE id=$1", [current.id]);
    await auditAuthEvent(user.id, "super_admin_otp_verified", "failure");
    return c.json({ error: "Invalid verification code" }, 403);
  }
  await database.query("UPDATE auth_super_admin_challenges SET consumed_at=NOW() WHERE id=$1", [current.id]);
  await database.query('UPDATE auth_sessions SET "superAdminVerifiedAt"=NOW() WHERE id=$1', [session.id]);
  await auditAuthEvent(user.id, "super_admin_otp_verified", "success");
  return c.json({ ok: true, elevatedUntil: Math.floor((Date.now() + 15 * 60 * 1000) / 1000) });
});

app.post("/internal/auth/users/:authUserId/revoke-sessions", async (c) => {
  if (!internalAuthorized(c.req.header("x-internal-auth-admin-token"))) return c.json({ error: "Unauthorized" }, 401);
  const authUserId = c.req.param("authUserId");
  await database.query("DELETE FROM auth_sessions WHERE user_id=$1", [authUserId]);
  await auditAuthEvent(authUserId, "sessions_revoked", "success");
  return c.json({ ok: true });
});

app.post("/internal/auth/users/:authUserId/reset-mfa", async (c) => {
  if (!internalAuthorized(c.req.header("x-internal-auth-admin-token"))) return c.json({ error: "Unauthorized" }, 401);
  const authUserId = c.req.param("authUserId");
  const identity = await database.query<{ email: string; name: string }>("SELECT email,name FROM auth_users WHERE id=$1", [authUserId]);
  if (!identity.rows[0]) return c.json({ error: "Not found" }, 404);
  await database.query('DELETE FROM auth_two_factor WHERE "userId"=$1', [authUserId]);
  await database.query('UPDATE auth_users SET "twoFactorEnabled"=false, updated_at=NOW() WHERE id=$1', [authUserId]);
  await database.query("DELETE FROM auth_sessions WHERE user_id=$1", [authUserId]);
  await sendTemplateMail("mfa-reset", identity.rows[0].email, { name: identity.rows[0].name });
  await auditAuthEvent(authUserId, "mfa_reset", "success");
  return c.json({ ok: true });
});

app.post("/internal/auth/users/:authUserId/password-reset", async (c) => {
  if (!internalAuthorized(c.req.header("x-internal-auth-admin-token"))) return c.json({ error: "Unauthorized" }, 401);
  const authUserId = c.req.param("authUserId");
  const identity = await database.query<{ email: string }>("SELECT email FROM auth_users WHERE id=$1", [authUserId]);
  if (!identity.rows[0]) return c.json({ error: "Not found" }, 404);
  const profile = await database.query<{ role: string }>("SELECT role FROM portal_users WHERE auth_user_id=$1", [authUserId]);
  const role = profile.rows[0]?.role;
  const portalBaseUrl = role === "super_admin"
    ? config.superAdminBaseUrl
    : role === "admin" ? config.adminBaseUrl : config.buyerBaseUrl;
  await (auth.api as any).requestPasswordReset({ body: { email: identity.rows[0].email, redirectTo: `${portalBaseUrl}/reset-password` } });
  await database.query("DELETE FROM auth_sessions WHERE user_id=$1", [authUserId]);
  await auditAuthEvent(authUserId, "emergency_password_reset", "success");
  return c.json({ ok: true });
});

// OPTIONS included so non-preflight requests still reach Better Auth.
app.on(["GET", "POST", "OPTIONS"], "/api/auth/*", async (c) => {
  const path = new URL(c.req.url).pathname;
  const isMfaVerification = path.endsWith("/two-factor/verify-totp") || path.endsWith("/two-factor/verify-backup-code");
  // Enrollment verification uses the already-authenticated request session,
  // while sign-in verification can create a new session in the response.
  const requestSession = isMfaVerification ? await currentSession(c).catch(() => null) : null;
  const response = await auth.handler(c.req.raw);
  if (response.ok && isMfaVerification) {
    const body = await response.clone().json().catch(() => null) as any;
    let sessionId = requestSession?.session?.id ?? body?.session?.id;
    if (!sessionId && typeof body?.token === "string") {
      sessionId = (await database.query<{ id: string }>("SELECT id FROM auth_sessions WHERE token=$1", [body.token])).rows[0]?.id;
    }
    if (sessionId) await database.query('UPDATE auth_sessions SET "mfaVerifiedAt"=NOW() WHERE id=$1', [sessionId]);
  }
  return response;
});

app.post("/internal/mail/send", async (c) => {
  if (c.req.header("x-internal-mail-token") !== config.internalMailToken) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  const body = await c.req.json().catch(() => null) as {
    template?: unknown;
    to?: unknown;
    data?: Record<string, string | number | undefined>;
  } | null;
  if (!body || !isMailTemplate(body.template) || typeof body.to !== "string" || !body.to.includes("@")) {
    return c.json({ error: "Invalid mail request" }, 422);
  }
  await sendTemplateMail(body.template, body.to, body.data ?? {});
  return c.json({ ok: true });
});

serve({ fetch: app.fetch, port: config.port });
console.log(`ALPHA TRADE CENTRE Auth listening on ${config.port}`);
