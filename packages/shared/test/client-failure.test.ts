import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tokenMocks = vi.hoisted(() => ({
  getAccessToken: vi.fn(),
  clearAccessToken: vi.fn(),
  signOut: vi.fn(),
}));
const queryMocks = vi.hoisted(() => ({ resetSessionQueryCache: vi.fn() }));
const supportMocks = vi.hoisted(() => ({
  expireSupportSession: vi.fn(),
  isSupportSession: vi.fn(),
}));
const updateMocks = vi.hoisted(() => ({ complete: vi.fn(), outcomeUnknown: vi.fn() }));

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
vi.mock("../src/auth/support-session", () => supportMocks);
vi.mock("../src/pwa/update-registry", () => ({
  beginUpdateWrite: vi.fn(async () => updateMocks),
}));

import {
  RequestError,
  request,
  requestFile,
  requestFormData,
  requestStream,
} from "../src/api/client";
import { RequestError as PublicRequestError } from "../src/api";
import { RequestError as LeafRequestError } from "../src/api/request-error";
import { getFeedbackDiagnosticsSnapshot, resetClientDiagnosticsForTests } from "../src/diagnostics";

describe("shared API failure diagnostics", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    tokenMocks.getAccessToken.mockReset().mockResolvedValue("test-token");
    tokenMocks.clearAccessToken.mockReset();
    tokenMocks.signOut.mockReset().mockResolvedValue(undefined);
    queryMocks.resetSessionQueryCache.mockReset().mockResolvedValue(undefined);
    supportMocks.expireSupportSession.mockReset();
    supportMocks.isSupportSession.mockReset().mockReturnValue(false);
    updateMocks.complete.mockReset();
    updateMocks.outcomeUnknown.mockReset();
    resetClientDiagnosticsForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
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
        new Response(JSON.stringify(payload), {
          status: 422,
          headers: { "x-request-id": "header-request" },
        }),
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

  it.each([204, 205])("accepts an empty successful multipart %s response", async (status) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status }));
    await expect(requestFormData<void>("/feedback", new FormData())).resolves.toBeUndefined();
  });

  it.each([204, 205])("accepts an empty successful file %s response", async (status) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status }));
    const file = await requestFile("/reports/export");
    expect(file.blob.size).toBe(0);
    expect(file.filename).toBeNull();
  });

  it("keeps RequestError as the same constructor from the dependency-free leaf", () => {
    expect(RequestError).toBe(LeafRequestError);
    expect(PublicRequestError).toBe(LeafRequestError);
    expect(new RequestError("legacy constructor").retryAfterSeconds).toBeNull();
  });

  it.each([
    ["0", 0],
    ["120", 120],
    ["86400", 86400],
  ])("retains a valid Retry-After delay of %s seconds", async (header, seconds) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("{}", { status: 429, headers: { "Retry-After": header } }),
    );

    await expect(request("/throttled")).rejects.toMatchObject({
      status: 429,
      retryAfterSeconds: seconds,
    });
  });

  it.each([
    ["Wed, 21 Oct 2015 07:28:00 GMT", 60],
    ["Wednesday, 21-Oct-15 07:28:00 GMT", 60],
    ["Wed Oct 21 07:28:00 2015", 60],
  ])("converts HTTP date Retry-After %s using the current clock", async (header, seconds) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("Wed, 21 Oct 2015 07:27:00.500 GMT"));
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("{}", { status: 429, headers: { "Retry-After": header } }),
    );

    await expect(request("/throttled")).rejects.toMatchObject({
      status: 429,
      retryAfterSeconds: seconds,
    });
  });

  it.each(["-1", "1.5", "Infinity", "86401", "9".repeat(400), "tomorrow", "2015-10-21T07:28:00Z"])(
    "omits invalid Retry-After metadata for %s",
    async (header) => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response("{}", { status: 429, headers: { "Retry-After": header } }),
      );

      await expect(request("/throttled")).rejects.toMatchObject({
        status: 429,
        retryAfterSeconds: null,
      });
    },
  );

  it.each([
    ["Wed, 21 Oct 2015 07:26:59 GMT", "past HTTP date"],
    ["not-a-date", "malformed date"],
    ["Fri, 32 Feb 2027 07:28:00 GMT", "unparseable calendar date"],
    ["Fri, 30 Feb 2027 07:28:00 GMT", "invalid calendar date"],
  ])("omits Retry-After for a %s", async (header) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("Wed, 21 Oct 2015 07:27:00 GMT"));
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("{}", { status: 429, headers: { "Retry-After": header } }),
    );

    await expect(request("/throttled")).rejects.toMatchObject({
      status: 429,
      retryAfterSeconds: null,
    });
  });

  it("omits Retry-After metadata when the response has no header", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 429 }));

    await expect(request("/throttled")).rejects.toMatchObject({
      status: 429,
      retryAfterSeconds: null,
    });
  });

  it("does not automatically retry a throttled mutation", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("{}", { status: 429, headers: { "Retry-After": "1" } }));

    await expect(request("/orders", { method: "POST" })).rejects.toMatchObject({
      status: 429,
      retryAfterSeconds: 1,
    });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each(["json", "file", "multipart"] as const)(
    "normalizes non-object HTTP error bodies for the %s transport",
    async (transport) => {
      const call = () => {
        if (transport === "file") return requestFile("/feedback/1/attachment/1");
        if (transport === "multipart") return requestFormData("/feedback", new FormData());
        return request("/feedback", { method: "POST" });
      };
      const cases = [
        { body: "null", status: 422 },
        { body: "17", status: 422 },
        { body: "[]", status: 422 },
        { body: "", status: 422 },
        { body: "not-json", status: 422 },
        { body: "<html>gateway error</html>", status: 502 },
      ];

      for (const { body, status } of cases) {
        vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
          new Response(body, { status, headers: { "x-request-id": "failed-request" } }),
        );
        await expect(call()).rejects.toMatchObject({
          name: "RequestError",
          status,
          requestId: "failed-request",
          message:
            transport === "file"
              ? "File request failed"
              : transport === "multipart"
                ? "Upload failed"
                : "Request failed",
        });
      }
    },
  );

  it("normalizes unreadable successful JSON and multipart responses with request identity", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response("not-json", { status: 200, headers: { "x-request-id": "read-request" } }),
      )
      .mockResolvedValueOnce(
        new Response("not-json", {
          status: 200,
          headers: { "x-correlation-id": "write-request" },
        }),
      );

    await expect(request("/catalog")).rejects.toMatchObject({
      name: "RequestError",
      status: 200,
      code: "RESPONSE_UNREADABLE",
      requestId: "read-request",
      message: "The server response could not be read.",
    });
    await expect(requestFormData("/feedback", new FormData())).rejects.toMatchObject({
      name: "RequestError",
      status: 200,
      code: "RESPONSE_UNREADABLE",
      requestId: "write-request",
    });
    expect(updateMocks.outcomeUnknown).toHaveBeenCalledOnce();
  });

  it("keeps an unreadable successful mutation unconfirmed without sending a second write", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response("not-json", { status: 200, headers: { "x-request-id": "write-ref-1234" } }),
      );
    const body = JSON.stringify({ items: [{ product_id: 7, quantity: 2 }] });

    await expect(
      request("/orders", {
        method: "POST",
        headers: { "Idempotency-Key": "order-write-identity" },
        body,
      }),
    ).rejects.toMatchObject({ status: 200, code: "RESPONSE_UNREADABLE" });

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: "POST",
      body,
      headers: expect.objectContaining({ "Idempotency-Key": "order-write-identity" }),
    });
    expect(updateMocks.outcomeUnknown).toHaveBeenCalledOnce();
  });

  it("normalizes unreadable successful file responses without exposing decoder text", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("file", { status: 200, headers: { "x-request-id": "file-request" } }),
    );
    vi.spyOn(Response.prototype, "blob").mockRejectedValueOnce(
      new TypeError("private decoder detail"),
    );

    await expect(requestFile("/reports/export")).rejects.toMatchObject({
      name: "RequestError",
      status: 200,
      code: "RESPONSE_UNREADABLE",
      requestId: "file-request",
      message: "The server response could not be read.",
    });
  });

  it("keeps request identity tied to each concurrent failed response", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async (input) =>
        new Response("{}", {
          status: 502,
          headers: {
            "x-request-id": String(input).includes("/first")
              ? "first-request-id"
              : "second-request-id",
          },
        }),
    );

    const results = await Promise.allSettled([request("/first"), request("/second")]);

    expect(results[0]).toMatchObject({
      status: "rejected",
      reason: expect.objectContaining({ requestId: "first-request-id" }),
    });
    expect(results[1]).toMatchObject({
      status: "rejected",
      reason: expect.objectContaining({ requestId: "second-request-id" }),
    });
  });

  it("omits malformed IDs and falls back to the next safe response identity", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ request_id: "buyer@example.test" }), {
          status: 422,
          headers: {
            "x-request-id": "invalid request id",
            "x-correlation-id": "safe-correlation-id",
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ request_id: "malformed id" }), { status: 422 }),
      );

    await expect(request("/invalid-id")).rejects.toMatchObject({
      requestId: "safe-correlation-id",
    });
    await expect(request("/missing-id")).rejects.toMatchObject({ requestId: null });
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
      .mockResolvedValueOnce(
        new Response("Unauthorized", {
          status: 401,
          headers: { "x-request-id": "refresh-attempt-id" },
        }),
      )
      .mockResolvedValueOnce(
        new Response("Unauthorized", {
          status: 401,
          headers: { "x-correlation-id": "terminal-attempt-id" },
        }),
      );

    await expect(request("/private/orders")).rejects.toMatchObject({
      name: "RequestError",
      status: 401,
      message: "Unauthorized",
      requestId: "terminal-attempt-id",
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(queryMocks.resetSessionQueryCache).toHaveBeenCalledOnce();
    expect(tokenMocks.clearAccessToken).toHaveBeenCalledOnce();
    expect(tokenMocks.signOut).toHaveBeenCalledOnce();
    expect(window.location.href).toBe("/");
    expect(
      getFeedbackDiagnosticsSnapshot("/", "not_available").events.at(-1)?.request?.requestId,
    ).toBe("terminal-attempt-id");
  });

  it("retains support-session response identity without changing session cleanup", async () => {
    supportMocks.isSupportSession.mockReturnValue(true);
    vi.stubGlobal("window", {
      location: { href: "", origin: "https://app.example.test", pathname: "/" },
    });
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("Unauthorized", {
        status: 401,
        headers: { "x-request-id": "support-request-id" },
      }),
    );

    await expect(request("/support/orders")).rejects.toMatchObject({
      name: "RequestError",
      status: 401,
      message: "Support session ended",
      requestId: "support-request-id",
    });

    expect(fetchMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ credentials: "omit" }),
    );
    expect(supportMocks.expireSupportSession).toHaveBeenCalledOnce();
    expect(queryMocks.resetSessionQueryCache).toHaveBeenCalledOnce();
    expect(tokenMocks.clearAccessToken).not.toHaveBeenCalled();
    expect(tokenMocks.signOut).not.toHaveBeenCalled();
    expect(window.location.href).toBe("");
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

  it("keeps a dispatched write abort unknown while read cancellation stays quiet", async () => {
    const readController = new AbortController();
    const writeController = new AbortController();
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementationOnce(async () => {
        readController.abort();
        throw new DOMException("The user aborted a request.", "AbortError");
      })
      .mockImplementationOnce(async () => {
        writeController.abort();
        throw new DOMException("The user aborted a request.", "AbortError");
      });

    await expect(request("/catalog", { signal: readController.signal })).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(updateMocks.outcomeUnknown).not.toHaveBeenCalled();

    await expect(
      request("/orders", {
        method: "POST",
        body: JSON.stringify({ items: [] }),
        signal: writeController.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(updateMocks.complete).not.toHaveBeenCalled();
    expect(updateMocks.outcomeUnknown).toHaveBeenCalledOnce();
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
