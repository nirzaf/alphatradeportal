import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { Client } from "pg";
import type { AuthService } from "../src/auth-factory.js";
import { createSupportSessionRoutes, matchesPortalOrigin } from "../src/support-sessions.js";

type Rows = {
  query: <T = unknown>(sql: string, values?: readonly unknown[]) => Promise<{ rows: T[] }>;
};
const input = {
  targetUserId: 2,
  portal: "buyer",
};

function harness(database: Rows) {
  let authenticated = true;
  let sessionId = "operator-session";
  let payload: Record<string, unknown> = {};
  const auth = {
    api: {
      getSession: async () =>
        authenticated ? { session: { id: sessionId }, user: { id: "operator" } } : null,
      signJWT: async ({ body }: { body: { payload: Record<string, unknown> } }) => {
        payload = body.payload;
        return { token: "test-signed-token" };
      },
      verifyJWT: async ({ body }: { body: { token: string } }) => ({
        payload: body.token === "test-signed-token" ? payload : null,
      }),
    },
  } as unknown as AuthService;
  const app = createSupportSessionRoutes({
    auth,
    database,
    buyerBaseUrl: "http://localhost:5173",
    adminBaseUrl: "http://localhost:5174",
    superAdminBaseUrl: "http://localhost:5175",
  });
  return {
    app,
    get payload() {
      return payload;
    },
    anonymous() {
      authenticated = false;
    },
    changeSession() {
      sessionId = "different-session";
    },
    post: (path: string, body = {}, origin = "http://127.0.0.1:5175", token?: string) =>
      app.request(`http://localhost/${path}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          origin,
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      }),
  };
}
function queuedDatabase(rows: unknown[][]): Rows {
  return {
    async query<T>() {
      assert.ok(rows.length, "Unexpected SQL query");
      return { rows: rows.shift() as T[] };
    },
  };
}

test("support start denies untrusted origins, missing login, stale elevation and missing targets", async () => {
  const h = harness(queuedDatabase([[], [{ id: 1, expires: 9999999999 }], []]));
  assert.equal((await h.post("start", input, "https://evil.test")).status, 403);
  assert.equal((await h.post("start", input)).status, 403);
  assert.equal((await h.post("start", input)).status, 404);
  h.anonymous();
  assert.equal((await h.post("start", input)).status, 401);
});

test("support start requires a concrete user, permitted role and valid optional reason", async () => {
  const h = harness(queuedDatabase([]));
  for (const invalid of [
    { targetUserId: 0 },
    { portal: "super_admin" },
    { targetRole: "admin" },
    { targetRole: "catalog_staff", portal: "buyer" },
    { targetRole: "super_admin", portal: "admin" },
    { reason: "short" },
    { reason: null },
    { reason: 123 },
    { reason: "x".repeat(501) },
  ])
    assert.equal((await h.post("start", { ...input, ...invalid })).status, 422);
});

test("portal origins cannot be swapped or weakened by lookalike hosts", () => {
  assert.equal(matchesPortalOrigin("http://127.0.0.1:5175", "http://localhost:5175"), true);
  for (const origin of [
    "http://127.0.0.1:5174",
    "http://localhost.evil.test:5175",
    "https://evil.test",
    "not-a-url",
    undefined,
  ])
    assert.equal(matchesPortalOrigin(origin, "http://localhost:5175"), false);
  assert.equal(
    matchesPortalOrigin("http://localhost:5175", "https://superadmin.example.test"),
    false,
  );
});

test("support start needs no typed confirmation and records an automatic or supplied audit reason", async () => {
  for (const reason of [undefined, "  Reproduce reported order issue  "]) {
    const rows = queuedDatabase([
      [{ id: 1, expires: 9999999999 }],
      [{ id: 2, auth_user_id: "buyer", role: "buyer" }],
      [{ id: "grant-id" }],
    ]);
    const calls: (readonly unknown[] | undefined)[] = [];
    const h = harness({
      async query<T>(sql: string, values?: readonly unknown[]) {
        calls.push(values);
        return rows.query<T>(sql, values);
      },
    });
    const response = await h.post("start", { ...input, reason });
    assert.equal(response.status, 200);
    const expected = reason?.trim() ?? "Super Admin support access";
    const grant = JSON.parse(String(calls[2]?.[2]));
    const audit = JSON.parse(String(calls[2]?.[8]));
    assert.equal(grant.reason, expected);
    assert.equal(audit.reason, expected);
    assert.equal(grant.actor_id, 1);
    assert.equal(grant.target_id, 2);
    assert.ok(grant.expires - Math.floor(Date.now() / 1000) <= 900);
  }
});

test("support routes issue, consume, and end a selected target without cookies", async () => {
  const h = harness(
    queuedDatabase([
      [{ id: "1", expires: 9999999999 }],
      [{ id: "2", auth_user_id: "target-buyer", role: "buyer" }],
      [{ id: "grant-id" }],
      [
        {
          id: "grant-id",
          value: JSON.stringify({
            actor_id: 1,
            actor_auth_id: "operator",
            actor_session_id: "operator-session",
            target_id: 2,
            target_auth_id: "target-buyer",
            role: "buyer",
            reason: "Super Admin support access",
            handoff_expires: 9999999999,
            expires: 9999999999,
          }),
        },
      ],
      [
        {
          email: "buyer@example.test",
          email_verified: true,
          phone_number: null,
          phone_number_verified: false,
        },
      ],
      [],
    ]),
  );
  const start = await h.post("start", input);
  assert.equal(start.status, 200);
  assert.equal((await start.json()).portal, "buyer");
  const exchange = await h.post(
    "exchange",
    { code: "a".repeat(43), portal: "buyer" },
    "http://127.0.0.1:5173",
  );
  assert.equal(exchange.status, 200);
  assert.equal((await exchange.json()).token, "test-signed-token");
  const end = await h.post("end", {}, "http://127.0.0.1:5173", "test-signed-token");
  assert.equal(end.status, 200);
});

test("Catalog Staff support maps the target role to Admin without forging a staff session", async () => {
  const grant = {
    actor_id: 1,
    actor_auth_id: "operator",
    actor_session_id: "operator-session",
    target_id: 8,
    target_auth_id: "target-staff",
    role: "catalog_staff",
    reason: "Reproduce catalog access",
    handoff_expires: 9999999999,
    expires: 9999999999,
  };
  const sqlCalls: { sql: string; values?: readonly unknown[] }[] = [];
  const queued = queuedDatabase([
    [{ id: 1, expires: 9999999999 }],
    [{ id: 8, auth_user_id: "target-staff", role: "catalog_staff" }],
    [{ id: "grant-id" }],
    [{ id: "grant-id", value: JSON.stringify(grant) }],
    [
      {
        email: "catalog-staff@example.test",
        email_verified: true,
        phone_number: null,
        phone_number_verified: false,
      },
    ],
  ]);
  const h = harness({
    async query<T>(sql: string, values?: readonly unknown[]) {
      sqlCalls.push({ sql, values });
      return queued.query<T>(sql, values);
    },
  });

  const start = await h.post("start", {
    targetUserId: 8,
    portal: "admin",
    targetRole: "catalog_staff",
  });
  assert.equal(start.status, 200);
  const handoff = await start.json();
  assert.equal(handoff.portal, "admin");
  assert.equal(sqlCalls[1].values?.[1], "catalog_staff");
  assert.equal(
    (
      await (
        await h.post("start", { ...input, portal: "buyer", targetRole: "catalog_staff" })
      ).json()
    ).error,
    "INVALID_SUPPORT_REQUEST",
  );
  const exchange = await h.post(
    "exchange",
    { code: handoff.code, portal: "admin" },
    "http://127.0.0.1:5174",
  );
  assert.equal(exchange.status, 200);
  assert.equal(h.payload.sub, "target-staff");
  assert.equal(h.payload.support_role, "catalog_staff");
  assert.equal(h.payload.mfa, true);
  assert.equal(h.payload.super_admin_elevated, false);
  assert.equal("session_id" in h.payload, false);
  assert.deepEqual(sqlCalls[3].values, [
    `support-handoff:${createHash("sha256").update(handoff.code).digest("hex")}`,
    "operator-session",
    "operator",
    "admin",
  ]);
  assert.match(sqlCalls[3].sql, /target\.role IN \('admin','catalog_staff'\)/);
});

test("support start reports rate limiting and unsafe numeric IDs", async () => {
  const rateLimited = harness(
    queuedDatabase([
      [{ id: "1", expires: 9999999999 }],
      [{ id: "2", auth_user_id: "target-buyer", role: "buyer" }],
      [],
    ]),
  );
  assert.equal((await rateLimited.post("start", input)).status, 429);
  const unsafe = harness(
    queuedDatabase([
      [{ id: Number.MAX_SAFE_INTEGER + 1, expires: 9999999999 }],
      [{ id: 2, auth_user_id: "target-buyer", role: "buyer" }],
    ]),
  );
  assert.equal((await unsafe.post("start", input)).status, 404);
});

test("handoff validation rejects wrong portal origins and malformed codes", async () => {
  const h = harness(queuedDatabase([]));
  assert.equal((await h.post("exchange", { code: "bad", portal: "buyer" })).status, 400);
  assert.equal((await h.post("exchange", { code: "a".repeat(43), portal: "buyer" })).status, 403);
  assert.equal((await h.post("end", {}, undefined, "invalid-token")).status, 401);
});

// Optional real PostgreSQL contract: all tables are TEMP and shadow the supplied
// database. This test never truncates, alters or reads its permanent user tables.
test(
  "PostgreSQL support grants are one-use, session-bound, audited and revocable",
  {
    skip: !process.env.SUPPORT_TEST_DATABASE_URL,
  },
  async (t) => {
    const db = new Client({ connectionString: process.env.SUPPORT_TEST_DATABASE_URL });
    await db.connect();
    t.after(() => db.end());
    await db.query(`
    CREATE TEMP TABLE portal_users (id bigint, auth_user_id text, role text, status text);
    CREATE TEMP TABLE auth_users (id text, email text, email_verified boolean, phone_number text, phone_number_verified boolean);
    CREATE TEMP TABLE auth_sessions (id text, user_id text, expires_at timestamptz, "superAdminVerifiedAt" timestamptz);
    CREATE TEMP TABLE auth_verifications (id text PRIMARY KEY, identifier text, value text, expires_at timestamptz, created_at timestamptz, updated_at timestamptz);
    CREATE TEMP TABLE auth_audit_logs (auth_user_id text, actor_user_id bigint, portal_user_id bigint, event_type text, outcome text, metadata jsonb, created_at timestamptz);
    INSERT INTO portal_users VALUES (1,'operator','super_admin','active'),(2,'buyer','buyer','active'),(3,'admin','admin','active'),(4,'other-super','super_admin','active'),(5,'staff','catalog_staff','active');
    INSERT INTO auth_users VALUES ('buyer','buyer@example.test',false,'+94771234567',true),('admin','admin@example.test',true,NULL,false),('other-super','super@example.test',true,NULL,false),('staff','staff@example.test',true,NULL,false);
    INSERT INTO auth_sessions VALUES ('operator-session','operator',NOW()+INTERVAL '1 day',NOW()-INTERVAL '1 second');
    INSERT INTO auth_verifications VALUES ('ordinary-otp','other-identifier','not-json',NOW()+INTERVAL '1 day',NOW(),NOW());
    INSERT INTO auth_verifications VALUES ('ordinary-support-name','support-unrelated@example.test','not-json',NOW()+INTERVAL '1 day',NOW(),NOW());
    ALTER TABLE portal_users ADD COLUMN password_change_required boolean NOT NULL DEFAULT false;
    ALTER TABLE portal_users ADD COLUMN sessions_valid_after timestamptz;
    ALTER TABLE auth_sessions ADD COLUMN created_at timestamptz NOT NULL DEFAULT NOW();
  `);
    const h = harness(db as Rows);

    await t.test("issues numeric target claims without changing any login session", async () => {
      const start = await h.post("start", input);
      assert.equal(start.status, 200, await start.clone().text());
      assert.equal(start.headers.get("set-cookie"), null);
      assert.equal(start.headers.get("cache-control"), "no-store");
      const { code } = await start.json();
      const stored = await db.query(
        "SELECT * FROM auth_verifications WHERE identifier LIKE 'support-handoff:%'",
      );
      assert.equal(stored.rows.length, 1);
      assert.ok(!JSON.stringify(stored.rows).includes(code));
      assert.equal(JSON.parse(stored.rows[0].value).reason, "Super Admin support access");
      const audit = await db.query(
        "SELECT metadata FROM auth_audit_logs WHERE event_type='support_session_started'",
      );
      assert.equal(audit.rows[0].metadata.reason, "Super Admin support access");
      const exchange = await h.post("exchange", { code, portal: "buyer" }, "http://127.0.0.1:5173");
      assert.equal(exchange.status, 200, await exchange.clone().text());
      assert.equal(exchange.headers.get("set-cookie"), null);
      assert.equal(h.payload.sub, "buyer");
      assert.equal(h.payload.support_actor_id, 1);
      assert.equal(h.payload.support_target_id, 2);
      assert.equal(h.payload.mfa, false);
      assert.equal(h.payload.email_verified, false);
      assert.equal(h.payload.phone_number_verified, true);
      assert.equal(h.payload.super_admin_elevated, false);
      assert.ok(Number(h.payload.exp) - Number(h.payload.iat) <= 900);
      assert.equal(
        (await h.post("exchange", { code, portal: "buyer" }, "http://127.0.0.1:5173")).status,
        401,
      );
      assert.equal(
        (await h.post("end", {}, "http://127.0.0.1:5173", "test-signed-token")).status,
        200,
      );
      assert.equal(
        (
          await db.query(
            "SELECT count(*) FROM auth_verifications WHERE identifier LIKE 'support-session:%'",
          )
        ).rows[0].count,
        "0",
      );
      assert.equal((await db.query("SELECT count(*) FROM auth_sessions")).rows[0].count, "1");
      assert.deepEqual(
        (await db.query("SELECT event_type FROM auth_audit_logs ORDER BY created_at")).rows.map(
          (r) => r.event_type,
        ),
        ["support_session_started", "support_session_ended"],
      );
    });

    await t.test(
      "only Admin/Buyer targets are allowed, including their restricted account states",
      async () => {
        assert.equal(
          (await h.post("start", { ...input, targetUserId: 4, portal: "admin" })).status,
          404,
        );
        await db.query("UPDATE portal_users SET status='suspended' WHERE id=2");
        const start = await h.post("start", input);
        assert.equal(start.status, 200);
        const { code } = await start.json();
        assert.equal(
          (await h.post("exchange", { code, portal: "admin" }, "http://127.0.0.1:5174")).status,
          401,
        );
        assert.equal(
          (await h.post("exchange", { code, portal: "buyer" }, "http://127.0.0.1:5173")).status,
          200,
        );
        assert.equal(
          (await db.query("SELECT status FROM portal_users WHERE id=2")).rows[0].status,
          "suspended",
        );
        const adminStart = await h.post("start", { ...input, targetUserId: 3, portal: "admin" });
        const admin = await adminStart.json();
        assert.equal(
          (await h.post("exchange", { code: admin.code, portal: "admin" }, "http://127.0.0.1:5174"))
            .status,
          200,
        );
        assert.equal(h.payload.sub, "admin");
        assert.equal(h.payload.mfa, true);
      },
    );

    await t.test("Catalog Staff support exchanges only through the Admin portal", async () => {
      const start = await h.post("start", {
        targetUserId: 5,
        portal: "admin",
        targetRole: "catalog_staff",
      });
      assert.equal(start.status, 200, await start.clone().text());
      const started = await start.json();
      assert.equal(started.portal, "admin");
      const { code } = started;
      assert.equal(typeof code, "string");
      const wrongPortal = await h.post(
        "exchange",
        { code, portal: "buyer" },
        "http://127.0.0.1:5173",
      );
      assert.equal(wrongPortal.status, 401);
      const exchange = await h.post("exchange", { code, portal: "admin" }, "http://127.0.0.1:5174");
      assert.equal(exchange.status, 200, await exchange.clone().text());
      assert.equal(h.payload.sub, "staff");
      assert.equal(h.payload.support_role, "catalog_staff");
      assert.equal(h.payload.mfa, true);
      assert.equal(h.payload.super_admin_elevated, false);
      assert.equal("session_id" in h.payload, false);
      await h.post("end", {}, "http://127.0.0.1:5174", "test-signed-token");
      assert.equal((await db.query("SELECT count(*) FROM auth_sessions")).rows[0].count, "1");
    });

    await t.test(
      "operator cutoff blocks both new grants and pending handoff exchange",
      async () => {
        const start = await h.post("start", input);
        assert.equal(start.status, 200);
        const { code } = await start.json();
        await db.query("UPDATE portal_users SET sessions_valid_after=clock_timestamp() WHERE id=1");
        assert.equal((await h.post("start", input)).status, 403);
        assert.equal(
          (await h.post("exchange", { code, portal: "buyer" }, "http://127.0.0.1:5173")).status,
          401,
        );
        await db.query("UPDATE portal_users SET sessions_valid_after=NULL WHERE id=1");
        await db.query(
          "UPDATE auth_verifications SET created_at=NOW()-INTERVAL '2 minutes' WHERE identifier LIKE 'support-%'",
        );
      },
    );

    await t.test("expired codes and other operator sessions cannot consume a grant", async () => {
      const start = await h.post("start", input);
      const { code } = await start.json();
      h.changeSession();
      assert.equal(
        (await h.post("exchange", { code, portal: "buyer" }, "http://127.0.0.1:5173")).status,
        401,
      );
      const sameActor = harness(db as Rows);
      await db.query(
        "UPDATE auth_verifications SET value=jsonb_set(value::jsonb,'{handoff_expires}','0')::text WHERE identifier LIKE 'support-handoff:%'",
      );
      assert.equal(
        (await sameActor.post("exchange", { code, portal: "buyer" }, "http://127.0.0.1:5173"))
          .status,
        401,
      );
    });

    await t.test("failed audit writes roll back grant creation", async () => {
      const fresh = harness(db as Rows);
      await db.query(
        "ALTER TABLE auth_audit_logs ADD CONSTRAINT reject_start CHECK (event_type <> 'support_session_started') NOT VALID",
      );
      const before = (await db.query("SELECT count(*) FROM auth_verifications")).rows[0].count;
      assert.equal((await fresh.post("start", input)).status, 500);
      assert.equal(
        (await db.query("SELECT count(*) FROM auth_verifications")).rows[0].count,
        before,
      );
    });
  },
);
