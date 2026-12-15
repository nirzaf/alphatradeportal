import { beforeEach, describe, expect, it, vi } from "vitest";

const authMocks = vi.hoisted(() => ({
  sendOtp: vi.fn(),
  verify: vi.fn(),
  requestPasswordReset: vi.fn(),
  resetPassword: vi.fn(),
  createAuthClient: vi.fn(),
}));

vi.mock("better-auth/react", () => ({
  createAuthClient: (options: unknown) => {
    authMocks.createAuthClient(options);
    return {
      phoneNumber: {
        sendOtp: authMocks.sendOtp,
        verify: authMocks.verify,
        requestPasswordReset: authMocks.requestPasswordReset,
        resetPassword: authMocks.resetPassword,
      },
    };
  },
}));

vi.mock("better-auth/client/plugins", () => ({
  jwtClient: vi.fn(() => ({})),
  phoneNumberClient: vi.fn(() => ({})),
  twoFactorClient: vi.fn(() => ({})),
}));

vi.mock("../src/auth/support-session", () => ({
  assertNormalAuthSession: vi.fn(),
}));

import { RequestError } from "../src/api/request-error";
import {
  authClient,
  registerBuyer,
  requestAdminOtp,
  requestSuperAdminOtp,
  requestPhonePasswordReset,
  resetPasswordByPhone,
  sendPhoneOtp,
  verifyAdminOtp,
  verifyPhoneOtp,
  verifySuperAdminOtp,
} from "../src/auth/auth-client";

const initializedWithoutCycle = authMocks.createAuthClient.mock.calls.length === 1;

beforeEach(() => {
  authMocks.sendOtp.mockReset();
  authMocks.verify.mockReset();
  authMocks.requestPasswordReset.mockReset();
  authMocks.resetPassword.mockReset();
  vi.unstubAllGlobals();
});

function responseWithRequestId(requestId: string): Response {
  return new Response(null, {
    status: 400,
    headers: { "x-correlation-id": requestId },
  });
}

describe("auth client error metadata", () => {
  it("initializes without importing the HTTP client back into auth", () => {
    expect(initializedWithoutCycle).toBe(true);
    expect(authClient.phoneNumber).toBeDefined();
  });

  it("normalizes manual OTP failures with response status, code, and reference", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ error: { message: "Too many attempts", code: "TOO_MANY_ATTEMPTS" } }),
            { status: 429, headers: { "x-request-id": "admin-otp-ref-123456" } },
          ),
        ),
    );

    const cause = await requestAdminOtp().catch((error: unknown) => error);

    expect(cause).toBeInstanceOf(RequestError);
    expect(cause).toMatchObject({
      status: 429,
      code: "TOO_MANY_ATTEMPTS",
      requestId: "admin-otp-ref-123456",
      kind: "validation",
      message: "Too many attempts",
    });
  });

  it("normalizes Super Admin request and Admin/Super Admin verification failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: "OTP_DELIVERY_UNAVAILABLE" }), {
            status: 503,
            headers: { "x-request-id": "super-admin-request-12345" },
          }),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: "ADMIN_MFA_REQUIRED" }), {
            status: 400,
            headers: { "x-request-id": "admin-verify-ref-123456" },
          }),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { code: "INVALID_OTP" } }), {
            status: 422,
            headers: { "x-request-id": "super-verify-ref-12345" },
          }),
        ),
    );

    const [requestCause, adminCause, superAdminCause] = await Promise.all([
      requestSuperAdminOtp().catch((error: unknown) => error),
      verifyAdminOtp("123456").catch((error: unknown) => error),
      verifySuperAdminOtp("654321").catch((error: unknown) => error),
    ]);

    expect(requestCause).toMatchObject({
      status: 503,
      code: "OTP_DELIVERY_UNAVAILABLE",
      requestId: "super-admin-request-12345",
    });
    expect(adminCause).toMatchObject({
      status: 400,
      code: "ADMIN_MFA_REQUIRED",
      requestId: "admin-verify-ref-123456",
    });
    expect(superAdminCause).toMatchObject({
      status: 422,
      code: "INVALID_OTP",
      requestId: "super-verify-ref-12345",
    });
  });

  it("keeps concurrent SDK OTP errors attached to their own response references", async () => {
    authMocks.sendOtp.mockImplementation(async (_input, options) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      options.onResponse({
        response: new Response(null, {
          status: 429,
          headers: {
            "x-request-id": "otp-send-ref-123456",
            "retry-after": "12",
          },
        }),
      });
      return {
        data: null,
        error: { status: 429, code: "TOO_MANY_ATTEMPTS", message: "Wait before trying again" },
      };
    });
    authMocks.verify.mockImplementation(async (_input, options) => {
      options.onResponse({ response: responseWithRequestId("otp-verify-ref-12345") });
      await new Promise((resolve) => setTimeout(resolve, 0));
      return {
        data: null,
        error: {
          status: 400,
          error: { code: "INVALID_OTP", message: "Invalid verification code" },
        },
      };
    });

    const [sendCause, verifyCause] = await Promise.all([
      sendPhoneOtp("0771234567").catch((error: unknown) => error),
      verifyPhoneOtp("0719876543", "123456").catch((error: unknown) => error),
    ]);

    expect(sendCause).toMatchObject({
      status: 429,
      code: "TOO_MANY_ATTEMPTS",
      requestId: "otp-send-ref-123456",
      retryAfterSeconds: 12,
    });
    expect(verifyCause).toMatchObject({
      status: 400,
      code: "INVALID_OTP",
      requestId: "otp-verify-ref-12345",
    });
  });

  it("distinguishes local phone validation from transport failure", async () => {
    const invalidPhone = await sendPhoneOtp("not a phone number").catch((error: unknown) => error);
    expect(invalidPhone).toMatchObject({
      status: 400,
      code: "INVALID_PHONE_NUMBER",
      kind: "validation",
    });
    expect(authMocks.sendOtp).not.toHaveBeenCalled();

    authMocks.sendOtp.mockResolvedValueOnce({
      data: null,
      error: { status: 0, statusText: "Fetch Error", message: "Failed to fetch" },
    });
    const sdkTransport = await sendPhoneOtp("0771234567").catch((error: unknown) => error);
    expect(sdkTransport).toMatchObject({
      status: 0,
      code: "AUTH_TRANSPORT_FAILED",
      kind: "network",
      requestId: null,
    });

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const transport = await requestAdminOtp().catch((error: unknown) => error);
    expect(transport).toMatchObject({
      status: 0,
      code: "AUTH_TRANSPORT_FAILED",
      kind: "network",
      requestId: null,
      message: "Authentication service is unavailable",
    });
  });

  it("marks all local phone errors as validation and exercises both reset SDK calls", async () => {
    const invalidPhone = await Promise.all([
      Promise.resolve()
        .then(() =>
          registerBuyer({ email: "buyer@example.org", phoneNumber: "invalid", password: "secret" }),
        )
        .catch((error: unknown) => error),
      verifyPhoneOtp("invalid", "123456").catch((error: unknown) => error),
      requestPhonePasswordReset("invalid").catch((error: unknown) => error),
      resetPasswordByPhone("invalid", "123456", "new-secret").catch((error: unknown) => error),
    ]);

    for (const error of invalidPhone) {
      expect(error).toBeInstanceOf(RequestError);
      expect(error).toMatchObject({
        status: 400,
        code: "INVALID_PHONE_NUMBER",
        kind: "validation",
      });
    }
    expect(authMocks.verify).not.toHaveBeenCalled();
    expect(authMocks.requestPasswordReset).not.toHaveBeenCalled();
    expect(authMocks.resetPassword).not.toHaveBeenCalled();

    authMocks.requestPasswordReset.mockResolvedValueOnce({ data: null, error: null });
    authMocks.resetPassword.mockResolvedValueOnce({ data: null, error: null });
    await expect(requestPhonePasswordReset("0771234567")).resolves.toBeNull();
    await expect(
      resetPasswordByPhone("0719876543", "123456", "new-secret"),
    ).resolves.toBeUndefined();
    expect(authMocks.requestPasswordReset).toHaveBeenCalledOnce();
    expect(authMocks.resetPassword).toHaveBeenCalledOnce();
  });
});
