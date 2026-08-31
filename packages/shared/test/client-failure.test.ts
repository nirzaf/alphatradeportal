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

import {
  RequestError,
  request,
  requestFile,
  requestFormData,
  requestStream,
} from "../src/api/client";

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

  it("uses the bearer transport for SSE without putting the token in the URL", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("event: notification.changed\ndata: {}\n\n", {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      }),
    );

    await requestStream("/notifications/stream");

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/notifications/stream",
      expect.objectContaining({
        credentials: "include",
        headers: expect.objectContaining({
          Accept: "text/event-stream",
          Authorization: "Bearer test-token",
        }),
      }),
    );
    expect(String(fetchMock.mock.calls[0]?.[0])).not.toContain("test-token");
  });

  it("refreshes the access token once after a stream 401", async () => {
    tokenMocks.getAccessToken.mockResolvedValueOnce("expired").mockResolvedValueOnce("fresh");
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("Unauthorized", { status: 401 }))
      .mockResolvedValueOnce(new Response(": keepalive\n\n", { status: 200 }));

    await requestStream("/notifications/stream");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(tokenMocks.getAccessToken).toHaveBeenLastCalledWith(true);
  });
});
