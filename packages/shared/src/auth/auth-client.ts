import { createAuthClient } from "better-auth/react";
import { jwtClient, phoneNumberClient, twoFactorClient } from "better-auth/client/plugins";
import { API_BASE_URL } from "../api/base-url";
import { parseRetryAfterSeconds, RequestError } from "../api/request-error";
import { resolveAuthBaseURL } from "./base-url";
import { normalizeSriLankanMobile } from "./phone";
import { assertNormalAuthSession } from "./support-session";

const REQUEST_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{7,63}$/;
const ERROR_CODE_RE = /^[A-Z][A-Z0-9_]{0,63}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeRequestId(value: unknown): string | null {
  return typeof value === "string" && REQUEST_ID_RE.test(value.trim()) ? value.trim() : null;
}

function responseRequestId(response: Response): string | null {
  return (
    safeRequestId(response.headers.get("x-request-id")) ??
    safeRequestId(response.headers.get("x-correlation-id"))
  );
}

function normalizeAuthError(
  value: unknown,
  fallbackMessage: string,
  statusOverride?: number,
  requestId: string | null = null,
  retryAfterSeconds: number | null = null,
): RequestError {
  const source = isRecord(value) ? value : {};
  const nestedError = isRecord(source.error) ? source.error : null;
  const candidateStatus = statusOverride ?? source.status;
  const status =
    typeof candidateStatus === "number" &&
    Number.isInteger(candidateStatus) &&
    candidateStatus >= 0 &&
    candidateStatus <= 599
      ? candidateStatus
      : 0;
  const code = [source.code, nestedError?.code, source.error].find(
    (candidate): candidate is string =>
      typeof candidate === "string" && ERROR_CODE_RE.test(candidate),
  );
  const message =
    (typeof source.message === "string" && source.message) ||
    (typeof nestedError?.message === "string" && nestedError.message) ||
    (typeof source.error === "string" && !ERROR_CODE_RE.test(source.error) && source.error) ||
    fallbackMessage;
  const reference =
    safeRequestId(source.request_id) ?? safeRequestId(source.requestId) ?? requestId;

  if (status === 0) {
    return new RequestError(
      "Authentication service is unavailable",
      0,
      "AUTH_TRANSPORT_FAILED",
      null,
      reference,
      retryAfterSeconds,
    );
  }
  return new RequestError(message, status, code ?? null, null, reference, retryAfterSeconds);
}

type AuthResponseMetadata = {
  path: string;
  status: number;
  correlationId: string | null;
};

let lastAuthResponseMetadata: AuthResponseMetadata | null = null;

export function getLastAuthResponseMetadata(): AuthResponseMetadata | null {
  return lastAuthResponseMetadata ? { ...lastAuthResponseMetadata } : null;
}

export const authClient = createAuthClient({
  baseURL: resolveAuthBaseURL(API_BASE_URL),
  fetchOptions: {
    credentials: "include",
    onRequest: () => assertNormalAuthSession(),
    onResponse: ({ response, request }: { response: Response; request: { url: string | URL } }) => {
      const requestUrl = new URL(String(request.url), window.location.origin);
      lastAuthResponseMetadata = {
        path: requestUrl.pathname,
        status: response.status,
        correlationId:
          response.headers.get("x-correlation-id") || response.headers.get("x-request-id"),
      };
    },
  },
  plugins: [jwtClient(), twoFactorClient(), phoneNumberClient()],
});

type AuthClientFetchOptions = NonNullable<Parameters<typeof authClient.phoneNumber.sendOtp>[1]>;

async function authClientRequest(
  send: (fetchOptions: AuthClientFetchOptions) => Promise<{ error: unknown }>,
  fallbackMessage: string,
): Promise<number | null> {
  let requestId: string | null = null;
  let status: number | undefined;
  let retryAfterSeconds: number | null = null;
  try {
    const result = await send({
      onResponse: ({ response }) => {
        status = response.status;
        retryAfterSeconds = parseRetryAfterSeconds(response.headers.get("retry-after"));
        requestId = responseRequestId(response);
      },
    });
    if (result.error)
      throw normalizeAuthError(result.error, fallbackMessage, status, requestId, retryAfterSeconds);
    return retryAfterSeconds;
  } catch (cause) {
    if (cause instanceof RequestError) throw cause;
    throw normalizeAuthError(cause, fallbackMessage, status, requestId, retryAfterSeconds);
  }
}

async function authRequest<T>(
  path: string,
  body?: Record<string, unknown>,
  fallbackMessage = "Authentication request failed",
): Promise<T> {
  assertNormalAuthSession();
  let response: Response;
  try {
    response = await fetch(`${resolveAuthBaseURL(API_BASE_URL)}${path}`, {
      method: "POST",
      credentials: "include",
      ...(body === undefined
        ? {}
        : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch (cause) {
    if (cause instanceof Error && cause.name === "AbortError") throw cause;
    throw normalizeAuthError(cause, fallbackMessage);
  }
  const payload: unknown = await response.json().catch(() => ({}));
  if (!response.ok)
    throw normalizeAuthError(
      payload,
      fallbackMessage,
      response.status,
      responseRequestId(response),
      parseRetryAfterSeconds(response.headers.get("retry-after")),
    );
  return payload as T;
}

export function registerBuyer(input: {
  name: string;
  phoneNumber: string;
  password: string;
  email?: string;
}) {
  const phoneNumber = normalizeSriLankanMobile(input.phoneNumber);
  if (!phoneNumber)
    throw normalizeAuthError({ code: "INVALID_PHONE_NUMBER" }, "INVALID_PHONE_NUMBER", 400);
  return authRequest<{ otpRequired: true; maskedPhoneNumber: string; expiresIn: number }>(
    "/buyer/register",
    {
      ...input,
      phoneNumber,
      email: input.email?.trim().toLowerCase() || undefined,
    },
  );
}

export async function sendPhoneOtp(value: string): Promise<number | null> {
  const phoneNumber = normalizeSriLankanMobile(value);
  if (!phoneNumber)
    throw normalizeAuthError({ code: "INVALID_PHONE_NUMBER" }, "INVALID_PHONE_NUMBER", 400);
  return authClientRequest(
    (fetchOptions) => authClient.phoneNumber.sendOtp({ phoneNumber }, fetchOptions),
    "OTP_SEND_FAILED",
  );
}

export async function verifyPhoneOtp(
  value: string,
  code: string,
  updatePhoneNumber = false,
): Promise<void> {
  const phoneNumber = normalizeSriLankanMobile(value);
  if (!phoneNumber)
    throw normalizeAuthError({ code: "INVALID_PHONE_NUMBER" }, "INVALID_PHONE_NUMBER", 400);
  await authClientRequest(
    (fetchOptions) =>
      authClient.phoneNumber.verify({ phoneNumber, code, updatePhoneNumber }, fetchOptions),
    "INVALID_OTP",
  );
}

export async function requestPhonePasswordReset(value: string): Promise<number | null> {
  const phoneNumber = normalizeSriLankanMobile(value);
  if (!phoneNumber)
    throw normalizeAuthError({ code: "INVALID_PHONE_NUMBER" }, "INVALID_PHONE_NUMBER", 400);
  return authClientRequest(
    (fetchOptions) => authClient.phoneNumber.requestPasswordReset({ phoneNumber }, fetchOptions),
    "OTP_SEND_FAILED",
  );
}

export async function resetPasswordByPhone(
  value: string,
  otp: string,
  newPassword: string,
): Promise<void> {
  const phoneNumber = normalizeSriLankanMobile(value);
  if (!phoneNumber)
    throw normalizeAuthError({ code: "INVALID_PHONE_NUMBER" }, "INVALID_PHONE_NUMBER", 400);
  await authClientRequest(
    (fetchOptions) =>
      authClient.phoneNumber.resetPassword({ phoneNumber, otp, newPassword }, fetchOptions),
    "PASSWORD_RESET_FAILED",
  );
}

export function requestBuyerEmailVerification(
  email: string,
): Promise<{ ok: true; email: string; expiresIn: number }> {
  const normalizedEmail = email.trim().toLowerCase();
  return authRequest<{ ok: true; email: string; expiresIn: number }>("/buyer/add-email", {
    email: normalizedEmail,
    callbackURL: window.location.origin,
  });
}

export async function requestSuperAdminOtp(): Promise<{
  expiresIn: number;
  resendAfterSeconds: number;
}> {
  return authRequest("/super-admin/request-otp", undefined, "Unable to send verification code");
}

export async function verifySuperAdminOtp(code: string): Promise<{ elevatedUntil: number }> {
  return authRequest("/super-admin/verify-otp", { code }, "Invalid verification code");
}

export async function completeStaffPassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  await authRequest("/catalog-staff/complete-password", { currentPassword, newPassword });
}

export async function requestAdminOtp(): Promise<{
  expiresIn: number;
  resendAfterSeconds: number;
}> {
  return authRequest("/admin/request-otp", undefined, "Unable to send verification code");
}

export async function verifyAdminOtp(code: string): Promise<void> {
  await authRequest("/admin/verify-otp", { code }, "Invalid verification code");
}
