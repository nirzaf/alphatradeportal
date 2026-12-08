import { readFileSync, statSync } from "node:fs";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { SUPER_ADMIN_MCP_OPERATIONS } from "./operations.js";

const TOKEN_RE = /^at_mcp_[A-Za-z0-9_-]{43}$/;

function requiredUrl(): URL {
  const raw = process.env.ALPHA_TRADE_MCP_URL?.trim();
  if (!raw) throw new Error("ALPHA_TRADE_MCP_URL is required");
  const url = new URL(raw);
  const local = new Set(["localhost", "127.0.0.1", "[::1]"]).has(url.hostname);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    (!local && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !url.pathname.endsWith("/api/auth/mcp")
  )
    throw new Error("ALPHA_TRADE_MCP_URL_INVALID");
  return url;
}

function readToken(): string {
  const tokenFile = process.env.ALPHA_TRADE_MCP_TOKEN_FILE?.trim();
  const token = tokenFile
    ? (() => {
        const mode = statSync(tokenFile).mode;
        if (process.platform !== "win32" && (mode & 0o077) !== 0)
          throw new Error("ALPHA_TRADE_MCP_TOKEN_FILE_PERMISSIONS_INVALID");
        return readFileSync(tokenFile, "utf8").trim();
      })()
    : (process.env.ALPHA_TRADE_MCP_TOKEN?.trim() ?? "");
  if (!TOKEN_RE.test(token)) throw new Error("ALPHA_TRADE_MCP_TOKEN_REQUIRED");
  return token;
}

async function main() {
  const endpoint = requiredUrl();
  const token = readToken();
  let client: Client | undefined;
  let transport: StreamableHTTPClientTransport | undefined;
  let connection: Promise<Client> | undefined;
  const remote = async () => {
    if (!connection) {
      connection = (async () => {
        client = new Client({ name: "alphatrade-stdio-bridge", version: "1.0.0" });
        transport = new StreamableHTTPClientTransport(endpoint, {
          authProvider: { token: async () => token },
          requestInit: { cache: "no-store", redirect: "error" },
        });
        await client.connect(transport);
        return client;
      })();
    }
    return connection;
  };
  const server = new McpServer(
    { name: "AlphaTrade Super Admin", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );
  for (const operation of SUPER_ADMIN_MCP_OPERATIONS) {
    server.registerTool(
      operation.toolName,
      {
        title: operation.summary,
        description: operation.description,
        inputSchema: operation.inputSchema,
        annotations: {
          readOnlyHint: operation.readOnly,
          destructiveHint: !operation.readOnly,
          openWorldHint: false,
        },
      },
      async (input) => {
        const result = await (
          await remote()
        ).callTool({
          name: operation.toolName,
          arguments: input as Record<string, unknown>,
        });
        return {
          content: result.content,
          ...(result.structuredContent ? { structuredContent: result.structuredContent } : {}),
          ...(result.isError ? { isError: true } : {}),
        };
      },
    );
  }
  const handle = serveStdio(() => server, {
    onerror: () => process.stderr.write("AlphaTrade MCP bridge transport error.\n"),
  });
  const close = async () => {
    await handle.close().catch(() => undefined);
    await client?.close().catch(() => undefined);
    await transport?.close().catch(() => undefined);
  };
  process.once("SIGINT", () => void close());
  process.once("SIGTERM", () => void close());
}

main().catch((cause: unknown) => {
  const code =
    cause instanceof Error && /^[A-Z0-9_]+$/.test(cause.message)
      ? cause.message
      : "MCP_BRIDGE_START_FAILED";
  process.stderr.write(`AlphaTrade MCP bridge could not start: ${code}\n`);
  process.exitCode = 1;
});
