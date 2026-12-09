import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { randomUUID } from "node:crypto";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { observeRecoveryDelivery } from "./recovery-delivery.js";
import { normalSessionState, portalAccessValid } from "./normal-session.js";
import { createStaffManagementRoutes } from "./staff-management.js";
import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import type { config as productionConfig } from "./config.js";
import { isMailTemplate } from "./templates.js";
import {
  isSyntheticPhoneEmail,
  maskPhoneNumber,
  normalizeSriLankanMobile,
  syntheticEmailForPhone,
} from "./phone.js";
import type { SmsGateway } from "./sms.js";
import { OtpDeliveryUnavailableError } from "./otp-delivery.js";
import { traceTestOtp } from "./otp-trace.js";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "./password-policy.js";
import { syncPortalIdentity, syncPortalIdentityWithRetry } from "./identity-sync.js";
import type {
  DeliveryContext,
  TrackedMailSender,
  TrackedSmsGateway,
} from "./communication-metrics.js";
import { communicationAlreadyAccepted } from "./delivery-ledger.js";
import { SUPER_ADMIN_ELEVATION_TTL_SECONDS } from "./auth-policy.js";
import { assertAuthJwtCapability, type AuthService } from "./auth-factory.js";
import {
  BUYER_REGISTRATION_OTP_PROOF_HEADER,
  createBuyerRegistrationOtpProof,
  isPendingBuyerRegistrationActive,
  openPendingBuyerRegistration,
  pendingBuyerRegistrationIdentifier,
  sealPendingBuyerRegistration,
} from "./pending-buyer-registration.js";
import {
  createSessionManagementRoutes,
  cleanupSessionSnapshot,
  authorizeStaffSponsor,
  authorizeSessionSponsor,
  safeReason,
  type SponsorContext,
  parseCutoff,
  inAuthTransaction,
  POLICY_LOCK,
  SessionPolicyError,
  type AuthDatabase as SessionDatabase,
} from "./session-management.js";
import { createSupportSessionRoutes } from "./support-sessions.js";
import { createMcpAccessRoutes } from "./mcp/access-routes.js";
import { createMcpRoute } from "./mcp/route.js";

type CorrelationContext = {
  requestId: string;
  parentCorrelationId: string | null;
};

type AuthEnvironment = {
  Variables: {
    requestContext?: CorrelationContext;
  };
};

type DatabaseQueryResult<T> = {
  rows: T[];
  rowCount: number | null;
};

type EmailOtpPurpose = "admin-email-verification" | "super-admin-email-verification";

type AuthDatabase = {
  connect?: SessionDatabase["connect"];
  query: <T = unknown>(
    text: string,
    values?: readonly unknown[],
  ) => Promise<DatabaseQueryResult<T>>;
};

type SessionSnapshot = {
  session: { id: string };
  user: {
    id: string;
    email: string;
    name: string;
    phoneNumber?: string | null;
    phoneNumberVerified?: boolean;
  };
};

type AuthAppDependencies = {
  auth: AuthService;
  database: AuthDatabase;
  config: typeof productionConfig;
  sendTemplateMail: TrackedMailSender;
  smsGateway: SmsGateway | TrackedSmsGateway;
  readinessTimeoutMs?: number;
};

type AuthReadinessChecks = {
  database: "ok" | "unavailable";
  session_store: "ok" | "unavailable";
  jwks: "ok" | "unavailable";
};

const SENSITIVE_KEY =
  /(password|passwd|token|otp|secret|authorization|cookie|api[_-]?key|smtp|credential|mfa)/i;
// Accept gateway/client correlation IDs while preventing header/log injection.
// UUIDs remain valid, as do safe opaque IDs such as corr-a1b2c3d4.
const CORRELATION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$/;
const DELIVERY_KEY_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,179}$/;
const MAIL_ATTACHMENT_FILENAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,189}$/;
const MAX_MAIL_ATTACHMENT_BYTES = 1024 * 1024;
const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE_RE = /(?<!\d)(?:\+?94|0)7\d{8}(?!\d)/g;
const URL_CREDENTIAL_RE = /([a-z][a-z0-9+.-]*:\/\/[^\s:/?#]+):[^\s@/?#]+@/gi;

function sanitizeCorrelationId(raw: string | undefined): string | null {
  const value = raw?.trim() ?? "";
  return CORRELATION_ID_RE.test(value) ? value : null;
}

function sanitizeDeliveryKey(raw: string | undefined): string | null {
  const value = raw?.trim() ?? "";
  return DELIVERY_KEY_RE.test(value) ? value : null;
}

function getCorrelationContext(c: Context<AuthEnvironment>): CorrelationContext {
  const requestId =
    sanitizeCorrelationId(c.req.header("x-correlation-id")) ||
    sanitizeCorrelationId(c.req.header("x-request-id")) ||
    randomUUID();
  return {
    requestId,
    parentCorrelationId: sanitizeCorrelationId(c.req.header("x-parent-correlation-id")),
  };
}

function resolveRequestContext(c: Context<AuthEnvironment>): CorrelationContext {
  return c.get("requestContext") ?? getCorrelationContext(c);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function isSessionSnapshot(value: unknown): value is SessionSnapshot {
  const record = asRecord(value);
  const session = asRecord(record?.session);
  const user = asRecord(record?.user);
  return (
    typeof session?.id === "string" &&
    typeof user?.id === "string" &&
    typeof user.email === "string" &&
    typeof user.name === "string"
  );
}

function isUniqueConstraintError(value: unknown): boolean {
  return asRecord(value)?.code === "23505";
}

function actionFromPath(path: string): string {
  if (path.includes("/sign-in")) return "auth.login";
  if (path.includes("/sign-out")) return "auth.logout";
  if (path.includes("/sign-up") || path.includes("/register")) return "auth.buyer.register";
  if (path.includes("/session")) return "auth.session";
  if (path.includes("/refresh")) return "auth.session.refresh";
  if (path.includes("/two-factor/verify")) return "auth.mfa.verify";
  if (path.includes("/request-password-reset")) return "auth.password_reset.request";
  if (path.includes("/reset-password")) return "auth.password_reset.verify";
  if (path.includes("/phone-number/send-otp")) return "auth.phone_otp.send";
  if (path.includes("/phone-number/verify")) return "auth.phone_otp.verify";
  if (path.includes("/admin/request-otp")) return "auth.admin.otp.request";
  if (path.includes("/admin/verify-otp")) return "auth.admin.otp.verify";
  if (path.includes("/super-admin/request-otp")) return "auth.super_admin.otp.request";
  if (path.includes("/super-admin/verify-otp")) return "auth.super_admin.otp.verify";
  if (path.includes("/buyer/register")) return "auth.buyer.register";
  if (path.includes("/buyer/add-email")) return "auth.buyer.email.add";
  if (path.includes("/verify-email")) return "auth.buyer.email.verify";
  return "auth.http.request";
}

function setCorrelationHeaders(
  c: Context<AuthEnvironment>,
  requestContext: CorrelationContext,
): void {
  c.res.headers?.set("x-correlation-id", requestContext.requestId);
  c.res.headers?.set("x-request-id", requestContext.requestId);
  if (requestContext.parentCorrelationId) {
    c.res.headers?.set("x-parent-correlation-id", requestContext.parentCorrelationId);
  }
}

function redactString(value: string, configuredSecrets: string[] = []): string {
  let cleaned = value
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(
      /(password|passwd|token|otp|secret|authorization|cookie|api[_-]?key|smtp[_-]?password)(["']?\s*[:=]\s*["']?)([^\s,;&}\]"']+)/gi,
      "$1$2[redacted]",
    )
    .replace(URL_CREDENTIAL_RE, "$1:[redacted]@")
    .replace(EMAIL_RE, "[redacted-email]")
    .replace(PHONE_RE, "[redacted-phone]");
  for (const secret of configuredSecrets) {
    if (secret.length >= 4) cleaned = cleaned.split(secret).join("[redacted]");
  }
  return cleaned;
}

function redactSensitive(value: unknown, configuredSecrets: string[] = []): unknown {
  if (Array.isArray(value)) return value.map((item) => redactSensitive(item, configuredSecrets));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        SENSITIVE_KEY.test(key) ? "[redacted]" : redactSensitive(item, configuredSecrets),
      ]),
    );
  }
  return typeof value === "string" ? redactString(value, configuredSecrets) : value;
}

function safeLog(
  level: "info" | "warn" | "error",
  c: Context<AuthEnvironment>,
  requestContext: CorrelationContext,
  environment: string,
  outcome: "success" | "failure",
  action: string,
  statusCode: number,
  message: string,
  extra: Record<string, unknown> = {},
  secrets: string[] = [],
) {
  const safeExtra = redactSensitive(extra, secrets) as Record<string, unknown>;
  const method = c.req.method;
  const path = new URL(c.req.url).pathname;
  const payload = {
    timestamp: new Date().toISOString(),
    level: level.toUpperCase(),
    service: "auth-service",
    environment,
    request_id: requestContext.requestId,
    correlation_id: requestContext.requestId,
    parent_correlation_id: requestContext.parentCorrelationId,
    action,
    status_code: statusCode,
    status: statusCode,
    outcome,
    component: "http",
    method,
    path,
    ...safeExtra,
    message,
  };
  if (level === "error") {
    console.error(JSON.stringify(payload));
  } else if (level === "warn") {
    console.warn(JSON.stringify(payload));
  } else {
    console.info(JSON.stringify(payload));
  }
}

function logAuthFlow(
  c: Context<AuthEnvironment>,
  requestContext: CorrelationContext,
  environment: string,
  action: string,
  outcome: "success" | "failure",
  statusCode: number,
  extra: Record<string, unknown> = {},
) {
  const level = outcome === "failure" || statusCode >= 500 ? "error" : "info";
  safeLog(
    level,
    c,
    requestContext,
    environment,
    outcome,
    action,
    statusCode,
    `${action} ${outcome}`,
    extra,
  );
}

export function createAuthApp({
  auth,
  database,
  config,
  sendTemplateMail,
  smsGateway,
  readinessTimeoutMs = 2_000,
}: AuthAppDependencies) {
  const app = new Hono<AuthEnvironment>();
  const configuredSecrets = [
    config.secret,
    config.internalMailToken,
    config.internalAuthAdminToken,
    config.smtp.password,
    config.mail?.resendApiKey,
    config.mail?.usesendApiKey,
    config.sms?.textLkApiToken,
  ].filter((value): value is string => typeof value === "string" && value.length >= 4);

  const trustedOrigins = new Set(config.trustedOrigins.map((origin) => new URL(origin).origin));

  function requestOrigin(c: Context<AuthEnvironment>): string | null {
    const origin = c.req.header("origin");
    if (origin) {
      try {
        return new URL(origin).origin;
      } catch {
        return null;
      }
    }
    const referer = c.req.header("referer");
    if (referer) {
      try {
        return new URL(referer).origin;
      } catch {
        return null;
      }
    }
    return null;
  }

  app.use("*", async (c, next) => {
    const startedAt = performance.now();
    const requestContext = getCorrelationContext(c);
    c.set("requestContext", requestContext);
    await next();
    const durationMs = Math.round((performance.now() - startedAt) * 100) / 100;
    const statusCode = (c.res as Response).status;
    setCorrelationHeaders(c, requestContext);
    const outcome = statusCode < 400 ? "success" : "failure";
    logAuthFlow(
      c,
      requestContext,
      config.environment,
      actionFromPath(new URL(c.req.url).pathname),
      outcome,
      statusCode,
      {
        user_agent: c.req.header("user-agent"),
        duration_ms: durationMs,
      },
    );
  });

  app.onError((error, c) => {
    const requestContext = resolveRequestContext(c);
    const statusCode = 500;
    logAuthFlow(
      c,
      requestContext,
      config.environment,
      actionFromPath(new URL(c.req.url).pathname),
      "failure",
      statusCode,
      { error_type: error instanceof Error ? error.name : "UnknownError" },
    );
    c.header("x-correlation-id", requestContext.requestId);
    c.header("x-request-id", requestContext.requestId);
    if (requestContext.parentCorrelationId) {
      c.header("x-parent-correlation-id", requestContext.parentCorrelationId);
    }
    return c.json(
      {
        error: "Internal server error",
        code: "INTERNAL_SERVER_ERROR",
        message: "The service could not complete the request. Please try again.",
        request_id: requestContext.requestId,
      },
      statusCode,
    );
  });

  const serviceMetadata = {
    service: "auth-service",
    version: config.appVersion || "unknown",
    release: config.releaseSha || "unknown",
    deployed_at: config.deployedAt || "unknown",
  };

  async function bounded<T>(operation: Promise<T>): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("AUTH_READINESS_TIMEOUT")), readinessTimeoutMs);
    });
    try {
      return await Promise.race([operation, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  app.get("/health", (c) => c.json({ status: "ok", ...serviceMetadata }));

  app.get("/health/live", (c) => c.json({ status: "live", ...serviceMetadata }));

  app.get("/health/ready", async (c) => {
    const checks: AuthReadinessChecks = {
      database: "unavailable",
      session_store: "unavailable",
      jwks: "unavailable",
    };
    const unavailable = (dependency: keyof AuthReadinessChecks, error: unknown) => {
      safeLog(
        "warn",
        c,
        resolveRequestContext(c),
        config.environment,
        "failure",
        "auth.health.readiness",
        503,
        "Auth readiness dependency unavailable",
        { dependency, error_type: error instanceof Error ? error.name : "UnknownError" },
        configuredSecrets,
      );
    };

    try {
      await bounded(database.query("SELECT 1"));
      checks.database = "ok";
    } catch (error) {
      unavailable("database", error);
      return c.json({ status: "not_ready", checks, ...serviceMetadata }, 503);
    }

    try {
      await bounded(
        database.query(
          "SELECT s.id, s.token, s.user_id, s.expires_at, u.id FROM auth_sessions AS s JOIN auth_users AS u ON u.id=s.user_id LIMIT 0",
        ),
      );
      checks.session_store = "ok";
    } catch (error) {
      unavailable("session_store", error);
    }

    try {
      // Better Auth lazily creates a key while signing. auth:migrate provisions
      // one first; this guard keeps recurring readiness checks read-only.
      const keys = await bounded(
        database.query<{ id: string }>(
          "SELECT id FROM auth_jwks WHERE (expires_at IS NULL OR expires_at > NOW()) AND (alg IS NULL OR alg='EdDSA') AND public_key <> '' AND private_key <> '' ORDER BY created_at DESC LIMIT 1",
        ),
      );
      if (!keys.rows[0]) throw new Error("AUTH_JWKS_UNAVAILABLE");
      await bounded(assertAuthJwtCapability(auth));
      checks.jwks = "ok";
    } catch (error) {
      unavailable("jwks", error);
    }

    const ready = Object.values(checks).every((value) => value === "ok");
    return ready
      ? c.json({ status: "ready", checks, ...serviceMetadata })
      : c.json({ status: "not_ready", checks, ...serviceMetadata }, 503);
  });

  function codeHash(sessionId: string, purpose: EmailOtpPurpose, code: string): string {
    const digest = createHmac("sha256", config.secret)
      .update(`${purpose}:${sessionId}:${code}`)
      .digest("hex");
    return `${purpose}:${digest}`;
  }

  function emailTokenHash(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }

  function trustedBuyerCallback(raw: unknown): string {
    if (typeof raw !== "string" || !raw) return config.buyerBaseUrl;
    try {
      const candidate = new URL(raw);
      return config.trustedOrigins.includes(candidate.origin)
        ? candidate.toString()
        : config.buyerBaseUrl;
    } catch {
      return config.buyerBaseUrl;
    }
  }

  function emailLooksValid(value: string): boolean {
    return value.length <= 190 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  }

  function tokenMatches(token: string | undefined, expectedToken: string): boolean {
    if (!token) return false;
    // Equal-length digests keep the comparison constant-time without
    // revealing the configured token's length.
    const received = createHash("sha256").update(token).digest();
    const expected = createHash("sha256").update(expectedToken).digest();
    return timingSafeEqual(received, expected);
  }

  function internalAuthorized(token: string | undefined): boolean {
    return tokenMatches(token, config.internalAuthAdminToken);
  }

  function internalMailAuthorized(token: string | undefined): boolean {
    return tokenMatches(token, config.internalMailToken);
  }

  async function currentSession(
    c: Context<AuthEnvironment>,
    database: AuthAppDependencies["database"],
  ): Promise<SessionSnapshot | null> {
    const result = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!isSessionSnapshot(result)) return null;
    await normalSessionState(database, result.user.id, result.session.id);
    if (result.user.id) {
      await syncPortalIdentityWithRetry(
        database,
        { id: result.user.id, email: result.user.email, phoneNumber: result.user.phoneNumber },
        (error, attempt) => {
          console.error(
            JSON.stringify({
              action: "auth.identity_sync",
              outcome: "failure",
              attempt,
              auth_user_id: result.user.id,
              error_type: error instanceof Error ? error.name : "UnknownError",
            }),
          );
        },
      );
    }
    return result;
  }

  async function auditAuthEvent(
    userId: string | null,
    eventType: string,
    outcome: "success" | "failure",
    metadata: Record<string, unknown> = {},
  ): Promise<void> {
    await database
      .query(
        "INSERT INTO auth_audit_logs (auth_user_id, event_type, outcome, metadata, created_at) VALUES ($1,$2,$3,$4,NOW())",
        [userId, eventType, outcome, redactSensitive(metadata, configuredSecrets)],
      )
      .catch(() => undefined);
  }

  async function verifyEmailOtp(
    userId: string,
    sessionId: string,
    purpose: EmailOtpPurpose,
    expectedRoles: readonly string[],
    sessionVerificationColumn: '"mfaVerifiedAt"' | '"superAdminVerifiedAt"',
    eventType: "admin_email_otp_verified" | "super_admin_otp_verified",
    code: string,
  ): Promise<boolean> {
    const suppliedHash = codeHash(sessionId, purpose, code);
    const result = await inAuthTransaction(database, async (db) => {
      await db.query("SELECT pg_advisory_xact_lock($1)", [POLICY_LOCK]);
      return db.query<{
        code_valid: boolean;
        session_updated: boolean;
        audit_recorded: boolean;
      }>(
        `WITH candidate AS MATERIALIZED (
         SELECT challenge.id, challenge.user_id, challenge.session_id
         FROM auth_super_admin_challenges AS challenge
         JOIN portal_users AS profile
           ON profile.auth_user_id = challenge.user_id
          AND profile.role = ANY($5::text[])
          AND profile.status = 'active'
         JOIN auth_sessions AS active_session
           ON active_session.id = challenge.session_id
          AND active_session.user_id = challenge.user_id
          AND active_session.expires_at > NOW()
          AND (profile.sessions_valid_after IS NULL OR active_session.created_at>profile.sessions_valid_after)
         WHERE challenge.user_id = $1
           AND challenge.session_id = $2
           AND challenge.code_hash LIKE $4
           AND challenge.consumed_at IS NULL
           AND challenge.expires_at > NOW()
         ORDER BY challenge.created_at DESC
         LIMIT 1
         FOR UPDATE OF challenge, profile, active_session
       ), updated_challenge AS (
         UPDATE auth_super_admin_challenges AS challenge
         SET attempts = challenge.attempts + CASE WHEN challenge.code_hash = $3 THEN 0 ELSE 1 END,
             consumed_at = CASE WHEN challenge.code_hash = $3 THEN NOW() ELSE challenge.consumed_at END
         FROM candidate
         WHERE challenge.id = candidate.id
           AND challenge.attempts < 5
         RETURNING challenge.id, challenge.user_id, challenge.session_id,
                   (challenge.code_hash = $3) AS code_valid
       ), updated_session AS (
         UPDATE auth_sessions AS active_session
         SET ${sessionVerificationColumn} = NOW()
         FROM updated_challenge
         WHERE updated_challenge.code_valid
           AND active_session.id = updated_challenge.session_id
           AND active_session.user_id = updated_challenge.user_id
         RETURNING active_session.id
       ), inserted_audit AS (
         INSERT INTO auth_audit_logs (auth_user_id, event_type, outcome, metadata, created_at)
         SELECT updated_challenge.user_id, $6, 'success', '{}'::jsonb, NOW()
         FROM updated_challenge
         JOIN updated_session
           ON updated_session.id = updated_challenge.session_id
         WHERE updated_challenge.code_valid
         RETURNING auth_user_id
       )
       SELECT updated_challenge.code_valid,
              EXISTS (SELECT 1 FROM updated_session) AS session_updated,
              EXISTS (SELECT 1 FROM inserted_audit) AS audit_recorded
       FROM updated_challenge`,
        [userId, sessionId, suppliedHash, `${purpose}:%`, [...expectedRoles], eventType],
      );
    });
    const outcome = result.rows[0];
    if (outcome?.code_valid && outcome.session_updated && outcome.audit_recorded) return true;
    await auditAuthEvent(userId, eventType, "failure");
    return false;
  }

  async function rollbackPendingBuyerRegistration(phoneNumber: string): Promise<void> {
    const context = await auth.$context;
    const cleanupResults = await Promise.allSettled([
      context.internalAdapter.deleteVerificationByIdentifier(phoneNumber),
      context.internalAdapter.deleteVerificationByIdentifier(`phone-number-otp-${phoneNumber}`),
      context.internalAdapter.deleteVerificationByIdentifier(
        pendingBuyerRegistrationIdentifier(phoneNumber),
      ),
    ]);
    if (cleanupResults.some((result) => result.status === "rejected")) {
      throw new Error("REGISTRATION_ROLLBACK_FAILED");
    }
  }

  // Better Auth does not answer CORS preflights itself, so the Hono CORS
  // middleware serves OPTIONS and stamps headers on trusted-origin responses.
  app.use(
    "/api/auth/*",
    cors({
      origin: config.trustedOrigins,
      credentials: true,
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowHeaders: [
        "Content-Type",
        "Authorization",
        "Idempotency-Key",
        "X-Correlation-ID",
        "X-Request-ID",
        "X-Parent-Correlation-ID",
      ],
      exposeHeaders: ["Retry-After", "X-Request-ID", "X-Correlation-ID"],
      maxAge: 86400,
    }),
  );

  app.use("/api/auth/*", async (c, next) => {
    const isStateChangingRequest = new Set(["POST", "PUT", "PATCH", "DELETE"]).has(
      c.req.method.toUpperCase(),
    );
    if (!isStateChangingRequest) return next();

    const browserRequest = Boolean(
      c.req.header("origin") ||
      c.req.header("referer") ||
      c.req.header("sec-fetch-site") ||
      c.req.header("cookie"),
    );
    if (!browserRequest) return next();

    const origin = requestOrigin(c);
    if (!origin || !trustedOrigins.has(origin)) {
      const requestId = resolveRequestContext(c).requestId;
      return c.json(
        {
          detail: "AUTH_ORIGIN_REJECTED",
          message: "The request origin is not permitted.",
          request_id: requestId,
        },
        403,
      );
    }
    return next();
  });

  app.use("/api/auth/*", async (c, next) => {
    const bearer = c.req.header("authorization");
    if (bearer && c.req.path !== "/api/auth/support/end" && c.req.path !== "/api/auth/mcp") {
      const verified = await auth.api
        .verifyJWT({
          body: { token: bearer.replace(/^Bearer /i, "") },
        })
        .catch(() => null);
      if (!verified?.payload || verified.payload.support_session_id)
        return c.json({ error: "SUPPORT_AUTH_ACTION_UNAVAILABLE" }, 403);
    }
    return next();
  });
  // Native session lists expose bearer-capable cookie tokens in Better Auth
  // 1.7.2, and native revocations lack our atomic audit/snapshot contract.
  const idSessionRoutes = new Set([
    "/api/auth/list-sessions",
    "/api/auth/revoke-session",
    "/api/auth/revoke-sessions",
    "/api/auth/revoke-other-sessions",
  ]);
  const publicAuthPaths = new Set([
    "/api/auth/sign-out",
    "/api/auth/sign-in/email",
    "/api/auth/sign-in/phone-number",
    "/api/auth/sign-up/email",
    "/api/auth/buyer/register",
    "/api/auth/phone-number/send-otp",
    "/api/auth/phone-number/verify",
    "/api/auth/request-password-reset",
    "/api/auth/reset-password",
    "/api/auth/phone-number/request-password-reset",
    "/api/auth/phone-number/reset-password",
    "/api/auth/verify-email",
    "/api/auth/send-verification-email",
    "/api/auth/jwks",
    "/api/auth/ok",
    "/api/auth/error",
    "/api/auth/two-factor/verify-totp",
    "/api/auth/two-factor/verify-backup-code",
  ]);
  const identityOnlyPaths = new Set(["/api/auth/get-session", "/api/auth/token"]);
  const setupPaths = new Set([
    "/api/auth/admin/request-otp",
    "/api/auth/admin/verify-otp",
    "/api/auth/catalog-staff/complete-password",
  ]);
  app.use("/api/auth/*", async (c, next) => {
    if (c.req.method === "OPTIONS" || c.req.path === "/api/auth/support/end") return next();
    if (
      c.req.path.startsWith("/api/auth/two-factor/") &&
      !["/api/auth/two-factor/verify-totp", "/api/auth/two-factor/verify-backup-code"].includes(
        c.req.path,
      )
    )
      return c.json({ error: "Not found" }, 404);
    if (idSessionRoutes.has(c.req.path))
      return c.json({ error: "ID_BASED_SESSION_API_REQUIRED" }, 404);
    const phoneUpdate =
      c.req.path === "/api/auth/phone-number/verify" &&
      asRecord(
        await c.req.raw
          .clone()
          .json()
          .catch(() => null),
      )?.updatePhoneNumber === true;
    if (publicAuthPaths.has(c.req.path) && !phoneUpdate) return next();
    try {
      const current = await auth.api.getSession({ headers: c.req.raw.headers });
      if (!isSessionSnapshot(current)) return next();
      const state = await normalSessionState(database, current.user.id, current.session.id);
      if (identityOnlyPaths.has(c.req.path)) return next();
      if (state.role === "catalog_staff" && state.status === "active" && setupPaths.has(c.req.path))
        return next();
      // Valid profile-less identities retain the existing onboarding operations.
      if (
        !state.role &&
        ["/api/auth/buyer/add-email", "/api/auth/buyer/request-email-verification"].includes(
          c.req.path,
        )
      )
        return next();
      if (!portalAccessValid(state))
        return c.json(
          {
            error: state.password_change_required
              ? "STAFF_PASSWORD_CHANGE_REQUIRED"
              : "PORTAL_ACCESS_RESTRICTED",
          },
          403,
        );
      if (
        ["admin", "catalog_staff"].includes(state.role ?? "") &&
        !setupPaths.has(c.req.path) &&
        (!state.mfaVerifiedAt || new Date(state.mfaVerifiedAt).getTime() > Date.now())
      )
        return c.json({ error: "ADMIN_MFA_REQUIRED" }, 403);
      if (
        state.role === "super_admin" &&
        !["/api/auth/super-admin/request-otp", "/api/auth/super-admin/verify-otp"].includes(
          c.req.path,
        )
      ) {
        const elevatedAt = state.superAdminVerifiedAt
          ? new Date(state.superAdminVerifiedAt).getTime()
          : 0;
        if (
          !elevatedAt ||
          elevatedAt > Date.now() ||
          elevatedAt < Date.now() - SUPER_ADMIN_ELEVATION_TTL_SECONDS * 1000
        )
          return c.json({ error: "SUPER_ADMIN_ELEVATION_REQUIRED" }, 403);
      }
      return next();
    } catch (error) {
      if ((error as { status?: string }).status === "UNAUTHORIZED")
        return c.json({ error: "SESSION_REVOKED" }, 401);
      return c.json({ error: "AUTH_SESSION_UNAVAILABLE" }, 503);
    }
  });
  app.route("/api/auth/support", createSupportSessionRoutes({ auth, database, ...config }));
  app.route(
    "/api/auth/mcp-access",
    createMcpAccessRoutes({
      auth,
      database,
      superAdminBaseUrl: config.superAdminBaseUrl,
      mcpEndpointUrl: new URL("/api/auth/mcp", config.baseUrl).toString(),
    }),
  );
  app.all(
    "/api/auth/mcp",
    createMcpRoute({
      auth,
      database,
      baseUrl: config.baseUrl,
      trustedOrigins: config.trustedOrigins,
      backendBaseUrl: process.env.MCP_BACKEND_URL?.trim() || config.baseUrl,
    }),
  );

  app.post("/api/auth/buyer/register", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      name?: unknown;
      phoneNumber?: unknown;
      password?: unknown;
      email?: unknown;
    } | null;
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    const phone =
      typeof body?.phoneNumber === "string" ? normalizeSriLankanMobile(body.phoneNumber) : null;
    const suppliedEmail = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const emailIsValid = !suppliedEmail || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(suppliedEmail);
    if (
      !name ||
      name.length > 120 ||
      !phone ||
      !emailIsValid ||
      password.length < PASSWORD_MIN_LENGTH ||
      password.length > PASSWORD_MAX_LENGTH
    ) {
      return c.json({ error: "INVALID_REGISTRATION" }, 422);
    }
    if (!suppliedEmail && !smsGateway.available) {
      return c.json({ error: "OTP_DELIVERY_UNAVAILABLE" }, 503);
    }
    const existing = await database.query(
      "SELECT 1 FROM auth_users WHERE phone_number=$1 OR lower(email)=lower($2) LIMIT 1",
      [phone, suppliedEmail || syntheticEmailForPhone(phone, config.secret)],
    );
    if (existing.rowCount) return c.json({ error: "ACCOUNT_ALREADY_EXISTS" }, 409);

    const email = suppliedEmail || syntheticEmailForPhone(phone, config.secret);
    const registrationIdentifier = pendingBuyerRegistrationIdentifier(phone);
    try {
      const context = await auth.$context;
      const passwordHash = await hashPassword(password);
      await context.internalAdapter.deleteVerificationByIdentifier(phone);
      await context.internalAdapter.deleteVerificationByIdentifier(`phone-number-otp-${phone}`);
      await context.internalAdapter.deleteVerificationByIdentifier(registrationIdentifier);
      await context.internalAdapter.createVerificationValue({
        identifier: registrationIdentifier,
        value: sealPendingBuyerRegistration({ name, email, passwordHash }, config.secret),
        expiresAt: new Date(Date.now() + 10 * 60 * 1000),
      });
      const otpRequestHeaders = new Headers(c.req.raw.headers);
      otpRequestHeaders.delete(BUYER_REGISTRATION_OTP_PROOF_HEADER);
      otpRequestHeaders.set(
        BUYER_REGISTRATION_OTP_PROOF_HEADER,
        createBuyerRegistrationOtpProof(phone, config.secret),
      );
      await auth.api.sendPhoneNumberOTP({
        body: { phoneNumber: phone },
        headers: otpRequestHeaders,
      });
    } catch (error) {
      try {
        await rollbackPendingBuyerRegistration(phone);
        await auditAuthEvent(null, "buyer_phone_registration_rolled_back", "failure", {
          phone: maskPhoneNumber(phone),
          reason:
            error instanceof OtpDeliveryUnavailableError
              ? "delivery_unavailable"
              : "otp_send_failed",
        });
      } catch (rollbackError) {
        safeLog(
          "error",
          c,
          resolveRequestContext(c),
          config.environment,
          "failure",
          "auth.buyer.register",
          500,
          "Buyer registration rollback failed",
          {
            reason: "rollback_failed",
            phone: maskPhoneNumber(phone),
            error_type: rollbackError instanceof Error ? rollbackError.name : "UnknownError",
          },
          configuredSecrets,
        );
        await auditAuthEvent(null, "buyer_phone_registration_rollback_failed", "failure", {
          phone: maskPhoneNumber(phone),
        });
      }
      return c.json({ error: "OTP_DELIVERY_UNAVAILABLE" }, 503);
    }
    await auditAuthEvent(null, "buyer_phone_registration_started", "success", {
      phone: maskPhoneNumber(phone),
    });
    return c.json(
      { otpRequired: true, maskedPhoneNumber: maskPhoneNumber(phone), expiresIn: 300 },
      201,
    );
  });

  app.post("/api/auth/request-password-reset", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      email?: unknown;
      redirectTo?: unknown;
    } | null;
    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    const redirectTo = typeof body?.redirectTo === "string" ? body.redirectTo : undefined;
    const genericResponse = {
      status: true,
      message: "If this email exists in our system, check your email for the reset link",
    };
    if (!email || isSyntheticPhoneEmail(email)) return c.json(genericResponse);
    const user = await database.query<{ email_verified: boolean }>(
      "SELECT email_verified FROM auth_users WHERE lower(email)=lower($1) LIMIT 1",
      [email],
    );
    if (user.rows[0]?.email_verified !== true) return c.json(genericResponse);
    const result = await auth.api.requestPasswordReset({
      body: { email, redirectTo },
      headers: c.req.raw.headers,
    });
    return c.json(result);
  });

  app.post("/api/auth/buyer/add-email", async (c) => {
    const sessionResult = await currentSession(c, database);
    if (!sessionResult) return c.json({ error: "Unauthorized" }, 401);
    const { user } = sessionResult;
    const profile = await database.query<{ role: string; status: string }>(
      "SELECT role, status FROM portal_users WHERE auth_user_id=$1",
      [user.id],
    );
    if (
      profile.rows[0]?.role !== "buyer" ||
      profile.rows[0]?.status !== "active" ||
      user.phoneNumberVerified !== true ||
      !isSyntheticPhoneEmail(user.email)
    ) {
      return c.json({ error: "PHONE_VERIFIED_BUYER_SESSION_REQUIRED" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      email?: unknown;
      callbackURL?: unknown;
    };
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!emailLooksValid(email) || isSyntheticPhoneEmail(email))
      return c.json({ error: "INVALID_EMAIL" }, 422);
    const taken = await database.query(
      `SELECT 1 FROM auth_users WHERE lower(email)=lower($1)
     UNION ALL SELECT 1 FROM portal_users WHERE lower(email)=lower($1) LIMIT 1`,
      [email],
    );
    if (taken.rows.length) return c.json({ error: "EMAIL_ALREADY_IN_USE" }, 409);

    const token = randomBytes(32).toString("base64url");
    const identifier = `buyer-email:${user.id}:${email}`;
    await database.query("DELETE FROM auth_verifications WHERE identifier LIKE $1", [
      `buyer-email:${user.id}:%`,
    ]);
    await database.query(
      "INSERT INTO auth_verifications (id, identifier, value, expires_at, created_at, updated_at) VALUES ($1,$2,$3,NOW() + INTERVAL '24 hours',NOW(),NOW())",
      [randomUUID(), identifier, emailTokenHash(token)],
    );
    const callbackURL = trustedBuyerCallback(body.callbackURL);
    const verificationURL = `${config.buyerBaseUrl}/api/auth/verify-email?token=${encodeURIComponent(token)}&callbackURL=${encodeURIComponent(callbackURL)}`;
    try {
      await sendTemplateMail("verify-email", email, { name: user.name, url: verificationURL });
    } catch {
      await database.query("DELETE FROM auth_verifications WHERE identifier=$1", [identifier]);
      return c.json({ error: "EMAIL_DELIVERY_UNAVAILABLE" }, 503);
    }
    await auditAuthEvent(user.id, "buyer_email_verification_requested", "success");
    return c.json({ ok: true, email, expiresIn: 86400 });
  });

  app.post("/api/auth/admin/request-otp", async (c) => {
    const sessionResult = await currentSession(c, database);
    if (!sessionResult) return c.json({ error: "Unauthorized" }, 401);
    const { session, user } = sessionResult;
    const profile = await database.query<{
      role: string;
      status: string;
      contact_name: string | null;
    }>("SELECT role, status, contact_name FROM portal_users WHERE auth_user_id = $1", [user.id]);
    if (
      !["admin", "catalog_staff"].includes(profile.rows[0]?.role ?? "") ||
      profile.rows[0]?.status !== "active"
    ) {
      await auditAuthEvent(user.id, "admin_email_otp_requested", "failure");
      return c.json({ error: "Administrator verification is unavailable" }, 403);
    }
    const previous = await database.query<{ last_sent_at: Date }>(
      "SELECT last_sent_at FROM auth_super_admin_challenges WHERE session_id = $1 AND code_hash LIKE $2 AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1",
      [session.id, "admin-email-verification:%"],
    );
    if (
      previous.rows[0] &&
      Date.now() - new Date(previous.rows[0].last_sent_at).getTime() < 60_000
    ) {
      const retryAfter = Math.max(
        1,
        Math.ceil(
          (60_000 - (Date.now() - new Date(previous.rows[0].last_sent_at).getTime())) / 1000,
        ),
      );
      c.header("Retry-After", String(retryAfter));
      return c.json({ error: "Please wait before requesting another code" }, 429);
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    traceTestOtp(
      { environment: config.environment, enabled: config.otpTraceEnabled },
      { purpose: "admin-email-verification", recipient: user.email, code },
    );
    const challengeId = crypto.randomUUID();
    await database.query(
      "INSERT INTO auth_super_admin_challenges (id,user_id,session_id,code_hash,expires_at,last_sent_at) VALUES ($1,$2,$3,$4,NOW() + INTERVAL '5 minutes',NOW())",
      [challengeId, user.id, session.id, codeHash(session.id, "admin-email-verification", code)],
    );
    try {
      await sendTemplateMail("admin-otp", user.email, {
        name: profile.rows[0]?.contact_name ?? user.name,
        code,
      });
    } catch {
      await database.query("DELETE FROM auth_super_admin_challenges WHERE id=$1", [challengeId]);
      await auditAuthEvent(user.id, "admin_email_otp_requested", "failure", {
        reason: "delivery_unavailable",
      });
      return c.json({ error: "OTP_DELIVERY_UNAVAILABLE" }, 503);
    }
    await auditAuthEvent(user.id, "admin_email_otp_requested", "success");
    return c.json({ ok: true, expiresIn: 300, resendAfterSeconds: 60 });
  });

  app.post("/api/auth/admin/verify-otp", async (c) => {
    const sessionResult = await currentSession(c, database);
    if (!sessionResult) return c.json({ error: "Unauthorized" }, 401);
    const code = String(((await c.req.json().catch(() => ({}))) as { code?: unknown }).code ?? "");
    if (!/^\d{6}$/.test(code)) return c.json({ error: "Invalid verification code" }, 422);
    const { session, user } = sessionResult;
    const valid = await verifyEmailOtp(
      user.id,
      session.id,
      "admin-email-verification",
      ["admin", "catalog_staff"],
      '"mfaVerifiedAt"',
      "admin_email_otp_verified",
      code,
    );
    if (!valid) {
      return c.json({ error: "Invalid verification code" }, 403);
    }
    return c.json({ ok: true });
  });

  app.post("/api/auth/super-admin/request-otp", async (c) => {
    const sessionResult = await currentSession(c, database);
    if (!sessionResult) return c.json({ error: "Unauthorized" }, 401);
    const { session, user } = sessionResult;
    const profile = await database.query<{
      role: string;
      status: string;
      contact_name: string | null;
    }>("SELECT role, status, contact_name FROM portal_users WHERE auth_user_id = $1", [user.id]);
    if (profile.rows[0]?.role !== "super_admin" || profile.rows[0]?.status !== "active") {
      await auditAuthEvent(user.id, "super_admin_otp_requested", "failure");
      return c.json({ error: "Super Admin verification is unavailable" }, 403);
    }
    const previous = await database.query<{ last_sent_at: Date }>(
      "SELECT last_sent_at FROM auth_super_admin_challenges WHERE session_id = $1 AND code_hash LIKE $2 AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1",
      [session.id, "super-admin-email-verification:%"],
    );
    if (
      previous.rows[0] &&
      Date.now() - new Date(previous.rows[0].last_sent_at).getTime() < 60_000
    ) {
      const retryAfter = Math.max(
        1,
        Math.ceil(
          (60_000 - (Date.now() - new Date(previous.rows[0].last_sent_at).getTime())) / 1000,
        ),
      );
      c.header("Retry-After", String(retryAfter));
      return c.json({ error: "Please wait before requesting another code" }, 429);
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    traceTestOtp(
      { environment: config.environment, enabled: config.otpTraceEnabled },
      { purpose: "super-admin-email-verification", recipient: config.superAdminOtpEmail, code },
    );
    const id = crypto.randomUUID();
    await database.query(
      "INSERT INTO auth_super_admin_challenges (id,user_id,session_id,code_hash,expires_at,last_sent_at) VALUES ($1,$2,$3,$4,NOW() + INTERVAL '5 minutes',NOW())",
      [id, user.id, session.id, codeHash(session.id, "super-admin-email-verification", code)],
    );
    try {
      await sendTemplateMail("super-admin-otp", config.superAdminOtpEmail, {
        name: profile.rows[0]?.contact_name ?? user.name,
        code,
      });
    } catch {
      await database.query("DELETE FROM auth_super_admin_challenges WHERE id=$1", [id]);
      await auditAuthEvent(user.id, "super_admin_otp_requested", "failure", {
        reason: "delivery_unavailable",
      });
      return c.json({ error: "OTP_DELIVERY_UNAVAILABLE" }, 503);
    }
    await auditAuthEvent(user.id, "super_admin_otp_requested", "success");
    return c.json({ ok: true, expiresIn: 300, resendAfterSeconds: 60 });
  });

  app.post("/api/auth/super-admin/verify-otp", async (c) => {
    const sessionResult = await currentSession(c, database);
    if (!sessionResult) return c.json({ error: "Unauthorized" }, 401);
    const code = String(((await c.req.json().catch(() => ({}))) as { code?: unknown }).code ?? "");
    if (!/^\d{6}$/.test(code)) return c.json({ error: "Invalid verification code" }, 422);
    const { session, user } = sessionResult;
    const valid = await verifyEmailOtp(
      user.id,
      session.id,
      "super-admin-email-verification",
      ["super_admin"],
      '"superAdminVerifiedAt"',
      "super_admin_otp_verified",
      code,
    );
    if (!valid) {
      return c.json({ error: "Invalid verification code" }, 403);
    }
    return c.json({
      ok: true,
      elevatedUntil: Math.floor(Date.now() / 1000) + SUPER_ADMIN_ELEVATION_TTL_SECONDS,
    });
  });

  async function sendStaffInvitation(
    userId: string,
    name: string,
    email: string,
    temporaryPassword: string,
  ): Promise<boolean> {
    try {
      await sendTemplateMail("catalog-staff-welcome", email, {
        name,
        email,
        temporaryPassword,
        url: config.adminBaseUrl,
      });
      await auditAuthEvent(userId, "catalog_staff_invitation", "success");
      return true;
    } catch {
      await auditAuthEvent(userId, "catalog_staff_invitation", "failure", {
        reason: "delivery_unavailable",
      });
      return false;
    }
  }

  app.post("/api/auth/catalog-staff/complete-password", async (c) => {
    const current = await currentSession(c, database);
    if (!current) return c.json({ error: "UNAUTHORIZED" }, 401);
    const body = await c.req
      .json<{ currentPassword: string; newPassword: string }>()
      .catch(() => null);
    if (
      !body ||
      typeof body.currentPassword !== "string" ||
      body.currentPassword.length < PASSWORD_MIN_LENGTH ||
      body.currentPassword.length > PASSWORD_MAX_LENGTH ||
      typeof body.newPassword !== "string" ||
      body.newPassword.length < PASSWORD_MIN_LENGTH ||
      body.newPassword.length > PASSWORD_MAX_LENGTH ||
      body.newPassword === body.currentPassword
    )
      return c.json({ error: "INVALID_PASSWORD" }, 422);
    const record = await database.query<{ password: string }>(
      `
      SELECT a.password FROM auth_accounts a JOIN portal_users p ON p.auth_user_id=a.user_id
      JOIN auth_sessions s ON s.user_id=a.user_id
      WHERE a.user_id=$1 AND a.provider_id='credential' AND a.issuer='local:credential'
        AND p.role='catalog_staff' AND p.status='active' AND p.password_change_required=true
        AND s.id=$2 AND s."mfaVerifiedAt" BETWEEN 'epoch'::timestamptz AND NOW() AND s.expires_at>NOW() AND (p.sessions_valid_after IS NULL OR s.created_at>p.sessions_valid_after)`,
      [current.user.id, current.session.id],
    );
    const credential = record.rows[0];
    if (!credential) return c.json({ error: "STAFF_PASSWORD_SETUP_UNAVAILABLE" }, 403);
    if (!(await verifyPassword({ hash: credential.password, password: body.currentPassword })))
      return c.json({ error: "INVALID_CURRENT_PASSWORD" }, 422);
    const password = await hashPassword(body.newPassword);
    const changed = await inAuthTransaction(database, async (db) => {
      await db.query("SELECT pg_advisory_xact_lock($1)", [POLICY_LOCK]);
      const cutoff = (
        await db.query<{ cutoff: string }>(
          `SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cutoff`,
        )
      ).rows[0].cutoff;
      return db.query<{ id: number }>(
        `
      WITH profile AS (
        SELECT id FROM portal_users WHERE auth_user_id=$1 AND role='catalog_staff' AND status='active' AND password_change_required=true AND EXISTS(SELECT 1 FROM auth_sessions WHERE user_id=$1 AND id=$2 AND "mfaVerifiedAt" BETWEEN 'epoch'::timestamptz AND NOW() AND expires_at>NOW() AND (portal_users.sessions_valid_after IS NULL OR created_at>portal_users.sessions_valid_after)) FOR UPDATE
      ), changed AS (
        UPDATE auth_accounts SET password=$3,updated_at=NOW() WHERE user_id=$1 AND provider_id='credential' AND issuer='local:credential' AND password=$4 AND EXISTS(SELECT 1 FROM profile) RETURNING user_id
      ), completed AS (
        UPDATE portal_users SET password_change_required=false,access_version=access_version+1 WHERE id IN (SELECT id FROM profile) AND EXISTS(SELECT 1 FROM changed) RETURNING id
      ), revoked AS (
        DELETE FROM auth_sessions WHERE user_id IN (SELECT user_id FROM changed) AND id<>$2 AND created_at<=$5::timestamptz
      ), audit AS (
        INSERT INTO auth_audit_logs(auth_user_id,portal_user_id,actor_user_id,event_type,outcome,metadata)
        SELECT $1,id,id,'catalog_staff_password_completed','success',json_build_object('cutoff',$5::text) FROM completed
      ) SELECT id FROM completed`,
        [current.user.id, current.session.id, password, credential.password, cutoff],
      );
    });
    if (!changed.rows[0]) return c.json({ error: "STAFF_PASSWORD_SETUP_UNAVAILABLE" }, 409);
    return c.json({ ok: true });
  });

  app.route(
    "/internal/auth",
    createSessionManagementRoutes(database, internalAuthorized, (value) =>
      redactString(value, configuredSecrets),
    ),
  );
  app.route(
    "/internal/auth",
    createStaffManagementRoutes(database, internalAuthorized, sendStaffInvitation),
  );

  app.post("/internal/auth/users/:authUserId/revoke-sessions", async (c) => {
    if (!internalAuthorized(c.req.header("x-internal-auth-admin-token")))
      return c.json({ error: "Unauthorized" }, 401);
    const authUserId = c.req.param("authUserId");
    try {
      const body = asRecord(await c.req.json().catch(() => null));
      if (!body || Object.keys(body).some((key) => key !== "cutoff"))
        return c.json({ error: "INVALID_SESSION_CUTOFF" }, 422);
      const cutoff = parseCutoff(body.cutoff);
      const revoked = await inAuthTransaction(database, (db) =>
        cleanupSessionSnapshot(db, [authUserId], cutoff),
      );
      return c.json({ ok: true, revoked, cutoff });
    } catch (error) {
      if (error instanceof SessionPolicyError) return c.json({ error: error.code }, error.status);
      return c.json({ error: "AUTH_SESSION_OUTCOME_UNCONFIRMED" }, 503);
    }
  });

  app.post("/internal/auth/users/:authUserId/verify-email", async (c) => {
    if (!internalAuthorized(c.req.header("x-internal-auth-admin-token")))
      return c.json({ error: "Unauthorized" }, 401);
    const authUserId = c.req.param("authUserId");
    const identity = await database.query<{ email: string }>(
      "SELECT email FROM auth_users WHERE id=$1",
      [authUserId],
    );
    if (!identity.rows[0]) return c.json({ error: "Not found" }, 404);
    await database.query(
      "UPDATE auth_users SET email_verified=true, updated_at=NOW() WHERE id=$1",
      [authUserId],
    );
    await syncPortalIdentity(database, { id: authUserId, email: identity.rows[0].email });
    await database.query("DELETE FROM auth_verifications WHERE identifier=$1", [
      identity.rows[0].email,
    ]);
    await auditAuthEvent(authUserId, "email_verified_by_admin", "success", {
      source: "buyer_approval",
    });
    return c.json({ ok: true });
  });

  app.post("/internal/auth/users/revoke-sessions", async (c) => {
    if (!internalAuthorized(c.req.header("x-internal-auth-admin-token")))
      return c.json({ error: "Unauthorized" }, 401);
    try {
      const body = asRecord(await c.req.json().catch(() => null));
      if (
        !body ||
        Object.keys(body).some((key) => !["authUserIds", "cutoffs"].includes(key)) ||
        !Array.isArray(body.authUserIds) ||
        !body.authUserIds.length ||
        body.authUserIds.length > 100 ||
        body.authUserIds.some(
          (id) => typeof id !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(id),
        )
      )
        return c.json({ error: "INVALID_SESSION_COMMAND" }, 422);
      const ids = [...new Set(body.authUserIds as string[])];
      const supplied = asRecord(body.cutoffs);
      if (
        !supplied ||
        Array.isArray(body.cutoffs) ||
        Object.keys(supplied).length !== ids.length ||
        ids.some((id) => !(id in supplied))
      )
        return c.json({ error: "INVALID_SESSION_CUTOFF" }, 422);
      const cutoffs = Object.fromEntries(ids.map((id) => [id, parseCutoff(supplied[id])]));
      await inAuthTransaction(database, (db) => cleanupSessionSnapshot(db, ids, cutoffs));
      return c.json({ ok: true, revoked: ids.length });
    } catch (error) {
      if (error instanceof SessionPolicyError) return c.json({ error: error.code }, error.status);
      return c.json({ error: "AUTH_SESSION_OUTCOME_UNCONFIRMED" }, 503);
    }
  });

  async function credentialSecurityCommand(c: Context<AuthEnvironment>, resetMfa: boolean) {
    const body = asRecord(await c.req.json().catch(() => null));
    const required = ["actorId", "actorSessionId", "scope", "reason"];
    if (!body || required.some((key) => !(key in body)))
      throw new SessionPolicyError("SECURITY_PRECONDITION_REQUIRED", 428);
    if (
      Array.isArray(body) ||
      Object.keys(body).some((key) => !required.includes(key)) ||
      !Number.isSafeInteger(body.actorId) ||
      Number(body.actorId) <= 0 ||
      typeof body.actorSessionId !== "string" ||
      !/^[A-Za-z0-9._:-]{1,128}$/.test(body.actorSessionId) ||
      !["staff", "super_admin"].includes(String(body.scope))
    )
      throw new SessionPolicyError("INVALID_SECURITY_COMMAND", 422);
    if (resetMfa && body.scope !== "super_admin")
      throw new SessionPolicyError("INSUFFICIENT_PERMISSION", 403);
    const ctx: SponsorContext = {
      actorId: body.actorId as number,
      actorSessionId: body.actorSessionId,
      scope: body.scope as SponsorContext["scope"],
    };
    const reason = redactString(safeReason(body.reason, false), configuredSecrets),
      authUserId = c.req.param("authUserId") ?? "";
    if (!/^[A-Za-z0-9._:-]{1,128}$/.test(authUserId))
      throw new SessionPolicyError("INVALID_SECURITY_COMMAND", 422);
    return inAuthTransaction(database, async (db) => {
      const proof =
        ctx.scope === "staff"
          ? await authorizeStaffSponsor(db, ctx, authUserId)
          : await authorizeSessionSponsor(db, authUserId, ctx, true);
      // Staff scope limits the target class. The shared sponsor check also
      // permits a recent elevated Super Admin on canonical Admin staff routes.
      if (resetMfa && Number(proof.actor!.id) === Number(proof.target!.id))
        throw new SessionPolicyError("SUPER_ADMIN_SELF_ACTION_FORBIDDEN", 409);
      const identity = (
        await db.query<{ email: string; name: string; phone_number: string | null }>(
          "SELECT email,name,phone_number FROM auth_users WHERE id=$1 FOR UPDATE",
          [authUserId],
        )
      ).rows[0];
      if (!identity) throw new SessionPolicyError("AUTH_IDENTITY_REQUIRED", 404);
      // Validate that recovery is possible before making any security change.
      if (!resetMfa && isSyntheticPhoneEmail(identity.email) && !identity.phone_number)
        throw new SessionPolicyError("RECOVERY_UNAVAILABLE", 409);
      const changed = (
        await db.query<{ cutoff: string; access_version: number }>(
          `UPDATE portal_users SET sessions_valid_after=GREATEST(sessions_valid_after,clock_timestamp()),access_version=access_version+1 WHERE id=$1 RETURNING to_char(sessions_valid_after AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cutoff,access_version`,
          [proof.target!.id],
        )
      ).rows[0];
      if (resetMfa) {
        await db.query('DELETE FROM auth_two_factor WHERE "userId"=$1', [authUserId]);
        await db.query(
          'UPDATE auth_users SET "twoFactorEnabled"=false,updated_at=NOW() WHERE id=$1',
          [authUserId],
        );
      }
      const revoked = await db.query(
        "DELETE FROM auth_sessions WHERE user_id=$1 AND created_at<=$2 RETURNING id",
        [authUserId, changed.cutoff],
      );
      await db.query(
        "INSERT INTO auth_audit_logs(auth_user_id,portal_user_id,actor_user_id,event_type,outcome,metadata) VALUES($1,$2,$3,$4,'success',$5::json)",
        [
          authUserId,
          proof.target!.id,
          proof.actor!.id,
          resetMfa ? "mfa_reset" : "emergency_password_reset",
          JSON.stringify({
            reason,
            scope: ctx.scope,
            cutoff: changed.cutoff,
            revoked_count: revoked.rows.length,
            previous_access_version: changed.access_version - 1,
            access_version: changed.access_version,
            request_id: redactString(resolveRequestContext(c).requestId, configuredSecrets),
            source: "sponsored_security_command",
          }),
        ],
      );
      return {
        ...identity,
        role: proof.target!.role,
        cutoff: changed.cutoff,
        revoked_count: revoked.rows.length,
      };
    });
  }

  app.post("/internal/auth/users/:authUserId/reset-mfa", async (c) => {
    if (!internalAuthorized(c.req.header("x-internal-auth-admin-token")))
      return c.json({ error: "UNAUTHORIZED" }, 401);
    let committed: Awaited<ReturnType<typeof credentialSecurityCommand>>;
    try {
      committed = await credentialSecurityCommand(c, true);
    } catch (error) {
      if (error instanceof SessionPolicyError) return c.json({ error: error.code }, error.status);
      return c.json({ error: "AUTH_SECURITY_OUTCOME_UNCONFIRMED" }, 503);
    }
    const receipt = {
      securityCommitted: true,
      credentialsReset: true,
      cutoff: committed.cutoff,
      revoked_count: committed.revoked_count,
    };
    try {
      if (!isSyntheticPhoneEmail(committed.email))
        await sendTemplateMail("mfa-reset", committed.email, { name: committed.name });
      return c.json({
        ok: true,
        ...receipt,
        notificationSent: !isSyntheticPhoneEmail(committed.email),
      });
    } catch {
      await auditAuthEvent(c.req.param("authUserId"), "mfa_reset_notification", "failure", {
        reason: "delivery_unavailable",
        cutoff: committed.cutoff,
      });
      return c.json(
        {
          ok: false,
          ...receipt,
          notificationSent: false,
          error: "SECURITY_NOTIFICATION_UNAVAILABLE",
        },
        503,
      );
    }
  });

  async function verifyBuyerEmailToken(
    c: Context<AuthEnvironment>,
    token: string,
    callbackURL: unknown,
    redirect: boolean,
    fallbackToBetterAuth = false,
  ): Promise<Response> {
    if (!token || token.length > 256) {
      return fallbackToBetterAuth
        ? auth.handler(c.req.raw)
        : c.json({ error: "INVALID_VERIFICATION_TOKEN" }, 400);
    }
    const verification = await database.query<{ identifier: string }>(
      "SELECT identifier FROM auth_verifications WHERE value=$1 AND identifier LIKE 'buyer-email:%' AND expires_at > NOW() LIMIT 1",
      [emailTokenHash(token)],
    );
    const identifier = verification.rows[0]?.identifier;
    if (!identifier) {
      return fallbackToBetterAuth
        ? auth.handler(c.req.raw)
        : c.json({ error: "INVALID_OR_EXPIRED_VERIFICATION_TOKEN" }, 400);
    }
    const [, authUserId, email] = identifier.match(/^buyer-email:([^:]+):(.+)$/) ?? [];
    if (!authUserId || !email || !emailLooksValid(email))
      return c.json({ error: "INVALID_VERIFICATION_TOKEN" }, 400);
    const conflict = await database.query(
      "SELECT 1 FROM auth_users WHERE lower(email)=lower($1) AND id<>$2 LIMIT 1",
      [email, authUserId],
    );
    if (conflict.rows.length) return c.json({ error: "EMAIL_ALREADY_IN_USE" }, 409);
    try {
      await database.query(
        "UPDATE auth_users SET email=$1, email_verified=true, updated_at=NOW() WHERE id=$2 AND email_verified=false",
        [email, authUserId],
      );
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) return c.json({ error: "EMAIL_ALREADY_IN_USE" }, 409);
      throw error;
    }
    const updatedIdentity = await database.query<{
      id: string;
      email: string;
      phone_number: string | null;
    }>("SELECT id,email,phone_number FROM auth_users WHERE id=$1", [authUserId]);
    if (updatedIdentity.rows[0])
      await syncPortalIdentity(database, {
        id: updatedIdentity.rows[0].id,
        email: updatedIdentity.rows[0].email,
        phoneNumber: updatedIdentity.rows[0].phone_number,
      });
    await database.query("DELETE FROM auth_verifications WHERE identifier=$1", [identifier]);
    await auditAuthEvent(authUserId, "buyer_email_verified", "success");
    if (redirect) {
      const destination = new URL(trustedBuyerCallback(callbackURL));
      destination.searchParams.set("email_verified", "1");
      return c.redirect(destination.toString(), 302);
    }
    return c.json({ ok: true, email });
  }

  app.post("/api/auth/verify-email", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      token?: unknown;
      callbackURL?: unknown;
    };
    return verifyBuyerEmailToken(
      c,
      typeof body.token === "string" ? body.token : "",
      body.callbackURL,
      false,
    );
  });

  app.get("/api/auth/verify-email", async (c) => {
    const token = c.req.query("token");
    return verifyBuyerEmailToken(c, token ?? "", c.req.query("callbackURL"), true, true);
  });

  app.post("/internal/auth/users/:authUserId/password-reset", async (c) => {
    if (!internalAuthorized(c.req.header("x-internal-auth-admin-token")))
      return c.json({ error: "UNAUTHORIZED" }, 401);
    let committed: Awaited<ReturnType<typeof credentialSecurityCommand>>;
    try {
      committed = await credentialSecurityCommand(c, false);
    } catch (error) {
      if (error instanceof SessionPolicyError) return c.json({ error: error.code }, error.status);
      return c.json({ error: "AUTH_SECURITY_OUTCOME_UNCONFIRMED" }, 503);
    }
    const receipt = {
      securityCommitted: true,
      cutoff: committed.cutoff,
      revoked_count: committed.revoked_count,
    };
    const portalBaseUrl =
      committed.role === "super_admin"
        ? config.superAdminBaseUrl
        : ["admin", "catalog_staff"].includes(committed.role)
          ? config.adminBaseUrl
          : config.buyerBaseUrl;
    try {
      const outcome = await observeRecoveryDelivery(async () => {
        if (isSyntheticPhoneEmail(committed.email))
          return auth.api.requestPasswordResetPhoneNumber({
            body: { phoneNumber: committed.phone_number! },
          });
        return auth.api.requestPasswordReset({
          body: { email: committed.email, redirectTo: `${portalBaseUrl}/reset-password` },
        });
      });
      if (outcome !== "accepted") {
        await auditAuthEvent(
          c.req.param("authUserId"),
          "emergency_password_reset_notification",
          "failure",
          {
            reason: outcome === "failed" ? "delivery_unavailable" : "delivery_unconfirmed",
            cutoff: committed.cutoff,
          },
        );
        return c.json(
          {
            ok: false,
            ...receipt,
            recoveryRequested: outcome === "failed" ? false : null,
            notificationSent: outcome === "failed" ? false : null,
            error:
              outcome === "failed"
                ? "RECOVERY_DELIVERY_UNAVAILABLE"
                : "RECOVERY_DELIVERY_UNCONFIRMED",
          },
          503,
        );
      }
      return c.json({ ok: true, ...receipt, recoveryRequested: true, notificationSent: true });
    } catch {
      await auditAuthEvent(
        c.req.param("authUserId"),
        "emergency_password_reset_notification",
        "failure",
        { reason: "delivery_unavailable", cutoff: committed.cutoff },
      );
      return c.json(
        {
          ok: false,
          ...receipt,
          recoveryRequested: false,
          notificationSent: false,
          error: "RECOVERY_DELIVERY_UNAVAILABLE",
        },
        503,
      );
    }
  });

  // Authenticator TOTP is legacy: accounts already enrolled may still finish a
  // sign-in with it, but no one may enrol, disable, or mint backup codes. A
  // self-service enrolment would let a password holder stamp mfaVerifiedAt
  // below and skip the email OTP gate.
  const legacyTwoFactorSignInPaths = new Set([
    "/api/auth/two-factor/verify-totp",
    "/api/auth/two-factor/verify-backup-code",
  ]);
  app.use("/api/auth/two-factor/*", async (c, next) => {
    if (!legacyTwoFactorSignInPaths.has(c.req.path)) return c.json({ error: "Not found" }, 404);
    return next();
  });

  // OPTIONS included so non-preflight requests still reach Better Auth.
  app.on(["GET", "POST", "OPTIONS"], "/api/auth/*", async (c) => {
    const path = new URL(c.req.url).pathname;
    const verificationBody =
      path === "/api/auth/phone-number/verify" && c.req.method === "POST"
        ? asRecord(
            await c.req.raw
              .clone()
              .json()
              .catch(() => null),
          )
        : null;
    const verificationPhone =
      verificationBody?.updatePhoneNumber !== true &&
      typeof verificationBody?.phoneNumber === "string"
        ? normalizeSriLankanMobile(verificationBody.phoneNumber)
        : null;
    const pendingVerification = verificationPhone
      ? await (
          await auth.$context
        ).adapter.findOne<{
          value: string;
          expiresAt: Date | string | number;
        }>({
          model: "verification",
          where: [
            {
              field: "identifier",
              value: pendingBuyerRegistrationIdentifier(verificationPhone),
            },
          ],
        })
      : null;
    const pendingBuyerRegistration =
      pendingVerification && isPendingBuyerRegistrationActive(pendingVerification)
        ? pendingVerification
        : null;
    const isMfaVerification =
      path.endsWith("/two-factor/verify-totp") || path.endsWith("/two-factor/verify-backup-code");
    // Enrollment verification uses the already-authenticated request session,
    // while sign-in verification can create a new session in the response.
    const requestSession = isMfaVerification
      ? await currentSession(c, database).catch(() => null)
      : null;
    let authRequest = c.req.raw;
    if (path === "/api/auth/phone-number/send-otp" && c.req.method === "POST") {
      const requestHeaders = new Headers(c.req.raw.headers);
      requestHeaders.delete(BUYER_REGISTRATION_OTP_PROOF_HEADER);
      const body = asRecord(
        await c.req.raw
          .clone()
          .json()
          .catch(() => null),
      );
      const phoneNumber =
        typeof body?.phoneNumber === "string" ? normalizeSriLankanMobile(body.phoneNumber) : null;
      if (phoneNumber) {
        const session = await auth.api.getSession({ headers: requestHeaders });
        if (!session) {
          const context = await auth.$context;
          const pending = await context.adapter.findOne<{
            value: string;
            expiresAt: Date | string | number;
          }>({
            model: "verification",
            where: [
              { field: "identifier", value: pendingBuyerRegistrationIdentifier(phoneNumber) },
            ],
          });
          if (
            pending &&
            isPendingBuyerRegistrationActive(pending) &&
            openPendingBuyerRegistration(pending.value, config.secret)
          ) {
            requestHeaders.set(
              BUYER_REGISTRATION_OTP_PROOF_HEADER,
              createBuyerRegistrationOtpProof(phoneNumber, config.secret),
            );
          }
        }
      }
      authRequest = new Request(c.req.raw.clone(), { headers: requestHeaders });
    }
    const response = await auth.handler(authRequest);
    if (response.ok && verificationPhone && pendingBuyerRegistration) {
      const buyer = await (
        await auth.$context
      ).adapter.findOne<{ id: string; email: string }>({
        model: "user",
        where: [
          { field: "phoneNumber", value: verificationPhone },
          { field: "phoneNumberVerified", value: true },
        ],
      });
      if (buyer) {
        await auditAuthEvent(buyer.id, "buyer_phone_registration_verified", "success", {
          phone: maskPhoneNumber(verificationPhone),
        });
        if (!isSyntheticPhoneEmail(buyer.email)) {
          try {
            await auth.api.sendVerificationEmail({
              body: { email: buyer.email, callbackURL: config.buyerBaseUrl },
              headers: c.req.raw.headers,
            });
          } catch (error) {
            safeLog(
              "warn",
              c,
              resolveRequestContext(c),
              config.environment,
              "failure",
              "auth.buyer.register",
              200,
              "Buyer email verification link delivery failed",
              {
                reason: "email_delivery_failed",
                phone: maskPhoneNumber(verificationPhone),
                email: buyer.email,
                error_type: error instanceof Error ? error.name : "UnknownError",
              },
              configuredSecrets,
            );
          }
        }
      }
    }
    if (response.ok && isMfaVerification) {
      const body = asRecord(
        await response
          .clone()
          .json()
          .catch(() => null),
      );
      let sessionId: string | undefined =
        requestSession?.session.id ?? (asString(asRecord(body?.session)?.id) || undefined);
      const responseToken = asString(body?.token);
      if (!sessionId && responseToken) {
        sessionId = (
          await database.query<{ id: string }>("SELECT id FROM auth_sessions WHERE token=$1", [
            responseToken,
          ])
        ).rows[0]?.id;
      }
      if (sessionId)
        await database.query('UPDATE auth_sessions SET "mfaVerifiedAt"=NOW() WHERE id=$1', [
          sessionId,
        ]);
    }
    return response;
  });

  app.post("/internal/mail/send", async (c) => {
    if (!internalMailAuthorized(c.req.header("x-internal-mail-token"))) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    const body = (await c.req.json().catch(() => null)) as {
      template?: unknown;
      to?: unknown;
      data?: Record<string, string | number | undefined>;
      attachments?: unknown;
    } | null;
    if (
      !body ||
      !isMailTemplate(body.template) ||
      typeof body.to !== "string" ||
      !body.to.includes("@")
    ) {
      return c.json({ error: "Invalid mail request" }, 422);
    }
    const attachments: Array<{
      filename: string;
      contentType: "application/json";
      content: Buffer;
    }> = [];
    if (body.attachments !== undefined) {
      if (!Array.isArray(body.attachments) || body.attachments.length > 1) {
        return c.json({ error: "Invalid mail request" }, 422);
      }
      for (const attachment of body.attachments) {
        if (!attachment || typeof attachment !== "object")
          return c.json({ error: "Invalid mail request" }, 422);
        const candidate = attachment as Record<string, unknown>;
        if (
          typeof candidate.filename !== "string" ||
          !MAIL_ATTACHMENT_FILENAME_RE.test(candidate.filename) ||
          candidate.contentType !== "application/json" ||
          typeof candidate.contentBase64 !== "string"
        )
          return c.json({ error: "Invalid mail request" }, 422);
        const content = Buffer.from(candidate.contentBase64, "base64");
        if (
          content.length === 0 ||
          content.length > MAX_MAIL_ATTACHMENT_BYTES ||
          content.toString("base64") !== candidate.contentBase64
        )
          return c.json({ error: "Invalid mail request" }, 422);
        attachments.push({
          filename: candidate.filename,
          contentType: "application/json",
          content,
        });
      }
    }
    const context: DeliveryContext = {
      deliveryKey: sanitizeDeliveryKey(c.req.header("x-delivery-key")) ?? undefined,
      correlationId:
        sanitizeCorrelationId(c.req.header("x-correlation-id")) ??
        sanitizeCorrelationId(c.req.header("x-request-id")),
      source: "backend",
      ...(attachments.length ? { attachments } : {}),
    };
    if (
      context.deliveryKey &&
      (await communicationAlreadyAccepted(database, context.deliveryKey))
    ) {
      return c.json({ ok: true, replayed: true });
    }
    await sendTemplateMail(body.template, body.to, body.data ?? {}, context);
    return c.json({ ok: true });
  });

  app.post("/internal/sms/send", async (c) => {
    if (!internalMailAuthorized(c.req.header("x-internal-mail-token"))) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    const body = (await c.req.json().catch(() => null)) as {
      to?: unknown;
      message?: unknown;
      purpose?: unknown;
    } | null;
    if (
      !body ||
      typeof body.to !== "string" ||
      typeof body.message !== "string" ||
      !body.message.trim()
    ) {
      return c.json({ error: "Invalid sms request" }, 422);
    }
    const purpose = typeof body.purpose === "string" ? body.purpose : "order-notification";
    const context: DeliveryContext = {
      deliveryKey: sanitizeDeliveryKey(c.req.header("x-delivery-key")) ?? undefined,
      correlationId:
        sanitizeCorrelationId(c.req.header("x-correlation-id")) ??
        sanitizeCorrelationId(c.req.header("x-request-id")),
      source: "backend",
    };
    if (
      context.deliveryKey &&
      (await communicationAlreadyAccepted(database, context.deliveryKey))
    ) {
      return c.json({ ok: true, replayed: true });
    }
    if (
      "sendMessageWithContext" in smsGateway &&
      typeof smsGateway.sendMessageWithContext === "function"
    ) {
      await smsGateway.sendMessageWithContext(body.to, body.message.trim(), purpose, context);
    } else {
      await smsGateway.sendMessage(body.to, body.message.trim(), purpose);
    }
    return c.json({ ok: true });
  });

  return app;
}
