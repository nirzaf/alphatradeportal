import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { Client, Pool } from "pg";
import { createAuthApp } from "../src/app.js";
import {
  assertAuthJwtCapability,
  buildJwtPayload,
  createAuthService,
} from "../src/auth-factory.js";
import type { SmsGateway, SmsPurpose } from "../src/sms.js";
import { renderTemplate } from "../src/templates.js";

type SmsDelivery = { phoneNumber: string; code: string; purpose: SmsPurpose };
type EmailOtpDelivery = { email: string; code: string };
type JsonObject = Record<string, unknown>;

let nextHarnessIp = 1;

function asJsonObject(value: unknown): JsonObject | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : null;
}

function requireJsonObject(value: unknown): JsonObject {
  const object = asJsonObject(value);
  if (!object) throw new Error("Expected a JSON object response");
  return object;
}

type HarnessOptions = {
  catalogStaffSetup?: boolean;
  failStaffInvitation?: boolean;
  failSms?: boolean;
  failEmailOtp?: boolean;
  adminOtpDelivery?: (deliveryNumber: number) => Promise<void>;
  failVerificationMail?: boolean;
  rateLimitMax?: number;
  disableRateLimit?: boolean;
  secureCookies?: boolean;
  cookieDomain?: string;
  failAuthHandler?: boolean;
  failReadinessDatabase?: boolean;
  failReadinessJwt?: boolean;
  missingReadinessJwt?: boolean;
  hangReadinessDatabase?: boolean;
  readinessTimeoutMs?: number;
  portalRole?: string;
};

async function createHarness(options: HarnessOptions = {}) {
  const harnessIpIndex = nextHarnessIp++;
  const harnessIp = `10.${(harnessIpIndex >>> 16) & 255}.${(harnessIpIndex >>> 8) & 255}.${harnessIpIndex & 255}`;
  const database = new DatabaseSync(":memory:");
  const smsDeliveries: SmsDelivery[] = [];
  const emailOtpDeliveries: EmailOtpDelivery[] = [];
  const passwordChangedRecipients: string[] = [];
  const passwordResetDeliveries: Array<{ email: string; url: string }> = [];
  const verificationLinks: string[] = [];
  const mailCalls: Array<{ template: string; to: string; data: unknown; context: unknown }> = [];
  const auditEvents: string[] = [];
  const auditPayloads: unknown[] = [];
  const otpSuccessEvents: string[] = [];
  const otpChallengeDeletions: string[] = [];
  const otpChallenges: Array<{
    id: string;
    userId: string;
    sessionId: string;
    codeHash: string;
    attempts: number;
    consumed: boolean;
    lastSentAtMs: number;
  }> = [];
  let portalRole =
    options.portalRole ?? (options.catalogStaffSetup ? "catalog_staff" : "super_admin");
  let portalStatus = "active";
  let staffPasswordPending = true;
  let failSms = options.failSms ?? false;
  let failEmailOtp = options.failEmailOtp ?? false;
  let adminOtpDeliveryCount = 0;

  const smsGateway: SmsGateway = {
    available: true,
    async sendOtp(phoneNumber, code, purpose) {
      if (failSms) throw new Error("SMS_PROVIDER_FAILED");
      smsDeliveries.push({ phoneNumber, code, purpose });
    },
  };

  const portalDatabase = {
    async connect() {
      return { ...portalDatabase, release() {} };
    },
    async query<T = unknown>(sql: string, values: unknown[] = []) {
      if (["BEGIN", "COMMIT", "ROLLBACK"].includes(sql) || sql.includes("pg_advisory_xact_lock"))
        return { rows: [] as T[], rowCount: 0 };
      if (sql.startsWith("SELECT to_char(clock_timestamp()"))
        return { rows: [{ cutoff: new Date().toISOString() }] as T[], rowCount: 1 };
      if (sql.startsWith("SELECT s.id,s.user_id,p.role")) {
        const row = database
          .prepare(
            'SELECT id,user_id,"mfaVerifiedAt","superAdminVerifiedAt" FROM auth_sessions WHERE id=? AND user_id=? AND expires_at>?',
          )
          .get(values[0], values[1], Date.now()) as object | undefined;
        return {
          rows: row
            ? ([
                {
                  ...row,
                  role: portalRole,
                  status: portalStatus,
                  password_change_required: options.catalogStaffSetup && staffPasswordPending,
                  cutoff_valid: true,
                  policy_valid: true,
                },
              ] as T[])
            : [],
          rowCount: row ? 1 : 0,
        };
      }
      if (sql === "SELECT 1") {
        if (options.hangReadinessDatabase) await new Promise<never>(() => undefined);
        if (options.failReadinessDatabase) throw new Error("DATABASE_UNAVAILABLE");
        return { rows: [{ present: 1 }] as T[], rowCount: 1 };
      }
      if (sql.startsWith("SELECT s.id, s.token")) {
        database
          .prepare(
            "SELECT s.id, s.token, s.user_id, s.expires_at, u.id FROM auth_sessions AS s JOIN auth_users AS u ON u.id=s.user_id LIMIT 0",
          )
          .all();
        return { rows: [] as T[], rowCount: 0 };
      }
      if (sql.startsWith("SELECT id FROM auth_jwks")) {
        const row = database
          .prepare(
            "SELECT id FROM auth_jwks WHERE (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP) AND (alg IS NULL OR alg='EdDSA') AND public_key <> '' AND private_key <> '' ORDER BY created_at DESC LIMIT 1",
          )
          .get() as T | undefined;
        return { rows: (row ? [row] : []) as T[], rowCount: row ? 1 : 0 };
      }
      if (sql.startsWith("SELECT 1 FROM auth_users")) {
        const row = database
          .prepare(
            "SELECT 1 AS present FROM auth_users WHERE phone_number = ? OR lower(email) = lower(?) LIMIT 1",
          )
          .get(values[0], values[1]);
        return { rows: (row ? [row] : []) as T[], rowCount: row ? 1 : 0 };
      }
      if (sql.startsWith("SELECT email_verified FROM auth_users")) {
        const row = database
          .prepare("SELECT email_verified FROM auth_users WHERE lower(email) = lower(?) LIMIT 1")
          .get(values[0]) as { email_verified: number } | undefined;
        const normalizedRow = row ? { email_verified: row.email_verified === 1 } : undefined;
        return {
          rows: (normalizedRow ? [normalizedRow] : []) as T[],
          rowCount: normalizedRow ? 1 : 0,
        };
      }
      if (sql.startsWith("SELECT role, status, contact_name FROM portal_users")) {
        return {
          rows: [
            { role: portalRole, status: portalStatus, contact_name: "Portal Operator" },
          ] as T[],
          rowCount: 1,
        };
      }
      if (sql.startsWith("SELECT last_sent_at FROM auth_super_admin_challenges")) {
        const [sessionId, purposePattern] = values.map(String);
        const purpose = purposePattern.slice(0, -1);
        const challenge = [...otpChallenges]
          .reverse()
          .find(
            (candidate) =>
              candidate.sessionId === sessionId &&
              candidate.codeHash.startsWith(purpose) &&
              !candidate.consumed,
          );
        return {
          rows: (challenge ? [{ last_sent_at: new Date(challenge.lastSentAtMs) }] : []) as T[],
          rowCount: challenge ? 1 : 0,
        };
      }
      if (sql.startsWith("INSERT INTO auth_super_admin_challenges")) {
        const [id, userId, sessionId, codeHash] = values.map(String);
        otpChallenges.push({
          id,
          userId,
          sessionId,
          codeHash,
          attempts: 0,
          consumed: false,
          lastSentAtMs: Date.now(),
        });
        return { rows: [] as T[], rowCount: 1 };
      }
      if (sql.startsWith("DELETE FROM auth_super_admin_challenges")) {
        otpChallengeDeletions.push(String(values[0]));
        const index = otpChallenges.findIndex((challenge) => challenge.id === values[0]);
        if (index >= 0) otpChallenges.splice(index, 1);
        return { rows: [] as T[], rowCount: index >= 0 ? 1 : 0 };
      }
      if (sql.startsWith("WITH candidate AS MATERIALIZED")) {
        const [userId, sessionId, suppliedHash, purposePattern, allowedRoles, eventType] = values;
        const purposePrefix = String(purposePattern).slice(0, -1);
        const challenge = [...otpChallenges]
          .reverse()
          .find(
            (candidate) =>
              candidate.userId === userId &&
              candidate.sessionId === sessionId &&
              candidate.codeHash.startsWith(purposePrefix) &&
              !candidate.consumed,
          );
        if (
          !challenge ||
          portalStatus !== "active" ||
          !Array.isArray(allowedRoles) ||
          !allowedRoles.includes(portalRole) ||
          challenge.attempts >= 5
        ) {
          return { rows: [] as T[], rowCount: 0 };
        }
        const codeValid = challenge.codeHash === suppliedHash;
        if (codeValid) {
          challenge.consumed = true;
          auditEvents.push(String(eventType));
          otpSuccessEvents.push(String(eventType));
        } else {
          challenge.attempts += 1;
        }
        return {
          rows: [
            {
              code_valid: codeValid,
              session_updated: codeValid,
              audit_recorded: codeValid,
            },
          ] as T[],
          rowCount: 1,
        };
      }
      if (sql.startsWith("SELECT email FROM auth_users WHERE id=$1")) {
        const row = database
          .prepare("SELECT email FROM auth_users WHERE id = ? LIMIT 1")
          .get(values[0]) as T | undefined;
        return { rows: (row ? [row] : []) as T[], rowCount: row ? 1 : 0 };
      }
      if (sql.startsWith("UPDATE auth_users SET email_verified=true")) {
        database
          .prepare(
            "UPDATE auth_users SET email_verified = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
          )
          .run(values[0]);
        return { rows: [] as T[], rowCount: 1 };
      }
      if (sql.startsWith("DELETE FROM auth_verifications WHERE identifier=$1")) {
        database.prepare("DELETE FROM auth_verifications WHERE identifier = ?").run(values[0]);
        return { rows: [] as T[], rowCount: 1 };
      }
      if (sql.includes("SELECT a.password FROM auth_accounts")) {
        const row =
          options.catalogStaffSetup && staffPasswordPending
            ? database.prepare("SELECT password FROM auth_accounts WHERE user_id=?").get(values[0])
            : undefined;
        return { rows: (row ? [row] : []) as T[], rowCount: row ? 1 : 0 };
      }
      if (sql.includes("SELECT id FROM completed")) {
        database
          .prepare("UPDATE auth_accounts SET password=? WHERE user_id=? AND password=?")
          .run(values[2], values[0], values[3]);
        staffPasswordPending = false;
        return { rows: [{ id: 42 }] as T[], rowCount: 1 };
      }
      if (sql.includes("SELECT contact_name AS name,email FROM profile"))
        return { rows: [{ name: "Staff", email: "staff@example.test" }] as T[], rowCount: 1 };
      if (sql.includes("catalog_staff_created")) return { rows: [{ id: 42 }] as T[], rowCount: 1 };
      if (sql.startsWith("INSERT INTO auth_audit_logs")) {
        auditEvents.push(String(values[1]));
        auditPayloads.push(values[3]);
      }
      return { rows: [] as T[], rowCount: 0 };
    },
  };

  const auth = createAuthService({
    authDatabase: database,
    portalDatabase,
    secret: "integration-test-secret-with-at-least-32-characters",
    baseUrl: "http://localhost:3000",
    secureCookies: options.secureCookies,
    cookieDomain: options.cookieDomain,
    trustedOrigins: ["http://localhost:5173"],
    trustedProxies: [],
    jwtIssuer: "integration-test",
    jwtAudience: "integration-test",
    smsGateway,
    async sendEmailOtp(email, code) {
      if (failEmailOtp) throw new Error("EMAIL_PROVIDER_FAILED");
      emailOtpDeliveries.push({ email, code });
    },
    async sendVerificationMail(_email, { url }) {
      if (options.failVerificationMail) throw new Error("VERIFICATION_LINK_PROVIDER_FAILED");
      verificationLinks.push(url);
    },
    async sendPasswordResetMail(email, { url }) {
      passwordResetDeliveries.push({ email, url });
    },
    async sendPasswordChangedMail(email) {
      passwordChangedRecipients.push(email);
    },
    // Credential-setup tests isolate password behavior from the separately tested HTTP limiter.
    rateLimit: {
      enabled: !options.catalogStaffSetup && !options.disableRateLimit,
      window: 60,
      max: options.rateLimitMax ?? 100,
      storage: "memory",
    },
  });
  await (await auth.$context).runMigrations();
  await assertAuthJwtCapability(auth);
  if (options.missingReadinessJwt) database.prepare("DELETE FROM auth_jwks").run();
  if (options.failReadinessJwt) {
    database.prepare("UPDATE auth_jwks SET private_key='not-json'").run();
  }
  if (options.failAuthHandler) {
    auth.handler = async () => {
      throw new Error("forced auth handler failure");
    };
  }

  const app = createAuthApp({
    auth,
    database: portalDatabase,
    config: {
      environment: "test",
      port: 3000,
      databaseUrl: "sqlite::memory:",
      secret: "integration-test-secret-with-at-least-32-characters",
      baseUrl: "http://localhost:3000",
      baseDomain: "localhost",
      buyerBaseUrl: "http://localhost:5173",
      adminBaseUrl: "http://localhost:5174",
      superAdminBaseUrl: "http://localhost:5175",
      jwtIssuer: "integration-test",
      jwtAudience: "integration-test",
      internalMailToken: "mail-token",
      internalAuthAdminToken: "admin-token",
      sms: { provider: "test" },
      trustedProxies: [],
      smtp: { host: "", port: 0, user: "", password: "", from: "", displayName: "" },
      trustedOrigins: ["http://localhost:5173"],
      secureCookies: false,
      superAdminOtpEmail: "superadmin@example.com",
    },
    sendTemplateMail: async (template, to, data, context) => {
      mailCalls.push({ template, to, data, context });
      if (template === "admin-otp" && options.adminOtpDelivery) {
        adminOtpDeliveryCount += 1;
        await options.adminOtpDelivery(adminOtpDeliveryCount);
      }
      if (template === "catalog-staff-welcome" && options.failStaffInvitation)
        throw new Error("MAIL_PROVIDER_FAILED");
    },
    smsGateway,
    readinessTimeoutMs: options.readinessTimeoutMs,
  });

  async function post(
    path: string,
    body: Record<string, unknown>,
    cookie?: string,
    ip = harnessIp,
  ) {
    const headers = new Headers({
      "content-type": "application/json",
      origin: "http://localhost:5173",
      "x-forwarded-for": ip,
    });
    return postWithHeaders(path, body, cookie, headers);
  }

  async function postWithHeaders(
    path: string,
    body: Record<string, unknown>,
    cookie?: string,
    headers: Headers = new Headers(),
  ) {
    const merged = new Headers({
      "content-type": "application/json",
      origin: "http://localhost:5173",
    });
    for (const [key, value] of headers.entries()) {
      merged.set(key, value);
    }
    if (cookie) merged.set("cookie", cookie);
    const response = await app.request(`http://localhost:3000${path}`, {
      method: "POST",
      headers: merged,
      body: JSON.stringify(body),
    });
    const payload = asJsonObject(
      await response
        .clone()
        .json()
        .catch(() => null),
    );
    const setCookies = response.headers.getSetCookie();
    const responseCookie = setCookies.map((value) => value.split(";", 1)[0]).join("; ");
    return { response, payload, cookie: responseCookie, setCookies };
  }

  async function get(path: string, cookie?: string) {
    const headers = new Headers({ origin: "http://localhost:5173" });
    if (cookie) headers.set("cookie", cookie);
    const response = await app.request(`http://localhost:3000${path}`, { headers });
    return {
      response,
      payload: asJsonObject(
        await response
          .clone()
          .json()
          .catch(() => null),
      ),
    };
  }

  async function register(phoneNumber: string, email = `new-${phoneNumber.slice(1)}@example.com`) {
    return post("/api/auth/buyer/register", {
      phoneNumber,
      password: "StrongPassword12!",
      ...(email ? { email } : {}),
    });
  }

  return {
    auth,
    auditEvents,
    auditPayloads,
    otpSuccessEvents,
    database,
    emailOtpDeliveries,
    get,
    passwordChangedRecipients,
    passwordResetDeliveries,
    mailCalls,
    getOtpChallenges() {
      return otpChallenges.map((challenge) => ({ ...challenge }));
    },
    otpChallengeDeletions,
    post,
    postWithHeaders,
    register,
    setFailEmailOtp(value: boolean) {
      failEmailOtp = value;
    },
    setFailSms(value: boolean) {
      failSms = value;
    },
    setPortalRole(role: string, status = "active") {
      portalRole = role;
      portalStatus = status;
    },
    smsDeliveries,
    verificationLinks,
  };
}

test("internal backend mail preserves the business correlation for provider delivery", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.database.close());

  const response = await harness.postWithHeaders(
    "/internal/mail/send",
    { template: "order-confirmation", to: "buyer@example.test", data: { orderNumber: "AT-123" } },
    undefined,
    new Headers({
      "x-internal-mail-token": "mail-token",
      "x-correlation-id": "business-correlation-42",
      "x-request-id": "business-request-42",
      "x-parent-correlation-id": "worker-cycle-42",
      "x-delivery-key": "email-outbox:42",
    }),
  );

  assert.equal(response.response.status, 200);
  assert.deepEqual(harness.mailCalls[0]?.context, {
    deliveryKey: "email-outbox:42",
    correlationId: "business-correlation-42",
    source: "backend",
  });
});

test("internal mail and SMS endpoints reject missing or mismatched tokens", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.database.close());

  for (const token of [undefined, "mail-tokeN", "mail-token-but-longer", "m"]) {
    const headers = new Headers(token ? { "x-internal-mail-token": token } : {});
    const mail = await harness.postWithHeaders(
      "/internal/mail/send",
      { template: "order-confirmation", to: "buyer@example.test", data: {} },
      undefined,
      headers,
    );
    const sms = await harness.postWithHeaders(
      "/internal/sms/send",
      { to: "+94771234567", message: "Order update", purpose: "order-status" },
      undefined,
      headers,
    );
    assert.equal(mail.response.status, 401);
    assert.equal(sms.response.status, 401);
  }
  assert.equal(harness.mailCalls.length, 0);
  assert.equal(harness.smsDeliveries.length, 0);
});

test("internal backend mail accepts one bounded diagnostic JSON attachment", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.database.close());

  const response = await harness.postWithHeaders(
    "/internal/mail/send",
    {
      template: "feedback-notification",
      to: "ops@example.test",
      data: { feedbackId: "42" },
      attachments: [
        {
          filename: "feedback-42-diagnostics.json",
          contentType: "application/json",
          contentBase64: Buffer.from('{"events":[]}').toString("base64"),
        },
      ],
    },
    undefined,
    new Headers({ "x-internal-mail-token": "mail-token" }),
  );

  assert.equal(response.response.status, 200);
  const context = harness.mailCalls[0]?.context as {
    attachments: Array<{ filename: string; contentType: string; content: Buffer }>;
  };
  assert.equal(context.attachments[0]?.filename, "feedback-42-diagnostics.json");
  assert.equal(context.attachments[0]?.contentType, "application/json");
  assert.equal(context.attachments[0]?.content.toString(), '{"events":[]}');
});

test("phone-only registration stages a hash and verifies by SMS without a contact email", async (t) => {
  const h = await createHarness();
  t.after(() => h.database.close());
  const input = { phoneNumber: "0771234567", password: "StrongPassword12!" };
  assert.equal((await h.post("/api/auth/buyer/register", input)).response.status, 201);
  assert.equal(h.emailOtpDeliveries.length, 0);
  assert.equal(h.smsDeliveries.length, 1);
  assert.equal(
    (
      await h.post("/api/auth/phone-number/verify", {
        phoneNumber: "+94771234567",
        code: h.smsDeliveries[0].code,
      })
    ).response.status,
    200,
  );
  assert.equal(
    (await h.post("/api/auth/buyer/register", { ...input, phoneNumber: "+94771234567" })).response
      .status,
    409,
  );
});

test("three-field registration verifies the phone and legacy phone-only users can sign in", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.database.close());

  for (const email of ["", "bad", "x".repeat(191) + "@example.org"]) {
    assert.equal(
      (
        await harness.post("/api/auth/buyer/register", {
          phoneNumber: "+94771234567",
          password: "StrongPassword12!",
          email,
        })
      ).response.status,
      422,
    );
  }
  assert.equal(harness.smsDeliveries.length, 0);
  const registration = await harness.register("+94771234567");
  assert.equal(registration.response.status, 201);
  const registrationPayload = requireJsonObject(registration.payload);
  assert.deepEqual(Object.keys(registrationPayload).sort(), [
    "expiresIn",
    "maskedPhoneNumber",
    "otpRequired",
  ]);
  assert.equal(harness.smsDeliveries.length, 1);
  assert.equal(harness.smsDeliveries[0].purpose, "phone-verification");
  assert.equal(harness.emailOtpDeliveries.length, 1);
  assert.equal(
    (
      harness.database.prepare("SELECT count(*) AS count FROM auth_users").get() as {
        count: number;
      }
    ).count,
    0,
    "the phone identity and credential stay uncreated until OTP verification",
  );

  const unverifiedSignIn = await harness.post("/api/auth/sign-in/phone-number", {
    phoneNumber: "+94771234567",
    password: "StrongPassword12!",
  });
  assert.equal(unverifiedSignIn.response.status, 401);
  assert.equal(
    requireJsonObject(unverifiedSignIn.payload).code,
    "INVALID_PHONE_NUMBER_OR_PASSWORD",
  );

  const currentOtp = harness.smsDeliveries.at(-1)?.code;
  assert.ok(currentOtp);
  const verification = await harness.post("/api/auth/phone-number/verify", {
    phoneNumber: "+94771234567",
    code: currentOtp,
  });
  assert.equal(verification.response.status, 200);
  assert.equal(
    requireJsonObject(requireJsonObject(verification.payload).user).phoneNumberVerified,
    true,
  );
  assert.equal(
    (
      harness.database
        .prepare("SELECT count(*) AS count FROM auth_accounts WHERE provider_id = 'credential'")
        .get() as { count: number }
    ).count,
    1,
  );

  const identity = harness.database
    .prepare("SELECT name FROM auth_users WHERE phone_number=?")
    .get("+94771234567") as { name: string };
  assert.equal(identity.name, "Buyer");
  // Restore the contact shape of an existing SMS-only identity.
  const { syntheticEmailForPhone } = await import("../src/phone.js");
  harness.database
    .prepare("UPDATE auth_users SET email=? WHERE phone_number=?")
    .run(syntheticEmailForPhone("+94771234567", "test-only"), "+94771234567");
  const verifiedSignIn = await harness.post("/api/auth/sign-in/phone-number", {
    phoneNumber: "+94771234567",
    password: "StrongPassword12!",
  });
  assert.equal(verifiedSignIn.response.status, 200);
  assert.equal(
    requireJsonObject(requireJsonObject(verifiedSignIn.payload).user).phoneNumberVerified,
    true,
  );
});

test("a phone OTP without a staged registration cannot create an identity", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.database.close());

  const sent = await harness.post("/api/auth/phone-number/send-otp", {
    phoneNumber: "+94771234566",
  });
  assert.equal(sent.response.status, 200);
  const verification = await harness.post("/api/auth/phone-number/verify", {
    phoneNumber: "+94771234566",
    code: harness.smsDeliveries[0]?.code,
  });
  assert.equal(verification.response.status, 400);
  assert.equal(requireJsonObject(verification.payload).code, "OTP_NOT_FOUND");
  assert.equal(
    (
      harness.database.prepare("SELECT count(*) AS count FROM auth_users").get() as {
        count: number;
      }
    ).count,
    0,
  );
});

test("browser auth mutations reject an untrusted origin", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.database.close());
  const response = await harness.postWithHeaders(
    "/api/auth/buyer/register",
    { name: "Buyer", phoneNumber: "+94771234999", password: "StrongPassword12!" },
    undefined,
    new Headers({ origin: "https://attacker.example" }),
  );
  assert.equal(response.response.status, 403);
  const rejectedPayload = requireJsonObject(response.payload);
  assert.equal(rejectedPayload.detail, "AUTH_ORIGIN_REJECTED");
  assert.match(String(rejectedPayload.request_id), /.+/);
});

test("legacy authenticator TOTP cannot be enrolled or managed", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.database.close());

  for (const path of [
    "/api/auth/two-factor/enable",
    "/api/auth/two-factor/disable",
    "/api/auth/two-factor/get-totp-uri",
    "/api/auth/two-factor/generate-backup-codes",
    "/api/auth/two-factor/send-otp",
    "/api/auth/two-factor/verify-otp",
  ]) {
    const response = await harness.post(path, { password: "StrongPassword12!" });
    assert.equal(response.response.status, 404, path);
  }
  // Already-enrolled accounts can still complete a sign-in; without the
  // two-factor sign-in cookie Better Auth itself rejects the attempt.
  for (const path of [
    "/api/auth/two-factor/verify-totp",
    "/api/auth/two-factor/verify-backup-code",
  ]) {
    const response = await harness.post(path, { code: "123456" });
    assert.notEqual(response.response.status, 404, path);
    assert.ok(response.response.status >= 400, path);
  }
});

test("production cookie policy is HttpOnly Secure SameSite Lax and domain-scoped", async (t) => {
  const harness = await createHarness({ secureCookies: true, cookieDomain: "example.test" });
  t.after(() => harness.database.close());
  const context = await harness.auth.$context;
  const attributes = context.authCookies.sessionToken.attributes;
  assert.equal(attributes.httpOnly, true);
  assert.equal(attributes.secure, true);
  assert.equal(attributes.sameSite, "lax");
  assert.equal(attributes.domain, ".example.test");
});

test("production session cookie survives the get-session round trip", async (t) => {
  const harness = await createHarness({ secureCookies: true, cookieDomain: "example.test" });
  t.after(() => harness.database.close());

  const email = "session-roundtrip@example.com";
  const password = "StrongPassword12!";
  const registration = await harness.post("/api/auth/sign-up/email", {
    name: "Session Buyer",
    email,
    password,
  });
  assert.equal(registration.response.status, 200);
  harness.database.prepare("UPDATE auth_users SET email_verified = 1 WHERE email = ?").run(email);

  const signIn = await harness.post("/api/auth/sign-in/email", { email, password });
  assert.equal(signIn.response.status, 200);
  assert.ok(signIn.cookie);
  assert.ok(
    signIn.setCookies.some((value: string) => /__Secure-better-auth\.session_token=/.test(value)),
  );
  assert.ok(
    signIn.setCookies.some(
      (value: string) =>
        /; HttpOnly/i.test(value) &&
        /; Secure/i.test(value) &&
        /; SameSite=Lax/i.test(value) &&
        /; Path=\//i.test(value) &&
        /; Domain=\.example\.test/i.test(value),
    ),
  );

  const session = await harness.get("/api/auth/get-session", signIn.cookie);
  assert.equal(session.response.status, 200);
  assert.equal(asJsonObject(asJsonObject(session.payload)?.user)?.email, email);
});

test("sign-out confirms session deletion and preserves the cookie for a failed retry", async (t) => {
  const harness = await createHarness({ portalRole: "buyer", disableRateLimit: true });
  t.after(() => harness.database.close());
  const email = "signout-retry@example.test";
  const password = "StrongPassword12!";
  assert.equal(
    (await harness.post("/api/auth/sign-up/email", { name: "Buyer", email, password })).response
      .status,
    200,
  );
  harness.database.prepare("UPDATE auth_users SET email_verified=1 WHERE email=?").run(email);
  const first = await harness.post("/api/auth/sign-in/email", { email, password });
  const second = await harness.post("/api/auth/sign-in/email", { email, password });
  assert.equal(first.response.status, 200);
  assert.equal(second.response.status, 200);
  assert.ok(first.cookie && second.cookie);

  harness.database.exec(`CREATE TRIGGER reject_logout BEFORE DELETE ON auth_sessions
    BEGIN SELECT RAISE(ABORT, 'synthetic logout deletion failure'); END`);
  const failed = await harness.post("/api/auth/sign-out", {}, first.cookie);
  assert.equal(failed.response.status, 503);
  assert.equal(failed.payload?.code, "SESSION_REVOCATION_UNCONFIRMED");
  assert.equal(failed.setCookies.length, 0);
  assert.ok((await harness.get("/api/auth/get-session", first.cookie)).payload?.user);
  assert.ok((await harness.get("/api/auth/get-session", second.cookie)).payload?.user);

  harness.database.exec("DROP TRIGGER reject_logout");
  const retry = await harness.post("/api/auth/sign-out", {}, first.cookie);
  assert.equal(retry.response.status, 200);
  assert.equal(retry.payload?.success, true);
  assert.ok(retry.setCookies.some((cookie) => /Max-Age=0/i.test(cookie)));
  assert.equal((await harness.get("/api/auth/get-session", first.cookie)).payload, null);
  assert.ok((await harness.get("/api/auth/get-session", second.cookie)).payload?.user);
  assert.equal(
    (
      harness.database.prepare("SELECT count(*) AS count FROM auth_sessions").get() as {
        count: number;
      }
    ).count,
    1,
  );
});

test("sign-out retains origin, support and signed-cookie boundaries", async (t) => {
  const harness = await createHarness({ portalRole: "buyer", disableRateLimit: true });
  t.after(() => harness.database.close());
  const email = "signout-boundaries@example.test";
  const password = "StrongPassword12!";
  assert.equal(
    (await harness.post("/api/auth/sign-up/email", { name: "Buyer", email, password })).response
      .status,
    200,
  );
  harness.database.prepare("UPDATE auth_users SET email_verified=1 WHERE email=?").run(email);
  const signedIn = await harness.post("/api/auth/sign-in/email", { email, password });
  assert.equal(signedIn.response.status, 200);
  assert.ok(signedIn.cookie);

  const badOrigin = await harness.postWithHeaders(
    "/api/auth/sign-out",
    {},
    signedIn.cookie,
    new Headers({ origin: "https://untrusted.example" }),
  );
  assert.equal(badOrigin.response.status, 403);
  const supportJwt = await harness.auth.api.signJWT({
    body: { payload: { sub: "synthetic", support_session_id: "synthetic-support" } },
  });
  const support = await harness.postWithHeaders(
    "/api/auth/sign-out",
    {},
    signedIn.cookie,
    new Headers({ authorization: `Bearer ${supportJwt.token}` }),
  );
  assert.equal(support.response.status, 403);
  const badCallback = await harness.post(
    "/api/auth/sign-out",
    { callbackURL: "https://untrusted.example/after" },
    signedIn.cookie,
  );
  assert.equal(badCallback.response.status, 403);
  const invalidBody = await harness.post(
    "/api/auth/sign-out",
    { disableRedirect: "invalid" },
    signedIn.cookie,
  );
  assert.equal(invalidBody.response.status, 400);
  const invalid = await harness.post("/api/auth/sign-out", {}, "better-auth.session_token=invalid");
  assert.equal(invalid.response.status, 503);
  assert.equal(invalid.payload?.code, "SESSION_REVOCATION_UNCONFIRMED");
  const absent = await harness.post("/api/auth/sign-out", {});
  assert.equal(absent.response.status, 503);
  assert.equal(absent.payload?.code, "SESSION_REVOCATION_UNCONFIRMED");
  assert.ok((await harness.get("/api/auth/get-session", signedIn.cookie)).payload?.user);
});

test("sign-out does not confirm success when the post-deletion read fails", async (t) => {
  const harness = await createHarness({ portalRole: "buyer", disableRateLimit: true });
  t.after(() => harness.database.close());
  const email = "signout-read-failure@example.test";
  const password = "StrongPassword12!";
  assert.equal(
    (await harness.post("/api/auth/sign-up/email", { name: "Buyer", email, password })).response
      .status,
    200,
  );
  harness.database.prepare("UPDATE auth_users SET email_verified=1 WHERE email=?").run(email);
  const signedIn = await harness.post("/api/auth/sign-in/email", { email, password });
  assert.equal(signedIn.response.status, 200);
  assert.ok(signedIn.cookie);

  const adapter = (await harness.auth.$context).adapter;
  const findOne = adapter.findOne.bind(adapter);
  let failConfirmation = true;
  Object.assign(adapter, {
    findOne: async (...args: Parameters<typeof findOne>) => {
      if (failConfirmation && args[0].model === "session" && !args[0].join) {
        throw new Error("synthetic confirmation read failure");
      }
      return findOne(...args);
    },
  });
  const unconfirmed = await harness.post("/api/auth/sign-out", {}, signedIn.cookie);
  assert.equal(unconfirmed.response.status, 503);
  assert.equal(unconfirmed.payload?.code, "SESSION_REVOCATION_UNCONFIRMED");
  assert.equal(unconfirmed.setCookies.length, 0);
  assert.equal(
    (
      harness.database.prepare("SELECT count(*) AS count FROM auth_sessions").get() as {
        count: number;
      }
    ).count,
    0,
  );
  failConfirmation = false;
  const retry = await harness.post("/api/auth/sign-out", {}, signedIn.cookie);
  assert.equal(retry.response.status, 200);
  assert.equal(retry.payload?.success, true);
});

test("registration and OTP logs and audit payloads never contain credentials", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.database.close());
  const logLines: string[] = [];
  const originalInfo = console.info;
  const originalError = console.error;
  console.info = (...values: unknown[]) => logLines.push(values.map(String).join(" "));
  console.error = (...values: unknown[]) => logLines.push(values.map(String).join(" "));
  t.after(() => {
    console.info = originalInfo;
    console.error = originalError;
  });

  const password = "NeverLogPwd12!";
  const registration = await harness.post("/api/auth/buyer/register", {
    name: "Redaction Buyer",
    email: "redaction@example.org",
    phoneNumber: "+94771234998",
    password,
  });
  assert.equal(registration.response.status, 201);
  assert.equal(
    (
      harness.database.prepare("SELECT count(*) AS count FROM auth_users").get() as {
        count: number;
      }
    ).count,
    0,
  );
  const pendingValue = harness.database
    .prepare("SELECT value FROM auth_verifications WHERE identifier = ?")
    .get("buyer-registration:+94771234998") as { value: string };
  assert.ok(pendingValue.value);
  assert.equal(pendingValue.value.includes(password), false);
  const otp = harness.smsDeliveries.at(-1)?.code;
  assert.ok(otp);
  await harness.post("/api/auth/phone-number/verify", {
    phoneNumber: "+94771234998",
    code: otp,
  });

  const persistedAndLogged = JSON.stringify({ logs: logLines, audits: harness.auditPayloads });
  assert.equal(persistedAndLogged.includes(password), false);
  assert.equal(persistedAndLogged.includes(otp), false);
  assert.equal(
    persistedAndLogged.includes("integration-test-secret-with-at-least-32-characters"),
    false,
  );
});

test("auth service emits generated X-Correlation-ID on responses", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.database.close());

  const response = await harness.post("/api/auth/request-password-reset", {
    email: "missing@example.test",
  });
  assert.equal(response.response.status, 200);
  const correlation = response.response.headers.get("x-correlation-id");
  assert.ok(correlation);
  assert.equal(response.response.headers.get("x-request-id"), correlation);
});

test("auth service returns and logs a stable traceable 500 contract", async (t) => {
  const harness = await createHarness({ failAuthHandler: true });
  t.after(() => harness.database.close());
  const entries: Array<Record<string, unknown>> = [];
  const originalError = console.error;
  console.error = (value?: unknown) => {
    if (typeof value === "string" && value.startsWith("{")) entries.push(JSON.parse(value));
  };
  t.after(() => {
    console.error = originalError;
  });

  const result = await harness.get("/api/auth/unknown");
  const correlation = result.response.headers.get("x-correlation-id");

  assert.equal(result.response.status, 500);
  const errorPayload = requireJsonObject(result.payload);
  assert.equal(errorPayload.code, "INTERNAL_SERVER_ERROR");
  assert.equal(errorPayload.request_id, correlation);
  assert.equal(
    entries.some(
      (entry) =>
        entry.status_code === 500 &&
        entry.outcome === "failure" &&
        entry.request_id === correlation,
    ),
    true,
  );
});

test("auth health exposes low-cardinality release identity", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.database.close());
  const result = await harness.get("/health");
  assert.equal(result.response.status, 200);
  const healthPayload = requireJsonObject(result.payload);
  assert.equal(healthPayload.service, "auth-service");
  assert.equal(typeof healthPayload.version, "string");
  assert.equal(typeof healthPayload.release, "string");
});

test("auth readiness succeeds only when database, session, and JWKS capabilities work", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.database.close());

  const result = await harness.get("/health/ready");

  assert.equal(result.response.status, 200);
  assert.deepEqual(requireJsonObject(result.payload).checks, {
    database: "ok",
    session_store: "ok",
    jwks: "ok",
  });
});

test("auth liveness stays up while database readiness fails", async (t) => {
  const harness = await createHarness({ failReadinessDatabase: true });
  t.after(() => harness.database.close());

  const live = await harness.get("/health/live");
  const ready = await harness.get("/health/ready");

  assert.equal(live.response.status, 200);
  assert.equal(requireJsonObject(live.payload).status, "live");
  assert.equal(ready.response.status, 503);
  assert.deepEqual(requireJsonObject(ready.payload).checks, {
    database: "unavailable",
    session_store: "unavailable",
    jwks: "unavailable",
  });
});

test("auth readiness fails when the persisted JWKS cannot sign and verify", async (t) => {
  const harness = await createHarness({ failReadinessJwt: true });
  t.after(() => harness.database.close());

  const result = await harness.get("/health/ready");

  assert.equal(result.response.status, 503);
  assert.deepEqual(requireJsonObject(result.payload).checks, {
    database: "ok",
    session_store: "ok",
    jwks: "unavailable",
  });
});

test("auth readiness does not lazily create a missing JWKS key", async (t) => {
  const harness = await createHarness({ missingReadinessJwt: true });
  t.after(() => harness.database.close());

  const result = await harness.get("/health/ready");
  const keyCount = harness.database.prepare("SELECT count(*) AS count FROM auth_jwks").get() as {
    count: number;
  };

  assert.equal(result.response.status, 503);
  assert.equal(keyCount.count, 0);
});

test("auth readiness bounds a hanging database probe", async (t) => {
  const harness = await createHarness({
    hangReadinessDatabase: true,
    readinessTimeoutMs: 10,
  });
  t.after(() => harness.database.close());
  const startedAt = Date.now();

  const result = await harness.get("/health/ready");

  assert.equal(result.response.status, 503);
  assert.ok(Date.now() - startedAt < 500);
});

test("auth service logs the response correlation ID and failure outcome consistently", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.database.close());
  const entries: Array<Record<string, unknown>> = [];
  const originalInfo = console.info;
  const originalError = console.error;
  console.info = (value?: unknown) => {
    if (typeof value === "string" && value.startsWith("{")) entries.push(JSON.parse(value));
  };
  console.error = (value?: unknown) => {
    if (typeof value === "string" && value.startsWith("{")) entries.push(JSON.parse(value));
  };
  t.after(() => {
    console.info = originalInfo;
    console.error = originalError;
  });

  const response = await harness.post("/api/auth/buyer/register", {});
  const correlation = response.response.headers.get("x-correlation-id");
  const entry = entries.at(-1);

  assert.equal(response.response.status, 422);
  assert.ok(correlation);
  assert.equal(entry?.request_id, correlation);
  assert.equal(entry?.correlation_id, correlation);
  assert.equal(entry?.outcome, "failure");
});

test("auth service preserves X-Correlation-ID when provided by client", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.database.close());
  const customId = "corr-a1b2c3d4";
  const response = await harness.postWithHeaders(
    "/api/auth/request-password-reset",
    { email: "missing@example.test" },
    undefined,
    new Headers({ "x-correlation-id": customId }),
  );
  assert.equal(response.response.status, 200);
  assert.equal(response.response.headers.get("x-correlation-id"), customId);
  assert.equal(response.response.headers.get("x-request-id"), customId);
});

test("registration delivers one identical OTP to SMS and email without verifying email", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.database.close());

  const registration = await harness.register("+94771234568", "buyer@example.com");
  assert.equal(registration.response.status, 201);
  assert.equal(harness.smsDeliveries.length, 1);
  assert.equal(harness.emailOtpDeliveries.length, 1);
  assert.equal(harness.emailOtpDeliveries[0].code, harness.smsDeliveries[0].code);
  assert.equal(harness.verificationLinks.length, 0);

  const verification = await harness.post("/api/auth/phone-number/verify", {
    phoneNumber: "+94771234568",
    code: harness.emailOtpDeliveries[0].code,
  });
  assert.equal(verification.response.status, 200);
  assert.equal(harness.verificationLinks.length, 1);
  const user = harness.database
    .prepare("SELECT email_verified, phone_number_verified FROM auth_users WHERE phone_number = ?")
    .get("+94771234568") as { email_verified: number; phone_number_verified: number };
  assert.equal(Boolean(user.phone_number_verified), true);
  assert.equal(Boolean(user.email_verified), false);
});

test("explicit internal verify-email action marks the linked email verified", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.database.close());

  const registration = await harness.register("+94771234570", "approved-buyer@example.com");
  assert.equal(registration.response.status, 201);
  const phoneVerification = await harness.post("/api/auth/phone-number/verify", {
    phoneNumber: "+94771234570",
    code: harness.smsDeliveries[0].code,
  });
  assert.equal(phoneVerification.response.status, 200);
  const authUser = harness.database
    .prepare("SELECT id, email_verified FROM auth_users WHERE email = ?")
    .get("approved-buyer@example.com") as { id: string; email_verified: number };
  assert.equal(Boolean(authUser.email_verified), false);

  const approval = await harness.postWithHeaders(
    `/internal/auth/users/${authUser.id}/verify-email`,
    {},
    undefined,
    new Headers({ "x-internal-auth-admin-token": "admin-token" }),
  );

  assert.equal(approval.response.status, 200);
  const verified = harness.database
    .prepare("SELECT email_verified FROM auth_users WHERE id = ?")
    .get(authUser.id) as { email_verified: number };
  assert.equal(Boolean(verified.email_verified), true);
  assert.ok(harness.auditEvents.includes("email_verified_by_admin"));
});

test("registration and resend require SMS while optional email remains supplemental", async (t) => {
  const smsFailure = await createHarness({ failSms: true });
  t.after(() => smsFailure.database.close());
  const rejectedRegistration = await smsFailure.register(
    "+94771234569",
    "sms-fallback@example.com",
  );
  assert.equal(rejectedRegistration.response.status, 503);
  assert.equal(requireJsonObject(rejectedRegistration.payload).error, "OTP_DELIVERY_UNAVAILABLE");
  assert.equal(smsFailure.emailOtpDeliveries.length, 1);
  assert.equal(
    (
      smsFailure.database.prepare("SELECT count(*) AS count FROM auth_users").get() as {
        count: number;
      }
    ).count,
    0,
  );

  const emailFailure = await createHarness({ failEmailOtp: true });
  t.after(() => emailFailure.database.close());
  assert.equal(
    (await emailFailure.register("+94771234570", "email-fallback@example.com")).response.status,
    201,
  );
  assert.equal(emailFailure.smsDeliveries.length, 1);

  emailFailure.setFailEmailOtp(false);
  const resend = await emailFailure.post("/api/auth/phone-number/send-otp", {
    phoneNumber: "+94771234570",
  });
  assert.equal(resend.response.status, 200);
  assert.equal(
    emailFailure.smsDeliveries.at(-1)?.code,
    emailFailure.emailOtpDeliveries.at(-1)?.code,
  );

  emailFailure.setFailSms(true);
  const rejectedResend = await emailFailure.post("/api/auth/phone-number/send-otp", {
    phoneNumber: "+94771234570",
  });
  assert.equal(rejectedResend.response.status, 503);

  const linkFailure = await createHarness({ failVerificationMail: true });
  t.after(() => linkFailure.database.close());
  assert.equal(
    (await linkFailure.register("+94771234578", "link-failure@example.com")).response.status,
    201,
  );
  assert.equal(linkFailure.emailOtpDeliveries.length, 1);
  const linkFailureVerification = await linkFailure.post("/api/auth/phone-number/verify", {
    phoneNumber: "+94771234578",
    code: linkFailure.smsDeliveries[0].code,
  });
  assert.equal(linkFailureVerification.response.status, 200);
});

test("total delivery failure rolls back only the new identity and permits retry", async (t) => {
  const harness = await createHarness({ failSms: true, failEmailOtp: true });
  t.after(() => harness.database.close());

  const failed = await harness.register("+94771234571", "retry@example.com");
  assert.equal(failed.response.status, 503);
  assert.equal(requireJsonObject(failed.payload).error, "OTP_DELIVERY_UNAVAILABLE");
  for (const table of ["auth_users", "auth_accounts", "auth_verifications"]) {
    const count = harness.database.prepare(`SELECT count(*) AS count FROM ${table}`).get() as {
      count: number;
    };
    assert.equal(count.count, 0, `${table} should be rolled back`);
  }
  assert.ok(harness.auditEvents.includes("buyer_phone_registration_rolled_back"));

  harness.setFailSms(false);
  const retried = await harness.register("+94771234571", "retry@example.com");
  assert.equal(retried.response.status, 201);
  const verification = await harness.post("/api/auth/phone-number/verify", {
    phoneNumber: "+94771234571",
    code: harness.smsDeliveries.at(-1)!.code,
  });
  assert.equal(verification.response.status, 200);
  assert.equal(
    (
      harness.database.prepare("SELECT count(*) AS count FROM auth_users").get() as {
        count: number;
      }
    ).count,
    1,
  );
  const duplicate = await harness.register("+94771234571", "retry@example.com");
  assert.equal(duplicate.response.status, 409);
  assert.equal(
    (
      harness.database.prepare("SELECT count(*) AS count FROM auth_users").get() as {
        count: number;
      }
    ).count,
    1,
  );
});

test("buyer verification email template includes the code, expiry, and separate-link notice", () => {
  const rendered = renderTemplate("buyer-verification-otp", "buyer@example.com", {
    code: "123456",
  });
  assert.match(rendered.text, /123456/);
  assert.match(rendered.subject, /: 123456$/);
  assert.match(rendered.text, /5 minutes/i);
  assert.match(rendered.text, /separate email verification link/i);
});

test("OTP expiry and attempt limits are enforced by the real phone plugin", async (t) => {
  const expiredHarness = await createHarness();
  t.after(() => expiredHarness.database.close());
  await expiredHarness.register("+94771234572");
  const expiredCode = expiredHarness.smsDeliveries[0].code;
  expiredHarness.database
    .prepare("UPDATE auth_verifications SET expires_at = 0 WHERE identifier = ?")
    .run("phone-number-otp-+94771234572");
  const expired = await expiredHarness.post("/api/auth/phone-number/verify", {
    phoneNumber: "+94771234572",
    code: expiredCode,
  });
  assert.equal(expired.response.status, 400);
  assert.equal(requireJsonObject(expired.payload).code, "OTP_EXPIRED");

  const attemptsHarness = await createHarness();
  t.after(() => attemptsHarness.database.close());
  await attemptsHarness.register("+94771234573");
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const invalid = await attemptsHarness.post("/api/auth/phone-number/verify", {
      phoneNumber: "+94771234573",
      code: "000000",
    });
    assert.equal(invalid.response.status, 400);
  }
  const exhausted = await attemptsHarness.post("/api/auth/phone-number/verify", {
    phoneNumber: "+94771234573",
    code: attemptsHarness.smsDeliveries[0].code,
  });
  assert.equal(exhausted.response.status, 403);
  assert.equal(requireJsonObject(exhausted.payload).code, "TOO_MANY_ATTEMPTS");
});

test("route throttling limits repeated OTP requests", async (t) => {
  const harness = await createHarness({ rateLimitMax: 2 });
  t.after(() => harness.database.close());
  await harness.register("+94771234574");

  for (let request = 0; request < 10; request += 1) {
    const allowed = await harness.post(
      "/api/auth/phone-number/send-otp",
      { phoneNumber: "+94771234574" },
      undefined,
      "192.0.2.44",
    );
    assert.equal(allowed.response.status, 200);
  }
  const throttled = await harness.post(
    "/api/auth/phone-number/send-otp",
    { phoneNumber: "+94771234574" },
    undefined,
    "192.0.2.44",
  );
  assert.equal(throttled.response.status, 429);
});

test("phone password recovery is SMS-only, resets credentials, and revokes sessions", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.database.close());
  await harness.register("+94771234575", "reset@example.com");
  const verification = await harness.post("/api/auth/phone-number/verify", {
    phoneNumber: "+94771234575",
    code: harness.smsDeliveries[0].code,
  });
  const sessionCookie = verification.cookie;
  assert.ok(sessionCookie);
  assert.ok((await harness.get("/api/auth/get-session", sessionCookie)).payload?.user);

  const emailCountBeforeReset = harness.emailOtpDeliveries.length;
  const resetRequest = await harness.post("/api/auth/phone-number/request-password-reset", {
    phoneNumber: "+94771234575",
  });
  assert.equal(resetRequest.response.status, 200);
  assert.equal(harness.emailOtpDeliveries.length, emailCountBeforeReset);
  const resetDelivery = harness.smsDeliveries.at(-1);
  assert.equal(resetDelivery?.purpose, "password-reset");

  const reset = await harness.post("/api/auth/phone-number/reset-password", {
    phoneNumber: "+94771234575",
    otp: resetDelivery?.code,
    newPassword: "ChangedPassword12!",
  });
  assert.equal(reset.response.status, 200);
  assert.equal((await harness.get("/api/auth/get-session", sessionCookie)).payload, null);
  assert.equal(
    (
      await harness.post(
        "/api/auth/sign-in/phone-number",
        {
          phoneNumber: "+94771234575",
          password: "StrongPassword12!",
        },
        undefined,
        "192.0.2.75",
      )
    ).response.status,
    401,
  );
  assert.equal(
    (
      await harness.post(
        "/api/auth/sign-in/phone-number",
        {
          phoneNumber: "+94771234575",
          password: "ChangedPassword12!",
        },
        undefined,
        "192.0.2.76",
      )
    ).response.status,
    200,
  );
});

test("verified admin email recovery resets credentials and revokes existing sessions", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.database.close());
  const email = "admin@example.com";
  const originalPassword = "OriginalPassword12!";
  const replacementPassword = "ReplacedPwd12!";
  const callbackUrl = "http://localhost:5174/reset-password";
  const missingEmailReset = await harness.post(
    "/api/auth/request-password-reset",
    {
      email: "missing@example.test",
      redirectTo: callbackUrl,
    },
    undefined,
    "192.0.2.101",
  );
  assert.equal(missingEmailReset.response.status, 200);

  const registration = await harness.post("/api/auth/sign-up/email", {
    name: "Administrator",
    email,
    password: originalPassword,
  });
  assert.equal(registration.response.status, 200);

  const unverifiedRequest = await harness.post("/api/auth/request-password-reset", {
    email,
    redirectTo: callbackUrl,
  });
  assert.equal(unverifiedRequest.response.status, 200);
  assert.deepEqual(unverifiedRequest.payload, missingEmailReset.payload);
  assert.equal(harness.passwordResetDeliveries.length, 0);

  harness.database.prepare("UPDATE auth_users SET email_verified = 1 WHERE email = ?").run(email);
  const existingSession = await harness.post("/api/auth/sign-in/email", {
    email,
    password: originalPassword,
  });
  assert.equal(existingSession.response.status, 200);
  assert.ok(existingSession.cookie);
  const unknownEmailSignIn = await harness.post(
    "/api/auth/sign-in/email",
    {
      email: "missing@example.test",
      password: originalPassword,
    },
    undefined,
    "192.0.2.102",
  );
  const incorrectPasswordSignIn = await harness.post(
    "/api/auth/sign-in/email",
    {
      email,
      password: "IncorrectPassword12!",
    },
    undefined,
    "192.0.2.103",
  );
  assert.equal(unknownEmailSignIn.response.status, 401);
  assert.equal(incorrectPasswordSignIn.response.status, 401);
  assert.deepEqual(unknownEmailSignIn.payload, incorrectPasswordSignIn.payload);

  const resetRequest = await harness.post("/api/auth/request-password-reset", {
    email: email.toUpperCase(),
    redirectTo: callbackUrl,
  });
  assert.equal(resetRequest.response.status, 200);
  assert.deepEqual(resetRequest.payload, missingEmailReset.payload);
  assert.equal(harness.passwordResetDeliveries.length, 1);
  const resetDelivery = harness.passwordResetDeliveries[0];
  assert.equal(resetDelivery.email, email);
  const resetUrl = new URL(resetDelivery.url);
  assert.equal(resetUrl.searchParams.get("callbackURL"), callbackUrl);
  const resetToken = resetUrl.pathname.split("/").at(-1);
  assert.ok(resetToken);

  const reset = await harness.post("/api/auth/reset-password", {
    newPassword: replacementPassword,
    token: resetToken,
  });
  assert.equal(reset.response.status, 200);
  assert.deepEqual(harness.passwordChangedRecipients, [email]);
  assert.equal((await harness.get("/api/auth/get-session", existingSession.cookie)).payload, null);
  assert.equal(
    (
      await harness.post(
        "/api/auth/sign-in/email",
        {
          email,
          password: originalPassword,
        },
        undefined,
        "192.0.2.85",
      )
    ).response.status,
    401,
  );
  assert.equal(
    (
      await harness.post(
        "/api/auth/sign-in/email",
        {
          email,
          password: replacementPassword,
        },
        undefined,
        "192.0.2.86",
      )
    ).response.status,
    200,
  );
});

test("OTP for a later phone change is not copied to the registered email", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.database.close());
  await harness.register("+94771234576", "change@example.com");
  const verification = await harness.post("/api/auth/phone-number/verify", {
    phoneNumber: "+94771234576",
    code: harness.smsDeliveries[0].code,
  });
  const emailCountBeforeChange = harness.emailOtpDeliveries.length;

  const sendChangeOtp = await harness.post(
    "/api/auth/phone-number/send-otp",
    { phoneNumber: "+94771234577" },
    verification.cookie,
  );
  assert.equal(sendChangeOtp.response.status, 200);
  assert.equal(harness.emailOtpDeliveries.length, emailCountBeforeChange);
  assert.equal(harness.smsDeliveries.at(-1)?.phoneNumber, "+94771234577");
});

test("a pending registration cannot change an authenticated buyer's phone-update identity", async (t) => {
  const harness = await createHarness({ portalRole: "buyer" });
  t.after(() => harness.database.close());

  await harness.register("+94771234578", "original@example.com");
  const existingVerification = await harness.post("/api/auth/phone-number/verify", {
    phoneNumber: "+94771234578",
    code: harness.smsDeliveries[0].code,
  });
  const existingUser = harness.database
    .prepare("SELECT id,name,email FROM auth_users WHERE phone_number = ?")
    .get("+94771234578") as { id: string; name: string; email: string };

  await harness.register("+94771234579", "unverified@example.com");
  const emailCountBeforeChange = harness.emailOtpDeliveries.length;
  const changeOtp = await harness.postWithHeaders(
    "/api/auth/phone-number/send-otp",
    { phoneNumber: "+94771234579" },
    existingVerification.cookie,
    new Headers({
      "content-type": "application/json",
      origin: "http://localhost:5173",
      "x-forwarded-for": "192.0.2.78",
    }),
  );
  assert.equal(changeOtp.response.status, 200);
  assert.equal(harness.emailOtpDeliveries.length, emailCountBeforeChange);

  const phoneChange = await harness.post(
    "/api/auth/phone-number/verify",
    {
      phoneNumber: "+94771234579",
      code: harness.smsDeliveries.at(-1)?.code,
      updatePhoneNumber: true,
    },
    existingVerification.cookie,
  );
  assert.equal(phoneChange.response.status, 200);
  const updatedUser = harness.database
    .prepare("SELECT id,name,email,phone_number FROM auth_users WHERE id = ?")
    .get(existingUser.id) as { id: string; name: string; email: string; phone_number: string };
  assert.equal(updatedUser.id, existingUser.id);
  assert.equal(updatedUser.name, existingUser.name);
  assert.equal(updatedUser.email, existingUser.email);
  assert.equal(updatedUser.phone_number, "+94771234579");
});

test("Super Admin OTP uses the server security mailbox instead of the signed-in email", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.database.close());
  const signedInEmail = "operator@example.com";
  const password = "StrongPassword12!";

  const registration = await harness.post("/api/auth/sign-up/email", {
    name: "Super Administrator",
    email: signedInEmail,
    password,
  });
  assert.equal(registration.response.status, 200);
  harness.database
    .prepare("UPDATE auth_users SET email_verified = 1 WHERE email = ?")
    .run(signedInEmail);

  const signIn = await harness.post("/api/auth/sign-in/email", {
    email: signedInEmail,
    password,
  });
  assert.equal(signIn.response.status, 200);
  assert.ok(signIn.cookie);

  const request = await harness.post("/api/auth/super-admin/request-otp", {}, signIn.cookie);
  assert.equal(request.response.status, 200);
  assert.equal(requireJsonObject(request.payload).resendAfterSeconds, 60);
  const throttled = await harness.post("/api/auth/super-admin/request-otp", {}, signIn.cookie);
  assert.equal(throttled.response.status, 429);
  assert.ok(Number(throttled.response.headers.get("retry-after")) > 0);
  assert.equal(harness.mailCalls.at(-1)?.template, "super-admin-otp");
  assert.equal(harness.mailCalls.at(-1)?.to, "superadmin@example.com");
  assert.notEqual(harness.mailCalls.at(-1)?.to, signedInEmail);

  const mailData = asJsonObject(harness.mailCalls.at(-1)?.data);
  const verified = await harness.post(
    "/api/auth/super-admin/verify-otp",
    { code: mailData?.code },
    signIn.cookie,
  );
  assert.equal(verified.response.status, 200);
  const replay = await harness.post(
    "/api/auth/super-admin/verify-otp",
    { code: mailData?.code },
    signIn.cookie,
  );
  assert.equal(replay.response.status, 403);
});

test("Admin email OTP is purpose-bound and single-use", async (t) => {
  const harness = await createHarness({ portalRole: "admin" });
  t.after(() => harness.database.close());
  const email = "admin-otp@example.com";
  const password = "StrongPassword12!";

  const registration = await harness.post(
    "/api/auth/sign-up/email",
    {
      name: "Administrator",
      email,
      password,
    },
    undefined,
    "127.0.0.51",
  );
  assert.equal(registration.response.status, 200);
  harness.database.prepare("UPDATE auth_users SET email_verified = 1 WHERE email = ?").run(email);
  const signIn = await harness.post(
    "/api/auth/sign-in/email",
    { email, password },
    undefined,
    "127.0.0.51",
  );
  assert.equal(signIn.response.status, 200);

  const issued = await harness.post("/api/auth/admin/request-otp", {}, signIn.cookie);
  assert.equal(issued.response.status, 200);
  assert.equal(requireJsonObject(issued.payload).resendAfterSeconds, 60);
  const throttled = await harness.post("/api/auth/admin/request-otp", {}, signIn.cookie);
  assert.equal(throttled.response.status, 429);
  assert.ok(Number(throttled.response.headers.get("retry-after")) > 0);
  const mailData = asJsonObject(harness.mailCalls.at(-1)?.data);
  const code = mailData?.code;

  const crossPurpose = await harness.post(
    "/api/auth/super-admin/verify-otp",
    { code },
    signIn.cookie,
  );
  assert.equal(crossPurpose.response.status, 403);

  const wrongCode = code === "000000" ? "000001" : "000000";
  const wrongAttempt = await harness.post(
    "/api/auth/admin/verify-otp",
    { code: wrongCode },
    signIn.cookie,
  );
  assert.equal(wrongAttempt.response.status, 403);

  const concurrent = await Promise.all([
    harness.post("/api/auth/admin/verify-otp", { code }, signIn.cookie),
    harness.post("/api/auth/admin/verify-otp", { code }, signIn.cookie),
  ]);
  assert.deepEqual(concurrent.map((result) => result.response.status).sort(), [200, 403]);
});

test("pending Admin OTP delivery is throttled and a failed challenge is removed", async (t) => {
  let releaseFirstDelivery!: () => void;
  let notifyFirstDeliveryStarted!: () => void;
  const firstDeliveryStarted = new Promise<void>((resolve) => {
    notifyFirstDeliveryStarted = resolve;
  });
  const firstDeliveryGate = new Promise<void>((resolve) => {
    releaseFirstDelivery = resolve;
  });
  const harness = await createHarness({
    portalRole: "admin",
    adminOtpDelivery: async (deliveryNumber) => {
      if (deliveryNumber === 1) {
        notifyFirstDeliveryStarted();
        await firstDeliveryGate;
        throw new Error("MAIL_PROVIDER_FAILED");
      }
    },
  });
  t.after(() => harness.database.close());
  const email = "parallel-admin-otp@example.com";
  const password = "StrongPassword12!";
  const registration = await harness.post(
    "/api/auth/sign-up/email",
    { name: "Administrator", email, password },
    undefined,
    "127.0.0.53",
  );
  assert.equal(registration.response.status, 200);
  harness.database.prepare("UPDATE auth_users SET email_verified = 1 WHERE email = ?").run(email);
  const signIn = await harness.post(
    "/api/auth/sign-in/email",
    { email, password },
    undefined,
    "127.0.0.53",
  );
  assert.equal(signIn.response.status, 200);

  const failedDelivery = harness.post("/api/auth/admin/request-otp", {}, signIn.cookie);
  await firstDeliveryStarted;
  const throttledResend = await harness.post("/api/auth/admin/request-otp", {}, signIn.cookie);
  assert.equal(throttledResend.response.status, 429);
  assert.ok(Number(throttledResend.response.headers.get("retry-after")) > 0);
  const [failedChallenge] = harness.getOtpChallenges();
  assert.ok(failedChallenge);

  releaseFirstDelivery();
  const failedResponse = await failedDelivery;
  assert.equal(failedResponse.response.status, 503);
  assert.equal(requireJsonObject(failedResponse.payload).error, "OTP_DELIVERY_UNAVAILABLE");
  assert.deepEqual(harness.otpChallengeDeletions, [failedChallenge.id]);
  assert.deepEqual(harness.getOtpChallenges(), []);
});

test(
  "PostgreSQL Admin OTP verification serializes consumes and rolls back an unaudited elevation",
  { skip: !process.env.AUTH_OTP_TEST_DATABASE_URL },
  async () => {
    const connectionString = process.env.AUTH_OTP_TEST_DATABASE_URL;
    assert.ok(connectionString);
    const schema = `auth_otp_${randomUUID().replaceAll("-", "")}`;
    const setup = new Client({ connectionString });
    await setup.connect();
    try {
      await setup.query(`CREATE SCHEMA ${schema}`);
      await setup.query(`
        CREATE TABLE ${schema}.portal_users (
          auth_user_id text PRIMARY KEY,
          sessions_valid_after timestamptz,
          password_change_required boolean DEFAULT false,
          id bigint GENERATED ALWAYS AS IDENTITY,
          role text NOT NULL,
          status text NOT NULL,
          contact_name text,
          email text,
          phone text
        );
        CREATE TABLE ${schema}.auth_sessions (
          id text PRIMARY KEY,
          user_id text NOT NULL,
          expires_at timestamptz NOT NULL,
          created_at timestamptz DEFAULT NOW(),
          "mfaVerifiedAt" timestamptz,
          "superAdminVerifiedAt" timestamptz
        );
        CREATE TABLE ${schema}.auth_super_admin_challenges (
          id varchar(64) PRIMARY KEY,
          user_id varchar(64) NOT NULL,
          session_id varchar(64) NOT NULL,
          code_hash varchar(128) NOT NULL,
          expires_at timestamptz NOT NULL,
          attempts integer NOT NULL DEFAULT 0,
          last_sent_at timestamptz NOT NULL DEFAULT NOW(),
          consumed_at timestamptz,
          created_at timestamptz NOT NULL DEFAULT NOW()
        );
        CREATE TABLE ${schema}.auth_audit_logs (
          auth_user_id text,
          event_type text NOT NULL,
          outcome text NOT NULL,
          metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
          created_at timestamptz NOT NULL DEFAULT NOW()
        );
      `);
    } catch (error) {
      await setup.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`).catch(() => undefined);
      throw error;
    } finally {
      await setup.end();
    }

    const pool = new Pool({
      connectionString,
      max: 4,
      options: `-c search_path=${schema}`,
    });
    try {
      await pool.query(
        "CREATE FUNCTION access_effective_permissions(bigint) RETURNS text[] LANGUAGE sql AS $$ SELECT ARRAY[]::text[] $$",
      );
      const userId = randomUUID();
      const sessionId = randomUUID();
      const email = "otp-admin@example.test";
      const deliveredCodes: string[] = [];
      await pool.query(
        "INSERT INTO portal_users (auth_user_id, role, status, contact_name, email) VALUES ($1, 'admin', 'active', 'OTP Admin', $2)",
        [userId, email],
      );
      await pool.query(
        `INSERT INTO auth_sessions (id, user_id, expires_at)
         VALUES ($1, $2, NOW() + INTERVAL '1 hour')`,
        [sessionId, userId],
      );

      const database = {
        async connect() {
          return pool.connect();
        },
        async query<T = unknown>(sql: string, values: readonly unknown[] = []) {
          const result = await pool.query(sql, [...values] as never[]);
          return { rows: result.rows as T[], rowCount: result.rowCount };
        },
      };
      const auth = {
        api: {
          async getSession() {
            return {
              session: { id: sessionId },
              user: { id: userId, email, name: "OTP Admin", emailVerified: true },
            };
          },
        },
      } as unknown as AuthService;
      const app = createAuthApp({
        auth,
        database,
        config: {
          environment: "test",
          port: 3000,
          databaseUrl: connectionString,
          secret: "isolated-postgres-otp-test-secret-32-chars",
          baseUrl: "http://localhost:3000",
          baseDomain: "localhost",
          buyerBaseUrl: "http://localhost:5173",
          adminBaseUrl: "http://localhost:5174",
          superAdminBaseUrl: "http://localhost:5175",
          jwtIssuer: "integration-test",
          jwtAudience: "integration-test",
          internalMailToken: "mail-token",
          internalAuthAdminToken: "admin-token",
          sms: { provider: "test" },
          trustedProxies: [],
          smtp: { host: "", port: 0, user: "", password: "", from: "", displayName: "" },
          trustedOrigins: ["http://localhost:5174"],
          secureCookies: false,
          superAdminOtpEmail: "security@example.test",
        } as Parameters<typeof createAuthApp>[0]["config"],
        sendTemplateMail: async (template, _to, data) => {
          const payload = asJsonObject(data);
          if (template === "admin-otp" && typeof payload?.code === "string") {
            deliveredCodes.push(payload.code);
          }
        },
        smsGateway: {
          available: false,
          async sendOtp() {},
          async sendMessage() {},
        },
      });

      async function post(path: string, body: Record<string, unknown> = {}) {
        return app.request(`http://localhost:3000${path}`, {
          method: "POST",
          headers: {
            origin: "http://localhost:5174",
            "content-type": "application/json",
          },
          body: JSON.stringify(body),
        });
      }

      async function issueOtp() {
        await pool.query(
          "UPDATE auth_super_admin_challenges SET created_at = NOW() - INTERVAL '1 hour', last_sent_at = NOW() - INTERVAL '2 minutes'",
        );
        const previousCodeCount = deliveredCodes.length;
        const response = await post("/api/auth/admin/request-otp");
        assert.equal(response.status, 200, await response.clone().text());
        assert.equal(deliveredCodes.length, previousCodeCount + 1);
        const challenge = await pool.query<{ id: string }>(
          "SELECT id FROM auth_super_admin_challenges ORDER BY created_at DESC LIMIT 1",
        );
        assert.ok(challenge.rows[0]);
        return { id: challenge.rows[0].id, code: deliveredCodes.at(-1)! };
      }

      const first = await issueOtp();
      const crossPurpose = await post("/api/auth/super-admin/verify-otp", { code: first.code });
      assert.equal(crossPurpose.status, 403);

      // POLICY_LOCK serializes the competing requests on dedicated clients.
      const correctRacers = await Promise.all([
        post("/api/auth/admin/verify-otp", { code: first.code }),
        post("/api/auth/admin/verify-otp", { code: first.code }),
      ]);
      assert.deepEqual(correctRacers.map((response) => response.status).sort(), [200, 403]);
      const consumed = await pool.query<{
        attempts: number;
        is_consumed: boolean;
        verification_recorded: boolean;
        success_audits: string;
      }>(
        `SELECT challenge.attempts,
                challenge.consumed_at IS NOT NULL AS is_consumed,
                session."mfaVerifiedAt" IS NOT NULL AS verification_recorded,
                (SELECT count(*)::text FROM auth_audit_logs
                 WHERE event_type = 'admin_email_otp_verified' AND outcome = 'success') AS success_audits
         FROM auth_super_admin_challenges AS challenge
         JOIN auth_sessions AS session ON session.id = challenge.session_id
         WHERE challenge.id = $1`,
        [first.id],
      );
      assert.deepEqual(consumed.rows[0], {
        attempts: 0,
        is_consumed: true,
        verification_recorded: true,
        success_audits: "1",
      });

      const second = await issueOtp();
      const wrongCodes = [
        second.code === "000000" ? "000001" : "000000",
        second.code === "999999" ? "999998" : "999999",
      ];
      assert.notEqual(wrongCodes[0], second.code);
      assert.notEqual(wrongCodes[1], second.code);
      // POLICY_LOCK serializes the competing requests on dedicated clients.
      const wrongRacers = await Promise.all(
        wrongCodes.map((code) => post("/api/auth/admin/verify-otp", { code })),
      );
      assert.deepEqual(
        wrongRacers.map((response) => response.status),
        [403, 403],
      );
      const wrongAttempts = await pool.query<{ attempts: number; is_consumed: boolean }>(
        `SELECT attempts, consumed_at IS NOT NULL AS is_consumed
         FROM auth_super_admin_challenges WHERE id = $1`,
        [second.id],
      );
      assert.deepEqual(wrongAttempts.rows[0], { attempts: 2, is_consumed: false });
      assert.equal((await post("/api/auth/admin/verify-otp", { code: second.code })).status, 200);

      const demoted = await issueOtp();
      await pool.query("UPDATE portal_users SET role = 'buyer' WHERE auth_user_id = $1", [userId]);
      assert.equal((await post("/api/auth/admin/verify-otp", { code: demoted.code })).status, 403);
      const demotedChallenge = await pool.query<{ is_consumed: boolean }>(
        "SELECT consumed_at IS NOT NULL AS is_consumed FROM auth_super_admin_challenges WHERE id = $1",
        [demoted.id],
      );
      assert.deepEqual(demotedChallenge.rows[0], { is_consumed: false });

      await pool.query("UPDATE portal_users SET role = 'admin' WHERE auth_user_id = $1", [userId]);
      await pool.query('UPDATE auth_sessions SET "mfaVerifiedAt" = NULL WHERE id = $1', [
        sessionId,
      ]);
      const unaudited = await issueOtp();
      await pool.query(
        `ALTER TABLE auth_audit_logs ADD CONSTRAINT reject_otp_success_audit
         CHECK (event_type <> 'admin_email_otp_verified') NOT VALID`,
      );
      assert.equal(
        (await post("/api/auth/admin/verify-otp", { code: unaudited.code })).status,
        500,
      );
      const rollback = await pool.query<{
        is_consumed: boolean;
        verification_recorded: boolean;
      }>(
        `SELECT challenge.consumed_at IS NOT NULL AS is_consumed,
                session."mfaVerifiedAt" IS NOT NULL AS verification_recorded
         FROM auth_super_admin_challenges AS challenge
         JOIN auth_sessions AS session ON session.id = challenge.session_id
         WHERE challenge.id = $1`,
        [unaudited.id],
      );
      assert.deepEqual(rollback.rows[0], {
        is_consumed: false,
        verification_recorded: false,
      });
    } finally {
      await pool.end();
      const cleanup = new Client({ connectionString });
      await cleanup.connect();
      try {
        await cleanup.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      } finally {
        await cleanup.end();
      }
    }
  },
);

test("Super Admin OTP cannot authorize a session after its portal role is demoted", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.database.close());
  const email = "demoted-super-admin@example.com";
  const password = "StrongPassword12!";
  const registration = await harness.post(
    "/api/auth/sign-up/email",
    {
      name: "Super Administrator",
      email,
      password,
    },
    undefined,
    "127.0.0.52",
  );
  assert.equal(registration.response.status, 200);
  harness.database.prepare("UPDATE auth_users SET email_verified = 1 WHERE email = ?").run(email);
  const signIn = await harness.post(
    "/api/auth/sign-in/email",
    { email, password },
    undefined,
    "127.0.0.52",
  );
  assert.equal(signIn.response.status, 200);
  const issued = await harness.post("/api/auth/super-admin/request-otp", {}, signIn.cookie);
  assert.equal(issued.response.status, 200);

  const code = asJsonObject(harness.mailCalls.at(-1)?.data)?.code;
  harness.setPortalRole("buyer");
  const verify = await harness.post("/api/auth/super-admin/verify-otp", { code }, signIn.cookie);
  assert.equal(verify.response.status, 403);
  assert.equal(harness.otpSuccessEvents.includes("super_admin_otp_verified"), false);
});

test("Super Admin JWT keeps the verified session elevated for seven days", () => {
  const verifiedAt = new Date("2026-08-12T10:00:00.000Z");
  const payload = buildJwtPayload(
    {
      user: { email: "superadmin@example.com" },
      session: { superAdminVerifiedAt: verifiedAt },
    },
    verifiedAt.getTime() + 7 * 24 * 60 * 60 * 1000 - 1,
  );
  assert.equal(payload.super_admin_elevated, true);
  assert.equal(payload.super_admin_elevated_at, Math.floor(verifiedAt.getTime() / 1000));
  assert.equal(
    payload.super_admin_elevated_until,
    Math.floor((verifiedAt.getTime() + 7 * 24 * 60 * 60 * 1000) / 1000),
  );

  const expired = buildJwtPayload(
    {
      user: { email: "superadmin@example.com" },
      session: { superAdminVerifiedAt: verifiedAt },
    },
    verifiedAt.getTime() + 7 * 24 * 60 * 60 * 1000 + 1,
  );
  assert.equal(expired.super_admin_elevated, false);

  const malformed = buildJwtPayload({
    user: { email: "superadmin@example.com" },
    session: { mfaVerifiedAt: "not-a-timestamp", superAdminVerifiedAt: "not-a-timestamp" },
  });
  assert.equal(malformed.mfa, false);
  assert.equal(malformed.super_admin_elevated, false);
});

test("support bearers cannot call auth account-security endpoints", async (t) => {
  const harness = await createHarness();
  t.after(() => harness.database.close());
  const response = await harness.postWithHeaders(
    "/api/auth/buyer/register",
    {},
    undefined,
    new Headers({ Authorization: "Bearer malformed-support-token" }),
  );
  assert.equal(response.response.status, 403);
  assert.equal(response.payload?.error, "SUPPORT_AUTH_ACTION_UNAVAILABLE");
});

test("staff provisioning rejects the legacy actor-ID-only assertion", async (t) => {
  const h = await createHarness();
  t.after(() => h.database.close());
  const result = await h.postWithHeaders(
    "/internal/auth/catalog-staff",
    { name: "Staff", email: "staff@example.test", password: "TemporaryPass12!", actorId: 1 },
    undefined,
    new Headers({ "x-internal-auth-admin-token": "admin-token" }),
  );
  assert.equal(result.response.status, 422);
  assert.equal(h.mailCalls.length, 0);
});

test("staff password setup verifies current credentials, rejects reuse and persists the new password", async (t) => {
  const h = await createHarness({ catalogStaffSetup: true });
  t.after(() => h.database.close());
  const email = "setup@example.test",
    password = "StrongPassword12!",
    newPassword = "OwnPassword12!";
  await h.post(
    "/api/auth/sign-up/email",
    { name: "Staff", email, password },
    undefined,
    "127.0.0.91",
  );
  h.database.prepare("UPDATE auth_users SET email_verified=1 WHERE email=?").run(email);
  const login = await h.post(
    "/api/auth/sign-in/email",
    { email, password },
    undefined,
    "127.0.0.92",
  );
  assert.equal(login.response.status, 200);
  const endpoint = "/api/auth/catalog-staff/complete-password";
  assert.equal(
    (await h.post(endpoint, { currentPassword: password, newPassword })).response.status,
    401,
  );
  assert.equal(
    (await h.post(endpoint, { currentPassword: password, newPassword: password }, login.cookie))
      .response.status,
    422,
  );
  assert.equal(
    (await h.post(endpoint, { currentPassword: "WrongPassword12!", newPassword }, login.cookie))
      .response.status,
    422,
  );
  assert.equal(
    (await h.post(endpoint, { currentPassword: password, newPassword }, login.cookie)).response
      .status,
    200,
  );
  assert.equal(
    (await h.post(endpoint, { currentPassword: newPassword, newPassword: password }, login.cookie))
      .response.status,
    403,
  );
  assert.equal(
    (await h.post("/api/auth/sign-in/email", { email, password }, undefined, "127.0.0.98")).response
      .status,
    401,
  );
  assert.equal(
    (
      await h.post(
        "/api/auth/sign-in/email",
        { email, password: newPassword },
        undefined,
        "127.0.0.99",
      )
    ).response.status,
    200,
  );
});
