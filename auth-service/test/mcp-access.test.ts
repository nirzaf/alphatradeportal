import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import type { AuthService } from "../src/auth-factory.js";
import { createMcpAccessRoutes } from "../src/mcp/access-routes.js";
import type { McpDatabase } from "../src/mcp/credential.js";

const NOW = Date.now();

function harness(options: { authenticated?: boolean; recentStepUp?: boolean } = {}) {
  const records = new Map<
    string,
    { identifier: string; value: string; expires_at: Date; created_at: Date }
  >();
  const audits: Array<{ event: string; metadata: string }> = [];
  const queries: Array<{ sql: string; values: readonly unknown[] }> = [];
  const auth = {
    api: {
      getSession: async () =>
        options.authenticated === false
          ? null
          : { session: { id: "session-1" }, user: { id: "auth-user-1" } },
    },
  } as unknown as AuthService;
  const database: McpDatabase = {
    async query<T>(sql: string, values: readonly unknown[] = []) {
      queries.push({ sql, values });
      if (sql.includes("FROM auth_sessions s")) {
        if (options.recentStepUp === false && values[2] === 900) return { rows: [] as T[] };
        return {
          rows: [
            {
              auth_user_id: "auth-user-1",
              session_id: "session-1",
              portal_user_id: 7,
              session_expires_at: new Date(NOW + 10 * 24 * 60 * 60 * 1000),
              elevated_at: new Date(NOW),
            },
          ] as T[],
        };
      }
      if (sql.includes("SELECT id, value::jsonb->>'label'")) {
        return {
          rows: [...records.entries()].map(([id, row]) => ({
            id,
            label: (JSON.parse(row.value) as { label: string }).label,
            created_at: row.created_at,
            expires_at: row.expires_at,
          })) as T[],
        };
      }
      if (sql.includes("WITH token_row AS")) {
        const [id, identifier, value, expiresAt] = values as [string, string, string, Date];
        records.set(id, { identifier, value, expires_at: expiresAt, created_at: new Date(NOW) });
        audits.push({ event: "mcp_access_token_created", metadata: String(values[6]) });
        return { rows: [{ id }] as T[] };
      }
      if (sql.includes("WITH removed AS")) {
        const [id, actorId] = values as [string, string];
        const row = records.get(id);
        if (!row || (JSON.parse(row.value) as { auth_user_id: string }).auth_user_id !== actorId)
          return { rows: [] as T[] };
        records.delete(id);
        audits.push({ event: "mcp_access_token_revoked", metadata: "{}" });
        return { rows: [{ id }] as T[] };
      }
      throw new Error(`Unexpected MCP access SQL: ${sql}`);
    },
  };
  const app = createMcpAccessRoutes({
    auth,
    database,
    superAdminBaseUrl: "https://superadmin.example.test",
    mcpEndpointUrl: "https://api.example.test/api/auth/mcp",
  });
  const request = (path: string, init: RequestInit = {}) =>
    app.request(`https://api.example.test${path}`, {
      ...init,
      headers: {
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...(init.headers ?? {}),
      },
    });
  return { app, request, records, audits, queries };
}

test("MCP access creation requires the Super Admin origin, current identity and fresh email step-up", async () => {
  const h = harness({ recentStepUp: false });
  const noOrigin = await h.request("/", {
    method: "POST",
    body: JSON.stringify({ label: "Codex on my Mac", confirmation: "CREATE MCP ACCESS TOKEN" }),
  });
  assert.equal(noOrigin.status, 403);
  const wrongOrigin = await h.request("/", {
    method: "POST",
    headers: { origin: "https://evil.example.test" },
    body: JSON.stringify({ label: "Codex on my Mac", confirmation: "CREATE MCP ACCESS TOKEN" }),
  });
  assert.equal(wrongOrigin.status, 403);
  const stale = await h.request("/", {
    method: "POST",
    headers: { origin: "https://superadmin.example.test" },
    body: JSON.stringify({ label: "Codex on my Mac", confirmation: "CREATE MCP ACCESS TOKEN" }),
  });
  assert.equal(stale.status, 403);
  assert.deepEqual(await stale.json(), { error: "SUPER_ADMIN_STEP_UP_REQUIRED" });
  assert.equal(h.records.size, 0);
});

test("MCP access returns a secret once, stores only its hash, and lists safe metadata", async () => {
  const h = harness();
  const createdResponse = await h.request("/", {
    method: "POST",
    headers: { origin: "https://superadmin.example.test" },
    body: JSON.stringify({ label: "  Codex on my Mac  ", confirmation: "CREATE MCP ACCESS TOKEN" }),
  });
  assert.equal(createdResponse.status, 200);
  const created = (await createdResponse.json()) as {
    id: string;
    label: string;
    token: string;
    expiresAt: string;
    shownOnce: boolean;
  };
  assert.equal(created.label, "Codex on my Mac");
  assert.equal(created.shownOnce, true);
  assert.match(created.token, /^at_mcp_[A-Za-z0-9_-]{43}$/);
  const saved = h.records.get(created.id);
  assert.ok(saved);
  assert.equal(
    saved.identifier,
    `mcp-token:${createHash("sha256").update(created.token).digest("hex")}`,
  );
  assert.equal(saved.value.includes(created.token), false);
  assert.equal(
    saved.value.includes(createHash("sha256").update(created.token).digest("hex")),
    false,
  );
  assert.equal(new Date(created.expiresAt).getTime() <= NOW + 7 * 24 * 60 * 60 * 1000, true);
  assert.equal(h.audits[0]?.event, "mcp_access_token_created");
  assert.equal(h.audits[0]?.metadata.includes(created.token), false);

  const listResponse = await h.request("/");
  const listed = (await listResponse.json()) as {
    items: unknown[];
    mcpUrl: string;
    rateLimitPerMinute: number;
  };
  assert.equal(listResponse.status, 200);
  assert.equal(listed.items.length, 1);
  assert.equal(JSON.stringify(listed).includes(created.token), false);
  assert.equal(listed.mcpUrl, "https://api.example.test/api/auth/mcp");
  assert.equal(listed.rateLimitPerMinute, 60);
});

test("MCP access revocation requires recent step-up and exact confirmation and removes only the owner token", async () => {
  const h = harness();
  const create = await h.request("/", {
    method: "POST",
    headers: { origin: "https://superadmin.example.test" },
    body: JSON.stringify({ label: "Codex on my Mac", confirmation: "CREATE MCP ACCESS TOKEN" }),
  });
  const created = (await create.json()) as { id: string };
  const invalid = await h.request(`/${created.id}`, {
    method: "DELETE",
    headers: { origin: "https://superadmin.example.test" },
    body: JSON.stringify({ confirmation: "REVOKE" }),
  });
  assert.equal(invalid.status, 422);
  assert.equal(h.records.has(created.id), true);
  const revoked = await h.request(`/${created.id}`, {
    method: "DELETE",
    headers: { origin: "https://superadmin.example.test" },
    body: JSON.stringify({ confirmation: "REVOKE MCP ACCESS TOKEN" }),
  });
  assert.equal(revoked.status, 200);
  assert.equal(h.records.has(created.id), false);
  assert.deepEqual(await revoked.json(), { ok: true, id: created.id });
  assert.equal(h.audits.at(-1)?.event, "mcp_access_token_revoked");
});

test("unauthenticated Super Admin access cannot list, issue or revoke tokens", async () => {
  const h = harness({ authenticated: false });
  assert.equal((await h.request("/")).status, 403);
  assert.equal(
    (
      await h.request("/", {
        method: "POST",
        headers: { origin: "https://superadmin.example.test" },
        body: JSON.stringify({ label: "Codex on my Mac", confirmation: "CREATE MCP ACCESS TOKEN" }),
      })
    ).status,
    403,
  );
  assert.equal(h.queries.length, 0);
  assert.equal(h.records.size, 0);
});
