import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { SUPER_ADMIN_MCP_OPERATIONS } from "../src/mcp/operations.js";

test("local STDIO bridge starts, initializes, and exposes the reviewed tools", async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", "src/mcp/stdio.ts"],
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    env: {
      ALPHA_TRADE_MCP_URL: "http://127.0.0.1:9/api/auth/mcp",
      ALPHA_TRADE_MCP_TOKEN: `at_mcp_${"s".repeat(43)}`,
      HOME: process.env.HOME ?? "/tmp",
      PATH: process.env.PATH ?? "",
      NODE_ENV: "test",
    },
    stderr: "pipe",
  });
  const client = new Client({ name: "AlphaTrade STDIO test", version: "1.0.0" });
  try {
    await client.connect(transport);
    const listed = await client.listTools();
    assert.deepEqual(
      listed.tools.map((tool) => tool.name).sort(),
      SUPER_ADMIN_MCP_OPERATIONS.map((operation) => operation.toolName).sort(),
    );
  } finally {
    await client.close().catch(() => undefined);
    await transport.close().catch(() => undefined);
  }
});
