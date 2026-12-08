import assert from "node:assert/strict";
import test from "node:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { Hono } from "hono";
import type { AuthService } from "../src/auth-factory.js";
import { createMcpRoute } from "../src/mcp/route.js";
import { hashMcpToken, type McpDatabase } from "../src/mcp/credential.js";

const MCP_TOKEN = `at_mcp_${"m".repeat(43)}`;
const ELEVATED_AT = new Date(Date.now() - 60_000);

function createApp(database: McpDatabase, fetchImpl?: typeof fetch, auth = {} as AuthService) {
  const app = new Hono();
  app.all(
    "/api/auth/mcp",
    createMcpRoute({
      auth,
      database,
      baseUrl: "https://api.example.test",
      trustedOrigins: ["https://superadmin.example.test"],
      backendBaseUrl: "http://app:8000",
      ...(fetchImpl ? { fetchImpl } : {}),
    }),
  );
  return app;
}

test("MCP transport rejects untrusted hosts, origins, and missing bearer credentials before database access", async () => {
  let queries = 0;
  const app = createApp({
    async query() {
      queries += 1;
      throw new Error("database must not be used for these requests");
    },
  });
  const missingBearer = await app.request("https://api.example.test/api/auth/mcp", {
    method: "GET",
    headers: { host: "api.example.test" },
  });
  assert.equal(missingBearer.status, 401);
  assert.equal(missingBearer.headers.get("cache-control"), "no-store");
  assert.deepEqual(await missingBearer.json(), { error: "MCP_AUTHENTICATION_REQUIRED" });

  const wrongHost = await app.request("https://api.example.test/api/auth/mcp", {
    method: "GET",
    headers: { host: "other.example.test", authorization: `Bearer ${MCP_TOKEN}` },
  });
  assert.equal(wrongHost.status, 421);

  const wrongOrigin = await app.request("https://api.example.test/api/auth/mcp", {
    method: "GET",
    headers: {
      host: "api.example.test",
      origin: "https://evil.example.test",
      authorization: `Bearer ${MCP_TOKEN}`,
    },
  });
  assert.equal(wrongOrigin.status, 403);
  assert.equal(queries, 0);
});

test("remote Streamable HTTP initializes, lists tools, and executes a read under the issuing identity", async () => {
  const database: McpDatabase = {
    async query<T>(sql: string) {
      if (sql.includes("UPDATE auth_verifications"))
        return { rows: [{ id: "credential-id" }] as T[] };
      if (sql.includes("FROM auth_verifications"))
        return {
          rows: [
            {
              id: "credential-id",
              identifier: `mcp-token:${hashMcpToken(MCP_TOKEN)}`,
              value: JSON.stringify({
                auth_user_id: "auth-user-1",
                session_id: "session-1",
                portal_user_id: 7,
                label: "Codex MCP test",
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
              id: "session-1",
              user_id: "auth-user-1",
              role: "super_admin",
              status: "active",
              password_change_required: false,
              cutoff_valid: true,
              policy_valid: true,
              mfaVerifiedAt: null,
              superAdminVerifiedAt: ELEVATED_AT,
            },
          ] as T[],
        };
      if (sql.includes("FROM auth_sessions s"))
        return {
          rows: [
            {
              auth_user_id: "auth-user-1",
              session_id: "session-1",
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
              elevated_at: ELEVATED_AT,
            },
          ] as T[],
        };
      if (sql.includes("FROM auth_users WHERE"))
        return {
          rows: [
            {
              id: "auth-user-1",
              email: "superadmin@example.test",
              email_verified: true,
              phone_number: null,
              phone_number_verified: false,
            },
          ] as T[],
        };
      if (sql.includes("FROM auth_sessions WHERE"))
        return {
          rows: [
            {
              id: "session-1",
              user_id: "auth-user-1",
              expires_at: new Date(Date.now() + 86_400_000),
              mfaVerifiedAt: null,
              superAdminVerifiedAt: ELEVATED_AT,
            },
          ] as T[],
        };
      if (sql.includes("INSERT INTO auth_audit_logs")) return { rows: [{ id: 19 }] as T[] };
      if (sql.includes("UPDATE auth_audit_logs")) return { rows: [] as T[] };
      throw new Error(`Unexpected MCP integration SQL: ${sql}`);
    },
  };
  const upstreamCalls: Array<{ url: string; init?: RequestInit }> = [];
  const app = createApp(
    database,
    async (input, init) => {
      upstreamCalls.push({ url: String(input), init });
      return new Response(JSON.stringify({ permissions: [], access_token: "do-not-return" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
    {
      api: { signJWT: async () => ({ token: "backend-session-token" }) },
    } as unknown as AuthService,
  );
  const transport = new StreamableHTTPClientTransport(
    new URL("https://api.example.test/api/auth/mcp"),
    {
      authProvider: { token: async () => MCP_TOKEN },
      requestInit: { cache: "no-store", redirect: "error" },
      fetch: async (input, init) => {
        const request = new Request(input, init);
        const headers = new Headers(request.headers);
        headers.set("host", new URL(request.url).host);
        return app.fetch(new Request(request, { headers }));
      },
    },
  );
  const client = new Client({ name: "AlphaTrade MCP test", version: "1.0.0" });
  try {
    await client.connect(transport);
    const listed = await client.listTools();
    assert.ok(listed.tools.some((tool) => tool.name === "alphatrade_permission_catalog"));
    assert.ok(listed.tools.some((tool) => tool.name === "alphatrade_stage_recovery_point"));
    const result = await client.callTool({ name: "alphatrade_permission_catalog", arguments: {} });
    assert.ok(
      !result.isError,
      `${JSON.stringify(result)} upstream=${JSON.stringify(upstreamCalls.map((call) => call.url))}`,
    );
    assert.equal(upstreamCalls.length, 1);
    assert.equal(upstreamCalls[0]?.url, "http://app:8000/api/v1/super-admin/access/permissions");
    assert.equal(
      new Headers(upstreamCalls[0]?.init?.headers).get("authorization"),
      "Bearer backend-session-token",
    );
    assert.equal(JSON.stringify(result).includes("do-not-return"), false);
  } finally {
    await client.close().catch(() => undefined);
    await transport.close().catch(() => undefined);
  }
});

test("MCP transport rejects malformed or inactive credentials and fails closed on a rate limit", async () => {
  let sessionRole = "super_admin";
  let sessionExpiresAt = new Date(Date.now() + 86_400_000);
  let elevatedAt = ELEVATED_AT;
  let rateLimited = false;
  const database: McpDatabase = {
    async query<T>(sql: string, values: readonly unknown[] = []) {
      if (sql.includes("FROM auth_verifications")) {
        return {
          rows: [
            {
              id: "credential-id",
              identifier: `mcp-token:${hashMcpToken(MCP_TOKEN)}`,
              value: JSON.stringify({
                auth_user_id: "auth-user-1",
                session_id: "session-1",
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
      }
      if (sql.includes("FROM auth_sessions s")) {
        return {
          rows: [
            {
              auth_user_id: "auth-user-1",
              session_id: "session-1",
              portal_user_id: 7,
              role: sessionRole,
              status: "active",
              password_change_required: false,
              cutoff_valid: true,
              email: "superadmin@example.test",
              email_verified: true,
              phone_number: null,
              phone_number_verified: false,
              session_expires_at: sessionExpiresAt,
              elevated_at: elevatedAt,
            },
          ] as T[],
        };
      }
      if (sql.includes("UPDATE auth_verifications")) {
        assert.equal(values[4], 60);
        return { rows: rateLimited ? ([] as T[]) : [{ id: "credential-id" } as T] };
      }
      throw new Error(`Unexpected MCP transport SQL: ${sql}`);
    },
  };
  const app = createApp(database);

  const malformed = await app.request("https://api.example.test/api/auth/mcp", {
    method: "GET",
    headers: { host: "api.example.test", authorization: "Bearer at_mcp_invalid" },
  });
  assert.equal(malformed.status, 401);
  assert.deepEqual(await malformed.json(), { error: "MCP_AUTHENTICATION_REQUIRED" });

  sessionRole = "admin";
  const inactive = await app.request("https://api.example.test/api/auth/mcp", {
    method: "GET",
    headers: { host: "api.example.test", authorization: `Bearer ${MCP_TOKEN}` },
  });
  assert.equal(inactive.status, 401);
  assert.deepEqual(await inactive.json(), { error: "MCP_ACCESS_EXPIRED_OR_REVOKED" });

  sessionRole = "super_admin";
  elevatedAt = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const staleElevation = await app.request("https://api.example.test/api/auth/mcp", {
    method: "GET",
    headers: { host: "api.example.test", authorization: `Bearer ${MCP_TOKEN}` },
  });
  assert.equal(staleElevation.status, 401);

  elevatedAt = new Date(Date.now() + 60_000);
  const futureElevation = await app.request("https://api.example.test/api/auth/mcp", {
    method: "GET",
    headers: { host: "api.example.test", authorization: `Bearer ${MCP_TOKEN}` },
  });
  assert.equal(futureElevation.status, 401);

  elevatedAt = ELEVATED_AT;
  sessionExpiresAt = new Date(Date.now() - 1_000);
  const expiredSession = await app.request("https://api.example.test/api/auth/mcp", {
    method: "GET",
    headers: { host: "api.example.test", authorization: `Bearer ${MCP_TOKEN}` },
  });
  assert.equal(expiredSession.status, 401);

  sessionExpiresAt = new Date(Date.now() + 86_400_000);
  rateLimited = true;
  const limited = await app.request("https://api.example.test/api/auth/mcp", {
    method: "GET",
    headers: { host: "api.example.test", authorization: `Bearer ${MCP_TOKEN}` },
  });
  assert.equal(limited.status, 429);
  assert.match(limited.headers.get("retry-after") ?? "", /^\d+$/);
  assert.deepEqual(await limited.json(), { error: "MCP_RATE_LIMITED" });
});
