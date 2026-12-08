import { afterEach, describe, expect, it, vi } from "vitest";
import { RequestError } from "@alphatrade/shared/api";
import { createMcpAccessToken, listMcpAccessTokens } from "@/api/mcpAccess";

describe("Super Admin MCP access API response handling", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("classifies an unreadable successful mutation receipt as an uncertain outcome", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: vi.fn().mockRejectedValue(new SyntaxError("invalid JSON")),
      }),
    );

    await expect(createMcpAccessToken("Codex on my Mac")).rejects.toMatchObject({
      name: "RequestError",
      status: 200,
      code: "MCP_ACCESS_RESPONSE_INVALID",
    });
  });

  it("rejects a successful response with a non-object body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, status: 200, json: vi.fn().mockResolvedValue(null) }),
    );

    const request = listMcpAccessTokens();
    await expect(request).rejects.toBeInstanceOf(RequestError);
    await expect(request).rejects.toMatchObject({
      code: "MCP_ACCESS_RESPONSE_INVALID",
    });
  });
});
