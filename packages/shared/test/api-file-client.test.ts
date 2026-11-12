import { beforeEach, describe, expect, it, vi } from "vitest";

const tokenMocks = vi.hoisted(() => ({
  getAccessToken: vi.fn(),
  clearAccessToken: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock("../src/auth/token-manager", () => ({
  getAccessToken: tokenMocks.getAccessToken,
  clearAccessToken: tokenMocks.clearAccessToken,
}));
vi.mock("../src/auth/auth-client", () => ({
  authClient: { signOut: tokenMocks.signOut },
}));

import { requestFile } from "../src/api/client";

describe("requestFile", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    tokenMocks.getAccessToken.mockReset().mockResolvedValue("buyer-jwt");
  });

  it("uses the bearer token and returns PDF metadata", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("%PDF-test", {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": 'inline; filename="Invoice-AT-123.pdf"',
          "X-Request-ID": "invoice-file-123",
        },
      }),
    );

    const result = await requestFile("/orders/AT-123/invoice");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/orders/AT-123/invoice",
      expect.objectContaining({
        credentials: "include",
        headers: expect.objectContaining({ Authorization: "Bearer buyer-jwt" }),
      }),
    );
    expect(fetchMock.mock.calls[0]?.[1]?.headers).not.toHaveProperty("Content-Type");
    expect(result.filename).toBe("Invoice-AT-123.pdf");
    expect(result.blob.type).toBe("application/pdf");
    expect(result.requestId).toBe("invoice-file-123");
  });

  it("refreshes the access token once after a 401", async () => {
    tokenMocks.getAccessToken.mockResolvedValueOnce("expired").mockResolvedValueOnce("fresh");
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: "Unauthorized" }), { status: 401 }),
      )
      .mockResolvedValueOnce(new Response("%PDF-test", { status: 200 }));

    await requestFile("/orders/AT-123/invoice");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(tokenMocks.getAccessToken).toHaveBeenLastCalledWith(true);
  });

  it("decodes UTF-8 filenames from Content-Disposition", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("%PDF-test", {
        status: 200,
        headers: {
          "Content-Disposition": "attachment; filename*=UTF-8''Invoice%20r%C3%A9sum%C3%A9.pdf",
          "X-Request-ID": "https://private.example/invoice",
        },
      }),
    );

    await expect(requestFile("/orders/AT-123/invoice")).resolves.toMatchObject({
      filename: "Invoice résumé.pdf",
      requestId: null,
    });
  });
});
