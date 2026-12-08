import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFileSync } from "node:fs";
import test from "node:test";
import { z } from "zod";
import { Client } from "pg";
import type { McpServer } from "@modelcontextprotocol/server";
import { SUPER_ADMIN_MCP_OPERATIONS, SUPER_ADMIN_OPERATION_IDS } from "../src/mcp/operations.js";
import { redactMcpOutput, registerSuperAdminMcpTools } from "../src/mcp/server.js";
import { hashMcpToken, type McpDatabase } from "../src/mcp/credential.js";

test("MCP tools exactly cover the reviewed OpenAPI allowlist with unique fixed routes", () => {
  assert.equal(SUPER_ADMIN_MCP_OPERATIONS.length, SUPER_ADMIN_OPERATION_IDS.length);
  assert.deepEqual(
    SUPER_ADMIN_MCP_OPERATIONS.map((operation) => operation.operationId).sort(),
    [...SUPER_ADMIN_OPERATION_IDS].sort(),
  );
  assert.equal(
    new Set(SUPER_ADMIN_MCP_OPERATIONS.map((operation) => operation.toolName)).size,
    SUPER_ADMIN_MCP_OPERATIONS.length,
  );
  for (const operation of SUPER_ADMIN_MCP_OPERATIONS) {
    assert.match(operation.toolName, /^alphatrade_[a-z0-9_]+$/);
    assert.ok(
      operation.path.startsWith("/api/v1/super-admin/") ||
        operation.path === "/api/v1/system/logs/{correlation_id}" ||
        operation.path.startsWith("/api/v1/users/me/"),
    );
    assert.ok(operation.description.length > 0);
    assert.equal(operation.readOnly, operation.method === "GET");
    assert.ok(operation.inputSchema);
  }
});

test(
  "documented MCP coverage matrix matches each allowlisted tool and route",
  { skip: !existsSync(new URL("../../docs/SUPER_ADMIN_MCP.md", import.meta.url)) },
  () => {
    const guide = readFileSync(new URL("../../docs/SUPER_ADMIN_MCP.md", import.meta.url), "utf8");
    const rows = guide.split("\n").map((line) => line.split("|").map((cell) => cell.trim()));
    for (const operation of SUPER_ADMIN_MCP_OPERATIONS) {
      assert.ok(
        rows.some(
          (row) =>
            row[1] === `\`${operation.toolName}\`` &&
            row[2] === operation.method &&
            row[3] === `\`${operation.path}\``,
        ),
        `Coverage matrix is missing ${operation.toolName}`,
      );
    }
  },
);

test("MCP registers every tool, gates all writes, and marks write annotations", async () => {
  const registrations: Array<[string, Record<string, unknown>, (...args: unknown[]) => unknown]> =
    [];
  const server = {
    registerTool: (
      name: string,
      config: Record<string, unknown>,
      callback: (...args: unknown[]) => unknown,
    ) => {
      registrations.push([name, config, callback]);
    },
  } as unknown as McpServer;
  registerSuperAdminMcpTools(server, {
    auth: {} as never,
    database: {} as never,
    accessToken: "unused-in-registration-test",
    backendBaseUrl: "http://app:8000",
  });
  assert.equal(registrations.length, SUPER_ADMIN_OPERATION_IDS.length);
  for (const [name, config] of registrations) {
    assert.ok(name.startsWith("alphatrade_"));
    assert.ok(config.description);
    assert.ok(config.inputSchema);
    const operation = SUPER_ADMIN_MCP_OPERATIONS.find((candidate) => candidate.toolName === name);
    assert.ok(operation);
    const annotations = config.annotations as { readOnlyHint?: boolean; destructiveHint?: boolean };
    assert.equal(annotations.readOnlyHint, operation.readOnly);
    assert.equal(annotations.destructiveHint, !operation.readOnly);
    if (!operation.readOnly) {
      const result = (await registrations.find(([registeredName]) => registeredName === name)?.[2](
        {},
      )) as {
        structuredContent: { error: { code: string } };
      };
      assert.equal(result.structuredContent.error.code, "MCP_CONFIRMATION_REQUIRED");
    }
  }
});

test("MCP redacts credential-like keys and secret assignments without hiding safe references", () => {
  const result = redactMcpOutput({
    token: "at_mcp_secret",
    authorization: "Bearer private",
    password_hash: "hash",
    message:
      "Request ID abc-123456; bearer=private-value; Authorization: Bearer access-secret-value; Bearer standalone-secret",
    request_id: "request-123456",
    count: 3,
  }) as Record<string, unknown>;
  assert.equal(result.token, "[REDACTED]");
  assert.equal(result.authorization, "[REDACTED]");
  assert.equal(result.password_hash, "[REDACTED]");
  assert.equal(result.request_id, "request-123456");
  assert.equal(result.count, 3);
  assert.equal(String(result.message).includes("private-value"), false);
  assert.equal(String(result.message).includes("access-secret-value"), false);
  assert.equal(String(result.message).includes("standalone-secret"), false);
});

function registeredHandlers() {
  const registrations: Array<
    [string, Record<string, unknown>, (input: unknown) => Promise<unknown>]
  > = [];
  const server = {
    registerTool: (
      name: string,
      config: Record<string, unknown>,
      callback: (input: unknown) => Promise<unknown>,
    ) => {
      registrations.push([name, config, callback]);
    },
  } as unknown as McpServer;
  const token = `at_mcp_${"m".repeat(43)}`;
  const elevatedAt = new Date(Date.now() - 60_000);
  const idempotencyRows = new Map<string, { id: string; value: string }>();
  const database: McpDatabase = {
    async query<T>(sql: string, values: readonly unknown[] = []) {
      if (/^(BEGIN|COMMIT|ROLLBACK)/.test(sql)) return { rows: [] as T[] };
      if (sql.includes("pg_advisory_xact_lock")) {
        return { rows: [] as T[] };
      }
      if (sql.includes("SELECT id,value FROM auth_verifications")) {
        const existing = idempotencyRows.get(String(values[0]));
        return { rows: (existing ? [existing] : []) as T[] };
      }
      if (sql.includes("WITH reserved AS (") && sql.includes("INSERT INTO auth_verifications")) {
        const identifier = String(values[1]);
        const created = { id: String(values[0]), value: String(values[2]) };
        idempotencyRows.set(identifier, created);
        return { rows: [{ ...created, audit_id: 14 }] as T[] };
      }
      if (sql.includes("WITH audit AS (") && sql.includes("idempotency AS (")) {
        const id = String(values[7]);
        const identifier = String(values[8]);
        const row = [...idempotencyRows.entries()].find(
          ([key, value]) => key === identifier && value.id === id,
        )?.[1];
        if (!row) return { rows: [] as T[] };
        const stored = JSON.parse(row.value) as Record<string, unknown>;
        Object.assign(stored, {
          state: values[3],
          outcome: values[3],
          status: values[4],
          request_id: values[5],
          error_code: values[6],
        });
        row.value = JSON.stringify(stored);
        return { rows: [{ audit_id: values[0], idempotency_id: id } as T] };
      }
      if (sql.includes("DELETE FROM auth_verifications WHERE id=$1")) {
        const id = String(values[0]);
        for (const [identifier, row] of idempotencyRows)
          if (row.id === id) idempotencyRows.delete(identifier);
        return { rows: [] as T[] };
      }
      if (sql.includes("FROM auth_verifications"))
        return {
          rows: [
            {
              id: "credential-id",
              identifier: `mcp-token:${hashMcpToken(token)}`,
              value: JSON.stringify({
                auth_user_id: "auth-user",
                session_id: "session-id",
                portal_user_id: 7,
                label: "Codex test",
                created_at: new Date().toISOString(),
                rate_window: 0,
                rate_count: 0,
              }),
              expires_at: new Date(Date.now() + 86_400_000),
            },
          ] as T[],
        };
      if (sql.includes("access_effective_permissions"))
        return {
          rows: [
            {
              id: "session-id",
              user_id: "auth-user",
              role: "super_admin",
              status: "active",
              password_change_required: false,
              cutoff_valid: true,
              policy_valid: true,
              mfaVerifiedAt: null,
              superAdminVerifiedAt: elevatedAt,
            },
          ] as T[],
        };
      if (sql.includes("FROM auth_sessions s"))
        return {
          rows: [
            {
              auth_user_id: "auth-user",
              session_id: "session-id",
              portal_user_id: 7,
              role: "super_admin",
              status: "active",
              password_change_required: false,
              cutoff_valid: true,
              email: "superadmin@example.test",
              email_verified: true,
              phone_number: null,
              phone_number_verified: false,
              session_expires_at: new Date(Date.now() + 86_400_000),
              elevated_at: elevatedAt,
            },
          ] as T[],
        };
      if (sql.includes("FROM auth_sessions WHERE"))
        return {
          rows: [
            {
              id: "session-id",
              user_id: "auth-user",
              expires_at: new Date(Date.now() + 86_400_000),
              mfaVerifiedAt: null,
              superAdminVerifiedAt: elevatedAt,
            },
          ] as T[],
        };
      if (sql.includes("INSERT INTO auth_audit_logs")) return { rows: [{ id: 12 }] as T[] };
      if (sql.includes("FROM auth_users WHERE"))
        return {
          rows: [
            {
              id: "auth-user",
              email: "superadmin@example.test",
              email_verified: true,
              phone_number: null,
              phone_number_verified: false,
            },
          ] as T[],
        };
      if (sql.includes("UPDATE auth_audit_logs")) return { rows: [] as T[] };
      throw new Error(`Unexpected MCP operation SQL: ${sql}`);
    },
    async connect() {
      return { query: database.query, release: () => undefined };
    },
  };
  return { registrations, server, token, database, idempotencyRows };
}

test("MCP read tool forwards only the fixed API operation with the issuing Super Admin identity", async () => {
  const { registrations, server, token, database } = registeredHandlers();
  const fetchCalls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    fetchCalls.push({ input, init });
    return new Response(
      JSON.stringify({ request_id: "request-123456", access_token: "secret-value", items: [] }),
      {
        status: 200,
        headers: { "content-type": "application/json" },
      },
    );
  };
  registerSuperAdminMcpTools(server, {
    auth: { api: { signJWT: async () => ({ token: "backend-session-token" }) } } as never,
    database,
    accessToken: token,
    backendBaseUrl: "http://app:8000",
    fetchImpl,
  });
  const handler = registrations.find(([name]) => name === "alphatrade_permission_catalog")?.[2];
  assert.ok(handler);
  const result = (await handler({})) as { structuredContent: { result: Record<string, unknown> } };
  assert.equal(fetchCalls.length, 1);
  assert.equal(
    String(fetchCalls[0]?.input),
    "http://app:8000/api/v1/super-admin/access/permissions",
  );
  assert.equal(fetchCalls[0]?.init?.method, "GET");
  assert.equal(
    new Headers(fetchCalls[0]?.init?.headers).get("authorization"),
    "Bearer backend-session-token",
  );
  assert.equal(fetchCalls[0]?.init?.credentials, "omit");
  assert.equal(result.structuredContent.result.request_id, "request-123456");
  assert.equal(result.structuredContent.result.access_token, "[REDACTED]");
});

function exampleFromJsonSchema(
  schemaValue: unknown,
  definitions: Record<string, unknown>,
): unknown {
  const schema =
    typeof schemaValue === "object" && schemaValue !== null
      ? (schemaValue as Record<string, unknown>)
      : {};
  if (typeof schema.$ref === "string") {
    const name = schema.$ref.split("/").at(-1) ?? "";
    return exampleFromJsonSchema(definitions[name], definitions);
  }
  if (schema.const !== undefined) return schema.const;
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];
  for (const unionKey of ["anyOf", "oneOf"]) {
    const union = schema[unionKey];
    if (Array.isArray(union)) {
      const choice = union.find(
        (candidate) =>
          typeof candidate === "object" &&
          candidate !== null &&
          (candidate as Record<string, unknown>).type !== "null",
      );
      if (choice) return exampleFromJsonSchema(choice, definitions);
    }
  }
  if (Array.isArray(schema.allOf)) {
    return Object.assign(
      {},
      ...schema.allOf.map((part) => exampleFromJsonSchema(part, definitions)),
    );
  }
  if (schema.type === "object" || schema.properties) {
    const properties = (schema.properties ?? {}) as Record<string, unknown>;
    const required = Array.isArray(schema.required) ? schema.required.map(String) : [];
    const result = Object.fromEntries(
      required.map((key) => [key, exampleFromJsonSchema(properties[key], definitions)]),
    );
    if (!Object.keys(result).length && Number(schema.minProperties ?? 0) > 0)
      result.example = exampleFromJsonSchema(schema.additionalProperties, definitions);
    return result;
  }
  if (schema.type === "array") {
    const count = Number(schema.minItems ?? 0);
    return Array.from({ length: count }, () => exampleFromJsonSchema(schema.items, definitions));
  }
  if (schema.type === "integer" || schema.type === "number")
    return Math.max(1, Number(schema.minimum ?? 1));
  if (schema.type === "boolean") return false;
  if (schema.type === "string") {
    if (schema.format === "uuid" || String(schema.pattern ?? "").includes("0-9a-fA-F"))
      return "c5c07dd3-9e04-4801-8f2c-a7622c3ef9a6";
    const minimum = Math.max(1, Number(schema.minLength ?? 1));
    return "x".repeat(minimum);
  }
  return null;
}

test("every MCP operation validates and dispatches to its fixed OpenAPI method and route", async () => {
  const { registrations, server, token, database } = registeredHandlers();
  const fetchCalls: Array<{ input: RequestInfo | URL; init?: RequestInit }> = [];
  registerSuperAdminMcpTools(server, {
    auth: { api: { signJWT: async () => ({ token: "backend-session-token" }) } } as never,
    database,
    accessToken: token,
    backendBaseUrl: "http://app:8000",
    fetchImpl: async (input, init) => {
      fetchCalls.push({ input, init });
      return new Response(JSON.stringify({ accepted: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  assert.equal(registrations.length, SUPER_ADMIN_MCP_OPERATIONS.length);
  for (const [index, operation] of SUPER_ADMIN_MCP_OPERATIONS.entries()) {
    const handler = registrations.find(([name]) => name === operation.toolName)?.[2];
    assert.ok(handler, `Missing handler for ${operation.operationId}`);
    const schema = z.toJSONSchema(operation.inputSchema) as Record<string, unknown>;
    const input = exampleFromJsonSchema(
      schema,
      (schema.$defs ?? {}) as Record<string, unknown>,
    ) as Record<string, unknown>;
    if (!operation.readOnly) {
      input.confirm_action = `CONFIRM ${operation.toolName}`;
      input.idempotency_key = `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
    }
    const parsed = operation.inputSchema.safeParse(input);
    assert.equal(parsed.success, true, `${operation.operationId}: ${JSON.stringify(parsed)}`);
    const before = fetchCalls.length;
    const result = (await handler(input)) as { structuredContent: { ok: boolean } };
    assert.equal(result.structuredContent.ok, true, operation.operationId);
    assert.equal(fetchCalls.length, before + 1, operation.operationId);
    const last = fetchCalls.at(-1);
    assert.ok(last);
    const actual = new URL(String(last.input));
    const expectedPath = operation.path.replace(/\{([A-Za-z0-9_]+)\}/g, (_match, name: string) => {
      const path = input.path as Record<string, unknown>;
      return encodeURIComponent(String(path[name]));
    });
    assert.equal(actual.pathname, expectedPath, operation.operationId);
    assert.equal(last.init?.method, operation.method, operation.operationId);
  }
});

test("MCP write confirmation is enforced before upstream dispatch and a 408 remains an unknown outcome", async () => {
  const { registrations, server, token, database } = registeredHandlers();
  let dispatches = 0;
  const fetchImpl: typeof fetch = async () => {
    dispatches += 1;
    return new Response(JSON.stringify({ detail: "timeout" }), {
      status: 408,
      headers: { "content-type": "application/json" },
    });
  };
  registerSuperAdminMcpTools(server, {
    auth: { api: { signJWT: async () => ({ token: "backend-session-token" }) } } as never,
    database,
    accessToken: token,
    backendBaseUrl: "http://app:8000",
    fetchImpl,
  });
  const handler = registrations.find(([name]) => name === "alphatrade_start_backup_operation")?.[2];
  assert.ok(handler);
  const missingConfirmation = (await handler({ body: { reason: "run backup" } })) as {
    structuredContent: Record<string, unknown>;
  };
  assert.equal(
    missingConfirmation.structuredContent.error &&
      (missingConfirmation.structuredContent.error as { code: string }).code,
    "MCP_CONFIRMATION_REQUIRED",
  );
  assert.equal(dispatches, 0);
  const uncertain = (await handler({
    confirm_action: "CONFIRM alphatrade_start_backup_operation",
    idempotency_key: "12345678-1234-4234-8234-123456789001",
    path: { operation: "verify_backups" },
    body: { reason: "Verify the current backup set", confirmation: "RUN VERIFY BACKUPS" },
  })) as { structuredContent: Record<string, unknown> };
  assert.equal(dispatches, 1);
  assert.equal(uncertain.structuredContent.outcome, "unknown");
  assert.equal((uncertain.structuredContent.error as { code: string }).code, "REQUEST_REJECTED");
});

test("MCP write validation before dispatch is rejected, while API validation errors stay known rejections", async () => {
  const { registrations, server, token, database } = registeredHandlers();
  let dispatches = 0;
  const fetchImpl: typeof fetch = async () => {
    dispatches += 1;
    return new Response(JSON.stringify({ detail: { code: "INVALID_OPERATION" } }), {
      status: 422,
      headers: { "content-type": "application/json" },
    });
  };
  registerSuperAdminMcpTools(server, {
    auth: { api: { signJWT: async () => ({ token: "backend-session-token" }) } } as never,
    database,
    accessToken: token,
    backendBaseUrl: "http://app:8000",
    fetchImpl,
  });
  const handler = registrations.find(([name]) => name === "alphatrade_start_backup_operation")?.[2];
  assert.ok(handler);
  const invalidPath = (await handler({
    confirm_action: "CONFIRM alphatrade_start_backup_operation",
    idempotency_key: "12345678-1234-4234-8234-123456789002",
    path: { operation: "../other-resource" },
    body: { reason: "Verify the current backup set", confirmation: "RUN VERIFY BACKUPS" },
  })) as { structuredContent: Record<string, unknown> };
  assert.equal(dispatches, 0);
  assert.equal(invalidPath.structuredContent.outcome, "rejected");

  const apiRejection = (await handler({
    confirm_action: "CONFIRM alphatrade_start_backup_operation",
    idempotency_key: "12345678-1234-4234-8234-123456789003",
    path: { operation: "verify_backups" },
    body: { reason: "Verify the current backup set", confirmation: "RUN VERIFY BACKUPS" },
  })) as { structuredContent: Record<string, unknown> };
  assert.equal(dispatches, 1);
  assert.equal(apiRejection.structuredContent.outcome, "rejected");
});

test("MCP write idempotency suppresses duplicate dispatch and rejects key reuse for a new command", async () => {
  const { registrations, server, token, database } = registeredHandlers();
  let dispatches = 0;
  registerSuperAdminMcpTools(server, {
    auth: { api: { signJWT: async () => ({ token: "backend-session-token" }) } } as never,
    database,
    accessToken: token,
    backendBaseUrl: "http://app:8000",
    fetchImpl: async () => {
      dispatches += 1;
      return new Response(JSON.stringify({ done: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  const handler = registrations.find(([name]) => name === "alphatrade_start_backup_operation")?.[2];
  assert.ok(handler);
  const command = {
    confirm_action: "CONFIRM alphatrade_start_backup_operation",
    idempotency_key: "12345678-1234-4234-8234-123456789004",
    path: { operation: "verify_backups" },
    body: { reason: "Verify current backup state", confirmation: "RUN VERIFY BACKUPS" },
  };
  const first = (await handler(command)) as { structuredContent: Record<string, unknown> };
  const duplicate = (await handler(command)) as { structuredContent: Record<string, unknown> };
  assert.equal(first.structuredContent.ok, true);
  assert.equal(duplicate.structuredContent.duplicate, true);
  assert.equal(dispatches, 1);

  const changedCommand = (await handler({
    ...command,
    body: { ...command.body, reason: "Run a different backup verification" },
  })) as { structuredContent: { error: { code: string } } };
  assert.equal(changedCommand.structuredContent.error.code, "MCP_IDEMPOTENCY_KEY_REUSED");
  assert.equal(dispatches, 1);
});

test("MCP timeout covers a stalled response body and the same uncertain write is not redispatched", async () => {
  const { registrations, server, token, database } = registeredHandlers();
  let dispatches = 0;
  registerSuperAdminMcpTools(server, {
    auth: { api: { signJWT: async () => ({ token: "backend-session-token" }) } } as never,
    database,
    accessToken: token,
    backendBaseUrl: "http://app:8000",
    upstreamTimeoutMs: 15,
    fetchImpl: async (_input, init) => {
      dispatches += 1;
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            init?.signal?.addEventListener("abort", () => controller.error(new Error("aborted")));
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });
  const handler = registrations.find(([name]) => name === "alphatrade_start_backup_operation")?.[2];
  assert.ok(handler);
  const command = {
    confirm_action: "CONFIRM alphatrade_start_backup_operation",
    idempotency_key: "12345678-1234-4234-8234-123456789005",
    path: { operation: "verify_backups" },
    body: { reason: "Verify current backup state", confirmation: "RUN VERIFY BACKUPS" },
  };
  const first = (await handler(command)) as {
    structuredContent: { outcome: string; error: { code: string } };
  };
  assert.equal(first.structuredContent.outcome, "unknown");
  assert.equal(first.structuredContent.error.code, "MCP_UPSTREAM_TIMEOUT");
  const retry = (await handler(command)) as {
    structuredContent: { outcome: string; error: { code: string } };
  };
  assert.equal(retry.structuredContent.outcome, "unknown");
  assert.equal(retry.structuredContent.error.code, "MCP_WRITE_OUTCOME_UNCONFIRMED");
  assert.equal(dispatches, 1);
});

test(
  "PostgreSQL MCP write reservation atomically audits and suppresses duplicate dispatch",
  { skip: !process.env.SUPPORT_TEST_DATABASE_URL },
  async (t) => {
    const client = new Client({ connectionString: process.env.SUPPORT_TEST_DATABASE_URL });
    await client.connect();
    t.after(() => client.end());
    await client.query(`
      CREATE TEMP TABLE portal_users (
        id bigint PRIMARY KEY, auth_user_id text, role text, status text,
        password_change_required boolean NOT NULL DEFAULT false,
        sessions_valid_after timestamptz
      );
      CREATE TEMP TABLE auth_users (
        id text PRIMARY KEY, email text, email_verified boolean,
        phone_number text, phone_number_verified boolean
      );
      CREATE TEMP TABLE auth_sessions (
        id text PRIMARY KEY, user_id text, expires_at timestamptz,
        "mfaVerifiedAt" timestamptz, "superAdminVerifiedAt" timestamptz,
        created_at timestamptz NOT NULL DEFAULT NOW()
      );
      CREATE TEMP TABLE auth_verifications (
        id text PRIMARY KEY, identifier text, value text,
        expires_at timestamptz, created_at timestamptz, updated_at timestamptz
      );
      CREATE TEMP TABLE auth_audit_logs (
        id bigserial PRIMARY KEY, auth_user_id text, portal_user_id bigint,
        actor_user_id bigint, event_type text, outcome text, metadata jsonb,
        created_at timestamptz
      );
      INSERT INTO portal_users (id,auth_user_id,role,status) VALUES
        (7,'mcp-auth-user','super_admin','active');
      INSERT INTO auth_users VALUES
        ('mcp-auth-user','superadmin@example.test',true,NULL,false);
      INSERT INTO auth_sessions
        (id,user_id,expires_at,"superAdminVerifiedAt") VALUES
        ('mcp-session','mcp-auth-user',NOW()+INTERVAL '1 day',NOW()-INTERVAL '1 second');
    `);
    const token = `at_mcp_${"p".repeat(43)}`;
    await client.query(
      `INSERT INTO auth_verifications (id,identifier,value,expires_at,created_at,updated_at)
       VALUES ($1,$2,$3,NOW()+INTERVAL '1 day',NOW(),NOW())`,
      [
        "mcp-token-row",
        `mcp-token:${hashMcpToken(token)}`,
        JSON.stringify({
          auth_user_id: "mcp-auth-user",
          session_id: "mcp-session",
          portal_user_id: 7,
          label: "PostgreSQL MCP integration",
          created_at: new Date().toISOString(),
          rate_window: 0,
          rate_count: 0,
        }),
      ],
    );
    const database: McpDatabase = {
      async query<T>(sql, values = []) {
        const result = await client.query(sql, [...values]);
        return { rows: result.rows as T[] };
      },
      async connect() {
        return { query: database.query, release: () => undefined };
      },
    };
    const { registrations, server } = registeredHandlers();
    let dispatches = 0;
    registerSuperAdminMcpTools(server, {
      auth: { api: { signJWT: async () => ({ token: "backend-session-token" }) } } as never,
      database,
      accessToken: token,
      backendBaseUrl: "http://app:8000",
      fetchImpl: async () => {
        dispatches += 1;
        return new Response(JSON.stringify({ accepted: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
    });
    const handler = registrations.find(
      ([name]) => name === "alphatrade_start_backup_operation",
    )?.[2];
    assert.ok(handler);
    const command = {
      confirm_action: "CONFIRM alphatrade_start_backup_operation",
      idempotency_key: "12345678-1234-4234-8234-123456789abc",
      path: { operation: "verify_backups" },
      body: { reason: "Verify AlphaTrade backup set", confirmation: "RUN VERIFY BACKUPS" },
    };
    const first = (await handler(command)) as { structuredContent: { ok: boolean } };
    const replay = (await handler(command)) as { structuredContent: { duplicate: boolean } };
    assert.equal(first.structuredContent.ok, true, JSON.stringify(first.structuredContent));
    assert.equal(replay.structuredContent.duplicate, true);
    assert.equal(dispatches, 1);
    const reservations = await client.query(
      "SELECT value FROM auth_verifications WHERE identifier LIKE 'mcp-idempotency:%'",
    );
    assert.equal(reservations.rows.length, 1);
    assert.equal(JSON.parse(String(reservations.rows[0]?.value)).state, "success");
    assert.equal(JSON.stringify(reservations.rows).includes("Verify AlphaTrade"), false);
    const auditRows = await client.query(
      "SELECT outcome,metadata FROM auth_audit_logs WHERE event_type='mcp_tool_invocation'",
    );
    assert.equal(auditRows.rows.length, 1);
    assert.equal(auditRows.rows[0]?.outcome, "success");
  },
);
