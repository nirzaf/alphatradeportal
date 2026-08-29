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

import { RequestError, request, requestFile, requestFormData } from "../src/api/client";

describe("shared API failure diagnostics", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    tokenMocks.getAccessToken.mockReset().mockResolvedValue("test-token");
    tokenMocks.signOut.mockReset().mockResolvedValue(undefined);
  });

  it("converts network and structured API failures into RequestError instances", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("offline"));
    await expect(request("/feedback")).rejects.toMatchObject({
      name: "RequestError",
      kind: "network",
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          detail: { code: "FEEDBACK_INVALID", message: "Invalid feedback", extra: true },
          request_id: "request-1",
        }),
        { status: 422 },
      ),
    );
    await expect(request("/feedback", { method: "POST" })).rejects.toMatchObject({
      code: "FEEDBACK_INVALID",
      requestId: "request-1",
      status: 422,
      kind: "validation",
    });
  });

  it("diagnoses file network and server failures", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("offline"));
    await expect(requestFile("/feedback/1/attachment/1")).rejects.toBeInstanceOf(RequestError);

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          message: "Attachment unavailable",
          code: "FEEDBACK_ATTACHMENT_UNAVAILABLE",
        }),
        { status: 404 },
      ),
    );
    await expect(requestFile("/feedback/1/attachment/1")).rejects.toMatchObject({
      code: "FEEDBACK_ATTACHMENT_UNAVAILABLE",
      status: 404,
    });
  });

  it("diagnoses multipart network and server failures", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("offline"));
    await expect(requestFormData("/feedback", new FormData())).rejects.toBeInstanceOf(RequestError);

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "DIAGNOSTICS_INVALID" }), { status: 422 }),
    );
    await expect(requestFormData("/feedback", new FormData())).rejects.toMatchObject({
      code: "DIAGNOSTICS_INVALID",
      status: 422,
    });
  });
});
