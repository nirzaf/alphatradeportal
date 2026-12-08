import { createHash } from "node:crypto";
import { buildJwtPayload, type AuthService } from "../auth-factory.js";
import { SUPER_ADMIN_ELEVATION_TTL_SECONDS } from "../auth-policy.js";
import { normalSessionState, portalAccessValid } from "../normal-session.js";

export const MCP_TOKEN_PREFIX = "at_mcp_";
export const MCP_TOKEN_RATE_LIMIT = 60;
const TOKEN_RE = /^at_mcp_[A-Za-z0-9_-]{43}$/;

export type McpDatabase = {
  query: <T = unknown>(sql: string, values?: readonly unknown[]) => Promise<{ rows: T[] }>;
  connect?: () => Promise<{
    query: <T = unknown>(sql: string, values?: readonly unknown[]) => Promise<{ rows: T[] }>;
    release: () => void;
  }>;
};

export type McpIdentity = {
  authUserId: string;
  sessionId: string;
  portalUserId: number;
  email: string;
  emailVerified: boolean;
  phoneNumber: string | null;
  phoneNumberVerified: boolean;
  sessionExpiresAt: Date;
  elevatedAt: Date;
};

type StoredToken = {
  id: string;
  identifier: string;
  value: string;
  expires_at: Date;
};

type TokenMetadata = {
  auth_user_id: string;
  session_id: string;
  portal_user_id: number;
  label: string;
  created_at: string;
  rate_window: number;
  rate_count: number;
};

export function hashMcpToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function parseMetadata(raw: string): TokenMetadata | null {
  try {
    const value = JSON.parse(raw) as Partial<TokenMetadata>;
    if (
      typeof value.auth_user_id !== "string" ||
      typeof value.session_id !== "string" ||
      !Number.isSafeInteger(value.portal_user_id) ||
      typeof value.label !== "string" ||
      typeof value.created_at !== "string"
    )
      return null;
    return {
      auth_user_id: value.auth_user_id,
      session_id: value.session_id,
      portal_user_id: Number(value.portal_user_id),
      label: value.label,
      created_at: value.created_at,
      rate_window: Number.isSafeInteger(value.rate_window) ? Number(value.rate_window) : 0,
      rate_count: Number.isSafeInteger(value.rate_count) ? Number(value.rate_count) : 0,
    };
  } catch {
    return null;
  }
}

async function loadActiveIdentity(
  database: McpDatabase,
  authUserId: string,
  sessionId: string,
): Promise<McpIdentity | null> {
  const row = (
    await database.query<{
      auth_user_id: string;
      session_id: string;
      portal_user_id: number;
      role: string;
      status: string;
      password_change_required: boolean;
      cutoff_valid: boolean;
      email: string;
      email_verified: boolean;
      phone_number: string | null;
      phone_number_verified: boolean;
      session_expires_at: Date;
      elevated_at: Date;
    }>(
      `SELECT s.user_id AS auth_user_id, s.id AS session_id, p.id AS portal_user_id,
        p.role, p.status, p.password_change_required,
        (p.sessions_valid_after IS NULL OR s.created_at > p.sessions_valid_after) AS cutoff_valid,
        u.email, u.email_verified, u.phone_number, u.phone_number_verified,
        s.expires_at AS session_expires_at, s."superAdminVerifiedAt" AS elevated_at
       FROM auth_sessions s
       JOIN portal_users p ON p.auth_user_id=s.user_id
       JOIN auth_users u ON u.id=s.user_id
       WHERE s.id=$1 AND s.user_id=$2 AND s.expires_at>NOW()
         AND p.role='super_admin' AND p.status='active'
         AND p.password_change_required=false
         AND (p.sessions_valid_after IS NULL OR s.created_at > p.sessions_valid_after)
         AND s."superAdminVerifiedAt" IS NOT NULL
         AND s."superAdminVerifiedAt" <= NOW()
         AND s."superAdminVerifiedAt" > NOW() - ($3::integer * INTERVAL '1 second')`,
      [sessionId, authUserId, SUPER_ADMIN_ELEVATION_TTL_SECONDS],
    )
  ).rows[0];
  if (
    !row ||
    row.role !== "super_admin" ||
    row.status !== "active" ||
    row.password_change_required ||
    !row.cutoff_valid ||
    !row.elevated_at
  )
    return null;
  const portalUserId = Number(row.portal_user_id);
  if (!Number.isSafeInteger(portalUserId) || portalUserId <= 0) return null;
  const sessionExpiresAt = new Date(row.session_expires_at);
  const elevatedAt = new Date(row.elevated_at);
  const now = Date.now();
  if (
    !Number.isFinite(sessionExpiresAt.getTime()) ||
    sessionExpiresAt.getTime() <= now ||
    !Number.isFinite(elevatedAt.getTime()) ||
    elevatedAt.getTime() > now ||
    elevatedAt.getTime() <= now - SUPER_ADMIN_ELEVATION_TTL_SECONDS * 1000
  )
    return null;
  return {
    authUserId: row.auth_user_id,
    sessionId: row.session_id,
    portalUserId,
    email: row.email,
    emailVerified: row.email_verified === true,
    phoneNumber: row.phone_number,
    phoneNumberVerified: row.phone_number_verified === true,
    sessionExpiresAt,
    elevatedAt,
  };
}

export async function verifyMcpCredential(
  database: McpDatabase,
  token: string,
  options: { consumeRateLimit?: boolean } = {},
): Promise<{ identity: McpIdentity; expiresAt: Date } | null> {
  if (!TOKEN_RE.test(token)) return null;
  const identifier = `mcp-token:${hashMcpToken(token)}`;
  const stored = (
    await database.query<StoredToken>(
      `SELECT id,identifier,value,expires_at
       FROM auth_verifications
       WHERE identifier=$1 AND expires_at>NOW()`,
      [identifier],
    )
  ).rows[0];
  if (!stored) return null;
  const metadata = parseMetadata(stored.value);
  if (!metadata) return null;
  const identity = await loadActiveIdentity(database, metadata.auth_user_id, metadata.session_id);
  if (!identity || identity.portalUserId !== metadata.portal_user_id) return null;
  const expirySeconds = Math.min(
    Math.floor(new Date(stored.expires_at).getTime() / 1000),
    Math.floor(identity.sessionExpiresAt.getTime() / 1000),
    Math.floor(identity.elevatedAt.getTime() / 1000) + SUPER_ADMIN_ELEVATION_TTL_SECONDS,
  );
  const expiresAt = new Date(expirySeconds * 1000);
  if (expiresAt.getTime() <= Date.now()) return null;
  if (options.consumeRateLimit === true) {
    const updated = (
      await database.query<StoredToken>(
        `WITH minute_bucket AS (
           SELECT FLOOR(EXTRACT(EPOCH FROM NOW()) / 60)::bigint AS value
         )
         UPDATE auth_verifications v
         SET value = jsonb_set(
           jsonb_set(
             v.value::jsonb,
             '{rate_window}', to_jsonb(minute_bucket.value), true
           ),
           '{rate_count}',
           to_jsonb(CASE
             WHEN COALESCE((v.value::jsonb->>'rate_window')::bigint, -1) = minute_bucket.value
               THEN COALESCE((v.value::jsonb->>'rate_count')::integer, 0) + 1
             ELSE 1
           END),
           true
         )::text,
         updated_at=NOW()
         FROM minute_bucket
         WHERE v.id=$1 AND v.identifier=$2 AND v.expires_at>NOW()
           AND v.value::jsonb->>'auth_user_id'=$3
           AND v.value::jsonb->>'session_id'=$4
           AND (
             COALESCE((v.value::jsonb->>'rate_window')::bigint, -1) <> minute_bucket.value
             OR COALESCE((v.value::jsonb->>'rate_count')::integer, 0) < $5
           )
         RETURNING v.id,v.identifier,v.value,v.expires_at`,
        [stored.id, identifier, identity.authUserId, identity.sessionId, MCP_TOKEN_RATE_LIMIT],
      )
    ).rows[0];
    if (!updated) throw new Error("MCP_RATE_LIMITED");
  }
  return { identity, expiresAt };
}

export async function createBackendSessionToken(
  auth: AuthService,
  database: McpDatabase,
  identity: McpIdentity,
): Promise<string> {
  const [userResult, sessionResult] = await Promise.all([
    database.query<{
      id: string;
      email: string;
      email_verified: boolean;
      phone_number: string | null;
      phone_number_verified: boolean;
    }>(
      `SELECT id,email,email_verified,phone_number,phone_number_verified
       FROM auth_users WHERE id=$1`,
      [identity.authUserId],
    ),
    database.query<{
      id: string;
      user_id: string;
      expires_at: Date;
      mfaVerifiedAt: Date | null;
      superAdminVerifiedAt: Date | null;
    }>(
      `SELECT id,user_id,expires_at,"mfaVerifiedAt","superAdminVerifiedAt"
       FROM auth_sessions WHERE id=$1 AND user_id=$2 AND expires_at>NOW()`,
      [identity.sessionId, identity.authUserId],
    ),
  ]);
  let currentState;
  try {
    currentState = await normalSessionState(
      { query: (text, values) => database.query(text, values) },
      identity.authUserId,
      identity.sessionId,
    );
  } catch {
    throw new Error("MCP_SESSION_EXPIRED");
  }
  const user = userResult.rows[0];
  const session = sessionResult.rows[0];
  if (
    !user ||
    !session ||
    currentState.role !== "super_admin" ||
    !portalAccessValid(currentState) ||
    !session.superAdminVerifiedAt
  )
    throw new Error("MCP_SESSION_EXPIRED");
  const now = Math.floor(Date.now() / 1000);
  const currentElevation = new Date(session.superAdminVerifiedAt).getTime();
  if (
    !Number.isFinite(currentElevation) ||
    currentElevation > Date.now() ||
    currentElevation <= Date.now() - SUPER_ADMIN_ELEVATION_TTL_SECONDS * 1000
  )
    throw new Error("MCP_SESSION_EXPIRED");
  const elevatedAt = Math.floor(currentElevation / 1000);
  const expiresAt = Math.min(
    now + 10 * 60,
    Math.floor(new Date(session.expires_at).getTime() / 1000),
    elevatedAt + SUPER_ADMIN_ELEVATION_TTL_SECONDS,
  );
  if (expiresAt <= now) throw new Error("MCP_SESSION_EXPIRED");
  const payload = {
    sub: user.id,
    iat: now,
    exp: expiresAt,
    ...buildJwtPayload(
      {
        user: {
          id: user.id,
          email: user.email,
          emailVerified: user.email_verified,
          phoneNumber: user.phone_number,
          phoneNumberVerified: user.phone_number_verified,
        },
        session: {
          id: session.id,
          mfaVerifiedAt: session.mfaVerifiedAt,
          superAdminVerifiedAt: session.superAdminVerifiedAt,
        },
      },
      Date.now(),
    ),
    portal_access_valid: true,
  };
  const signed = await auth.api.signJWT({ body: { payload } });
  return signed.token;
}
