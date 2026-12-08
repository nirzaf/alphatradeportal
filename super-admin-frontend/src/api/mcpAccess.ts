import { API_BASE_URL, RequestError } from "@alphatrade/shared/api";
import { resolveAuthBaseURL } from "@alphatrade/shared/auth";

export type McpAccessToken = {
  id: string;
  label: string;
  createdAt: string;
  expiresAt: string;
  status: "active" | "expired";
};

export type McpAccessList = {
  items: McpAccessToken[];
  mcpUrl: string;
  rateLimitPerMinute: number;
  maxTokenLifetimeSeconds: number;
};

export type IssuedMcpAccessToken = {
  id: string;
  label: string;
  token: string;
  mcpUrl: string;
  createdAt: string;
  expiresAt: string;
  shownOnce: true;
};

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${resolveAuthBaseURL(API_BASE_URL)}${path}`, {
      ...init,
      credentials: "include",
      cache: "no-store",
      redirect: "error",
      headers: {
        Accept: "application/json",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    });
  } catch {
    throw new RequestError(
      "The Super Admin security service could not be reached.",
      0,
      "MCP_ACCESS_NETWORK_ERROR",
    );
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    if (response.ok) {
      throw new RequestError(
        "The Super Admin security service returned an unreadable response.",
        response.status,
        "MCP_ACCESS_RESPONSE_INVALID",
      );
    }
    body = null;
  }
  if (!response.ok) {
    const record =
      typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
    const code = typeof record.error === "string" ? record.error : "MCP_ACCESS_REQUEST_FAILED";
    throw new RequestError("The MCP access request could not be completed.", response.status, code);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new RequestError(
      "The Super Admin security service returned an unreadable response.",
      response.status,
      "MCP_ACCESS_RESPONSE_INVALID",
    );
  }
  return body as T;
}

export const listMcpAccessTokens = () => call<McpAccessList>("/mcp-access");

export const createMcpAccessToken = (label: string) =>
  call<IssuedMcpAccessToken>("/mcp-access", {
    method: "POST",
    body: JSON.stringify({ label, confirmation: "CREATE MCP ACCESS TOKEN" }),
  });

export const revokeMcpAccessToken = (id: string) =>
  call<{ ok: true; id: string }>(`/mcp-access/${encodeURIComponent(id)}`, {
    method: "DELETE",
    body: JSON.stringify({ confirmation: "REVOKE MCP ACCESS TOKEN" }),
  });
