import { createAuthClient } from "better-auth/react";
import { jwtClient, phoneNumberClient, twoFactorClient } from "better-auth/client/plugins";
import { API_BASE_URL } from "../api/base-url";
import { resolveAuthBaseURL } from "./base-url";
import { normalizeSriLankanMobile } from "./phone";
import { assertNormalAuthSession } from "./support-session";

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

async function authRequest<T>(path: string, body: Record<string, unknown>): Promise<T> {
  assertNormalAuthSession();
  const response = await fetch(`${resolveAuthBaseURL(API_BASE_URL)}${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(
      payload.error?.message || payload.error || payload.message || "Authentication request failed",
    ) as Error & { status?: number; code?: string };
    error.status = response.status;
    error.code = payload.code || payload.error?.code || payload.error;
    throw error;
  }
  return payload as T;
}

export function registerBuyer(input: {
  name: string;
  phoneNumber: string;
  password: string;
  email?: string;
}) {
  const phoneNumber = normalizeSriLankanMobile(input.phoneNumber);
  if (!phoneNumber) throw new Error("INVALID_PHONE_NUMBER");
  return authRequest<{ otpRequired: true; maskedPhoneNumber: string; expiresIn: number }>(
    "/buyer/register",
    {
      ...input,
      phoneNumber,
      email: input.email?.trim().toLowerCase() || undefined,
    },
  );
}

export async function sendPhoneOtp(value: string): Promise<void> {
  const phoneNumber = normalizeSriLankanMobile(value);
  if (!phoneNumber) throw new Error("INVALID_PHONE_NUMBER");
  const result = await authClient.phoneNumber.sendOtp({ phoneNumber });
  if (result.error) throw new Error(result.error.message || "OTP_SEND_FAILED");
}

export async function verifyPhoneOtp(
  value: string,
  code: string,
  updatePhoneNumber = false,
): Promise<void> {
  const phoneNumber = normalizeSriLankanMobile(value);
  if (!phoneNumber) throw new Error("INVALID_PHONE_NUMBER");
  const result = await authClient.phoneNumber.verify({ phoneNumber, code, updatePhoneNumber });
  if (result.error) throw new Error(result.error.message || "INVALID_OTP");
}

export async function requestPhonePasswordReset(value: string): Promise<void> {
  const phoneNumber = normalizeSriLankanMobile(value);
  if (!phoneNumber) throw new Error("INVALID_PHONE_NUMBER");
  const result = await authClient.phoneNumber.requestPasswordReset({ phoneNumber });
  if (result.error) throw new Error(result.error.message || "OTP_SEND_FAILED");
}

export async function resetPasswordByPhone(
  value: string,
  otp: string,
  newPassword: string,
): Promise<void> {
  const phoneNumber = normalizeSriLankanMobile(value);
  if (!phoneNumber) throw new Error("INVALID_PHONE_NUMBER");
  const result = await authClient.phoneNumber.resetPassword({ phoneNumber, otp, newPassword });
  if (result.error) throw new Error(result.error.message || "PASSWORD_RESET_FAILED");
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

export async function requestSuperAdminOtp(): Promise<{ expiresIn: number }> {
  assertNormalAuthSession();
  const response = await fetch(`${resolveAuthBaseURL(API_BASE_URL)}/super-admin/request-otp`, {
    method: "POST",
    credentials: "include",
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Unable to send verification code");
  return body;
}

export async function verifySuperAdminOtp(code: string): Promise<{ elevatedUntil: number }> {
  assertNormalAuthSession();
  const response = await fetch(`${resolveAuthBaseURL(API_BASE_URL)}/super-admin/verify-otp`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Invalid verification code");
  return body;
}

export async function completeStaffPassword(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  await authRequest("/catalog-staff/complete-password", { currentPassword, newPassword });
}

export async function requestAdminOtp(): Promise<{ expiresIn: number }> {
  assertNormalAuthSession();
  const response = await fetch(`${resolveAuthBaseURL(API_BASE_URL)}/admin/request-otp`, {
    method: "POST",
    credentials: "include",
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Unable to send verification code");
  return body;
}

export async function verifyAdminOtp(code: string): Promise<void> {
  assertNormalAuthSession();
  const response = await fetch(`${resolveAuthBaseURL(API_BASE_URL)}/admin/verify-otp`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Invalid verification code");
}
