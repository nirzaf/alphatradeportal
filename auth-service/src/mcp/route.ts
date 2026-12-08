import { createMcpHandler } from "@modelcontextprotocol/server";
import type { Context } from "hono";
import type { AuthService } from "../auth-factory.js";
import { verifyMcpCredential, type McpDatabase } from "./credential.js";
import { createSuperAdminMcpServer } from "./server.js";

type Options = {
  auth: AuthService;
  database: McpDatabase;
  baseUrl: string;
  trustedOrigins: string[];
  backendBaseUrl: string;
  fetchImpl?: typeof fetch;
  upstreamTimeoutMs?: number;
};

function jsonError(
  c: Context,
  status: 401 | 403 | 421 | 429 | 503,
  code: string,
  headers?: Record<string, string>,
) {
  return c.json({ error: code }, status, {
    "WWW-Authenticate": 'Bearer realm="AlphaTrade Super Admin MCP"',
    ...headers,
  });
}

export function createMcpRoute(options: Options) {
  const expectedHost = new URL(options.baseUrl).host.toLowerCase();
  const trustedOrigins = new Set(options.trustedOrigins.map((origin) => new URL(origin).origin));
  return async (c: Context) => {
    c.header("Cache-Control", "no-store");
    c.header("Pragma", "no-cache");
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Content-Type-Options", "nosniff");
    const host = c.req.header("host")?.toLowerCase();
    if (!host || host !== expectedHost) return jsonError(c, 421, "MCP_HOST_REJECTED");
    const origin = c.req.header("origin");
    if (origin) {
      let parsed: string;
      try {
        parsed = new URL(origin).origin;
      } catch {
        return jsonError(c, 403, "MCP_ORIGIN_REJECTED");
      }
      if (!trustedOrigins.has(parsed)) return jsonError(c, 403, "MCP_ORIGIN_REJECTED");
    }
    const authorization = c.req.header("authorization") ?? "";
    const match = /^Bearer (at_mcp_[A-Za-z0-9_-]{43})$/.exec(authorization);
    if (!match) return jsonError(c, 401, "MCP_AUTHENTICATION_REQUIRED");
    const accessToken = match[1];
    let access: Awaited<ReturnType<typeof verifyMcpCredential>>;
    try {
      access = await verifyMcpCredential(options.database, accessToken, {
        consumeRateLimit: true,
      });
    } catch (cause) {
      if (cause instanceof Error && cause.message === "MCP_RATE_LIMITED") {
        const seconds = Math.max(1, 60 - (Math.floor(Date.now() / 1000) % 60));
        return jsonError(c, 429, "MCP_RATE_LIMITED", { "Retry-After": String(seconds) });
      }
      return jsonError(c, 503, "MCP_AUTH_STORE_UNAVAILABLE");
    }
    if (!access) return jsonError(c, 401, "MCP_ACCESS_EXPIRED_OR_REVOKED");

    const handler = createMcpHandler(
      () =>
        createSuperAdminMcpServer({
          auth: options.auth,
          database: options.database,
          accessToken,
          backendBaseUrl: options.backendBaseUrl,
          ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
          ...(options.upstreamTimeoutMs ? { upstreamTimeoutMs: options.upstreamTimeoutMs } : {}),
        }),
      {
        legacy: "stateless",
        responseMode: "json",
        keepAliveMs: 0,
        maxRequestBodySize: 1024 * 1024,
      },
    );
    try {
      const response = await handler.fetch(c.req.raw);
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "no-store");
      headers.set("Pragma", "no-cache");
      headers.set("Referrer-Policy", "no-referrer");
      headers.set("X-Content-Type-Options", "nosniff");
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    } finally {
      await handler.close().catch(() => undefined);
    }
  };
}
