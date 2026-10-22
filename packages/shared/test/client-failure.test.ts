import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tokenMocks = vi.hoisted(() => ({
  getAccessToken: vi.fn(),
  clearAccessToken: vi.fn(),
  signOut: vi.fn(),
}));
const queryMocks = vi.hoisted(() => ({ resetSessionQueryCache: vi.fn() }));

vi.mock("../src/auth/token-manager", () => ({
  getAccessToken: tokenMocks.getAccessToken,
  clearAccessToken: tokenMocks.clearAccessToken,
}));
vi.mock("../src/auth/auth-client", () => ({
  authClient: { signOut: tokenMocks.signOut },
}));
vi.mock("../src/query/session-cache", () => ({
  resetSessionQueryCache: queryMocks.resetSessionQueryCache,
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
    tokenMocks.clearAccessToken.mockReset();
    tokenMocks.signOut.mockReset().mockResolvedValue(undefined);
    queryMocks.resetSessionQueryCache.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(["top", "data", "detail"])(
    "normalizes %s field errors and retains request identity",
    async (shape) => {
      const errors = [{ field: "localized.ta.name", message: "Too long", code: "string_too_long" }];
      const payload = {
        code: "VALIDATION_ERROR",
        message: "Invalid",
        request_id: "catalog-request",
        ...(shape === "top" ? { errors } : { [shape]: { errors, row: 2 } }),
      };
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify(payload), { status: 422 }),
      );
      try {
        await request("/admin/products/1");
        throw new Error("request must fail");
      } catch (error) {
        expect(error).toBeInstanceOf(RequestError);
        const failure = error as RequestError;
        expect(failure.fieldErrors).toEqual(errors);
        expect(failure.requestId).toBe("catalog-request");
        expect(failure.code).toBe("VALIDATION_ERROR");
      }
    },
  );

  it("keeps JSON defaults overridable and credentials forced", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ id: 7 }), { status: 200 }));

    await expect(
      request<{ id: number }>("/feedback", {
        credentials: "omit",
        headers: { "Content-Type": "application/merge-patch+json" },
      }),
    ).resolves.toEqual({ id: 7 });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/feedback",
      expect.objectContaining({
        credentials: "include",
        headers: expect.objectContaining({
          "Content-Type": "application/merge-patch+json",
          Authorization: "Bearer test-token",
        }),
      }),
    );
  });

  it("allows principal-transition tokens only for the authenticated identity read", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 1 }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 1 }), { status: 200 }));

    await request("/users/me", { allowAuthPrincipalTransition: true });
    expect(tokenMocks.getAccessToken).toHaveBeenLastCalledWith(false, true);

    await request("/orders", { allowAuthPrincipalTransition: true });
    expect(tokenMocks.getAccessToken).toHaveBeenLastCalledWith(false);
  });

  it.each([204, 205])("accepts an empty successful %s response", async (status) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status }));
    await expect(
      request<void>("/notifications/stock-alerts/1", { method: "DELETE" }),
    ).resolves.toBeUndefined();
  });

  it("forces multipart POST without adding a JSON content type", async () => {
    const body = new FormData();
    body.set("message", "hello");
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ accepted: true }), { status: 200 }));

    await expect(
      requestFormData("/feedback", body, { credentials: "omit", method: "PUT" }),
    ).resolves.toEqual({
      accepted: true,
    });

    const requestInit = fetchMock.mock.calls[0]?.[1];
    expect(requestInit).toMatchObject({ method: "POST", body, credentials: "include" });
    expect(requestInit?.headers).not.toHaveProperty("Content-Type");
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

  it("retries one unauthorized response with a forced token refresh", async () => {
    tokenMocks.getAccessToken
      .mockReset()
      .mockResolvedValueOnce("expired")
      .mockResolvedValueOnce("fresh");
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("Unauthorized", { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    await expect(request<{ ok: boolean }>("/private/orders")).resolves.toEqual({ ok: true });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(tokenMocks.getAccessToken).toHaveBeenNthCalledWith(1, false);
    expect(tokenMocks.getAccessToken).toHaveBeenNthCalledWith(2, true);
  });

  it("cleans up after one terminal unauthorized retry", async () => {
    tokenMocks.getAccessToken
      .mockReset()
      .mockResolvedValueOnce("expired")
      .mockResolvedValueOnce("still-expired");
    vi.stubGlobal("window", { location: { href: "" } });
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("Unauthorized", { status: 401 }));

    await expect(request("/private/orders")).rejects.toMatchObject({
      name: "RequestError",
      status: 401,
      message: "Unauthorized",
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(queryMocks.resetSessionQueryCache).toHaveBeenCalledOnce();
    expect(tokenMocks.clearAccessToken).toHaveBeenCalledOnce();
    expect(tokenMocks.signOut).toHaveBeenCalledOnce();
    expect(window.location.href).toBe("/");
  });

  it("suppresses terminal unauthorized session cleanup when requested", async () => {
    vi.stubGlobal("window", { location: { href: "" } });
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("Unauthorized", { status: 401 }));

    await expect(
      request("/analytics/events", { suppressUnauthorizedRedirect: true }),
    ).rejects.toMatchObject({
      status: 401,
    });

    expect(queryMocks.resetSessionQueryCache).not.toHaveBeenCalled();
    expect(tokenMocks.clearAccessToken).not.toHaveBeenCalled();
    expect(tokenMocks.signOut).not.toHaveBeenCalled();
    expect(window.location.href).toBe("");
  });

  it("normalizes abort-like fetch errors without converting them to network errors", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("request cancelled"));

    await expect(request("/catalog")).rejects.toMatchObject({
      name: "AbortError",
      message: "The user aborted a request.",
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
