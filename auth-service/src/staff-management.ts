/** Atomic staff provisioning and credential rotation; provider calls follow commit. */
import { randomBytes, randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { Hono } from "hono";
import { credentialAccountIdentity } from "./account-identity.js";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "./password-policy.js";
import {
  authorizeStaffSponsor,
  inAuthTransaction,
  POLICY_LOCK,
  SessionPolicyError,
  type AuthDatabase,
  type AuthSql,
  type SponsorContext,
} from "./session-management.js";

function payload(value: unknown, keys: string[]) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !keys.includes(k))
  )
    throw new SessionPolicyError("INVALID_STAFF", 422);
  return value as Record<string, unknown>;
}
function sponsor(body: Record<string, unknown>): SponsorContext {
  if (
    !Number.isSafeInteger(body.actorId) ||
    Number(body.actorId) <= 0 ||
    typeof body.actorSessionId !== "string" ||
    !/^[A-Za-z0-9._:-]{1,128}$/.test(body.actorSessionId)
  )
    throw new SessionPolicyError("INVALID_STAFF", 422);
  return { actorId: body.actorId as number, actorSessionId: body.actorSessionId, scope: "staff" };
}
async function validateDelegation(db: AuthSql, targetId: number, grants: string[] | undefined) {
  // Reuse the migration-owned evaluator for both policy validity and ceilings.
  const effective = (
    await db.query<{ grants: string[] | null }>(
      "SELECT access_effective_permissions($1) AS grants",
      [targetId],
    )
  ).rows[0]?.grants;
  if (!effective || (grants && effective.some((p) => !grants.includes(p))))
    throw new SessionPolicyError("DELEGATION_NOT_ALLOWED", 403);
}
export function createStaffManagementRoutes(
  database: AuthDatabase,
  internalAuthorized: (token: string | undefined) => boolean,
  sendInvitation: (
    userId: string,
    name: string,
    email: string,
    password: string,
  ) => Promise<boolean>,
) {
  const router = new Hono();
  router.post("/catalog-staff", async (c) => {
    if (!internalAuthorized(c.req.header("x-internal-auth-admin-token")))
      return c.json({ error: "UNAUTHORIZED" }, 401);
    try {
      const body = payload(await c.req.json().catch(() => null), [
        "name",
        "email",
        "password",
        "actorId",
        "actorSessionId",
        "accessRoleId",
      ]);
      const ctx = sponsor(body);
      if (
        typeof body.name !== "string" ||
        !body.name.trim() ||
        body.name.length > 120 ||
        typeof body.email !== "string" ||
        body.email.length > 190 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim()) ||
        typeof body.password !== "string" ||
        body.password.length < PASSWORD_MIN_LENGTH ||
        body.password.length > PASSWORD_MAX_LENGTH ||
        (body.accessRoleId != null &&
          (!Number.isSafeInteger(body.accessRoleId) || Number(body.accessRoleId) <= 0))
      )
        throw new SessionPolicyError("INVALID_STAFF", 422);
      const id = randomUUID(),
        account = credentialAccountIdentity(id),
        password = await hashPassword(body.password);
      const name = body.name.trim(),
        email = body.email.trim().toLowerCase();
      const profileId = await inAuthTransaction(database, async (db) => {
        await db.query("SELECT pg_advisory_xact_lock($1)", [POLICY_LOCK]);
        const role = (
          await db.query<{ id: number }>(
            "SELECT id FROM access_roles WHERE base_role='catalog_staff' AND archived_at IS NULL AND (($1::bigint IS NOT NULL AND id=$1) OR ($1::bigint IS NULL AND key='system_catalog_staff' AND is_system))",
            [body.accessRoleId ?? null],
          )
        ).rows[0];
        if (!role) throw new SessionPolicyError("DELEGATION_NOT_ALLOWED", 403);
        const proof = await authorizeStaffSponsor(db, ctx, null, role.id);
        await db.query(
          "INSERT INTO auth_users(id,name,email,email_verified,created_at,updated_at) VALUES($1,$2,$3,true,NOW(),NOW())",
          [id, name, email],
        );
        await db.query(
          "INSERT INTO auth_accounts(id,user_id,account_id,provider_id,issuer,password,created_at,updated_at) VALUES($1,$2,$2,$3,$4,$5,NOW(),NOW())",
          [randomUUID(), id, account.providerId, account.issuer, password],
        );
        const profile = (
          await db.query<{ id: number }>(
            "INSERT INTO portal_users(auth_user_id,business_name,contact_name,email,role,status,language_preference,password_change_required,access_role_id) VALUES($1,'Catalog Staff',$2,$3,'catalog_staff','active','en',true,$4) RETURNING id",
            [id, name, email, role.id],
          )
        ).rows[0];
        await validateDelegation(db, profile.id, proof.grants);
        await db.query(
          "INSERT INTO auth_audit_logs(auth_user_id,portal_user_id,actor_user_id,event_type,outcome,metadata) VALUES($1,$2,$3,'catalog_staff_created','success',$4::json)",
          [
            id,
            profile.id,
            proof.actor!.id,
            JSON.stringify({ access_role_id: role.id, access_version: 1 }),
          ],
        );
        return Number(profile.id);
      });
      const invitationSent = await sendInvitation(id, name, email, body.password);
      return c.json({ id: profileId, invitationSent }, 201);
    } catch (error) {
      if (error instanceof SessionPolicyError) return c.json({ error: error.code }, error.status);
      if ((error as { code?: string }).code === "23505")
        return c.json({ error: "EMAIL_ALREADY_EXISTS" }, 409);
      return c.json({ error: "STAFF_CREATION_OUTCOME_UNCONFIRMED" }, 503);
    }
  });
  router.post("/users/:authUserId/staff-invitation", async (c) => {
    if (!internalAuthorized(c.req.header("x-internal-auth-admin-token")))
      return c.json({ error: "UNAUTHORIZED" }, 401);
    try {
      const body = payload(await c.req.json().catch(() => null), ["actorId", "actorSessionId"]),
        ctx = sponsor(body);
      const userId = c.req.param("authUserId");
      if (!/^[A-Za-z0-9._:-]{1,128}$/.test(userId))
        throw new SessionPolicyError("INVALID_STAFF", 422);
      const temporaryPassword = randomBytes(12).toString("base64url"),
        password = await hashPassword(temporaryPassword);
      const result = await inAuthTransaction(database, async (db) => {
        const proof = await authorizeStaffSponsor(db, ctx, userId);
        if (proof.target!.status !== "active") throw new SessionPolicyError("STAFF_NOT_FOUND", 404);
        await validateDelegation(db, proof.target!.id, proof.grants);
        const credential = await db.query(
          "UPDATE auth_accounts SET password=$2,updated_at=NOW() WHERE user_id=$1 AND provider_id='credential' AND issuer='local:credential' RETURNING id",
          [userId, password],
        );
        if (!credential.rows.length) throw new SessionPolicyError("STAFF_NOT_FOUND", 404);
        const profile = (
          await db.query<{
            contact_name: string;
            email: string;
            cutoff: string;
            access_version: number;
          }>(
            "UPDATE portal_users SET password_change_required=true,sessions_valid_after=clock_timestamp(),access_version=access_version+1 WHERE id=$1 RETURNING contact_name,email,to_char(sessions_valid_after AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS cutoff,access_version",
            [proof.target!.id],
          )
        ).rows[0];
        const deleted = await db.query(
          "DELETE FROM auth_sessions WHERE user_id=$1 AND created_at<=$2 RETURNING id",
          [userId, profile.cutoff],
        );
        await db.query(
          "INSERT INTO auth_audit_logs(auth_user_id,portal_user_id,actor_user_id,event_type,outcome,metadata) VALUES($1,$2,$3,'catalog_staff_invitation_rotated','success',$4::json)",
          [
            userId,
            proof.target!.id,
            proof.actor!.id,
            JSON.stringify({
              cutoff: profile.cutoff,
              access_version: profile.access_version,
              revoked_count: deleted.rows.length,
            }),
          ],
        );
        return profile;
      });
      const sent = await sendInvitation(
        userId,
        result.contact_name,
        result.email,
        temporaryPassword,
      );
      return c.json(
        { ok: sent, credentialRotated: true, invitationSent: sent, cutoff: result.cutoff },
        sent ? 200 : 503,
      );
    } catch (error) {
      if (error instanceof SessionPolicyError) return c.json({ error: error.code }, error.status);
      return c.json({ error: "STAFF_INVITATION_OUTCOME_UNCONFIRMED" }, 503);
    }
  });
  return router;
}
