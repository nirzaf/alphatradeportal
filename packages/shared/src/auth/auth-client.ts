import { createAuthClient } from "better-auth/react";
import { jwtClient, phoneNumberClient, twoFactorClient } from "better-auth/client/plugins";
import { API_BASE_URL } from "../api/base-url";
import { normalizeSriLankanMobile } from "./phone";

type AuthResponseMetadata = {
  path: string;
  status: number;
  correlationId: string | null;
};

let lastAuthResponseMetadata: AuthResponseMetadata | null = null;

export function getLastAuthResponseMetadata(): AuthResponseMetadata | null {
  return lastAuthResponseMetadata ? { ...lastAuthResponseMetadata } : null;
}

// Better Auth's generated client plugin types currently expose incompatible
// generic signatures between the React and browser plugin entrypoints.
// better-auth requires an absolute baseURL when one is provided explicitly
// (its window.location.origin fallback only applies when baseURL is omitted).
// When the configured API base is a relative path (dev server / same-origin
// reverse proxy), resolve it against the current origin so createAuthClient
// accepts it. An absolute VITE_API_URL is used as-is.
function resolveAuthBaseURL(base: string): string {
  const normalized = base.replace(/\/+$/, "");
  if (/^https?:\/\//i.test(normalized)) return `${normalized}/auth`;
  if (typeof window === "undefined" || !window.location?.origin) {
    throw new Error(
      "Cannot resolve auth base URL: set an absolute VITE_API_URL or run in a browser context",
    );
  }
  return `${window.location.origin}${normalized.startsWith("/") ? "" : "/"}${normalized}/auth`;
}

export const authClient: any = createAuthClient({
  baseURL: resolveAuthBaseURL(API_BASE_URL),
  fetchOptions: {
    credentials: "include",
    onResponse: ({ response, request }: { response: Response; request: { url: string | URL } }) => {
      const requestUrl = new URL(String(request.url), window.location.origin);
      lastAuthResponseMetadata = {
        path: requestUrl.pathname,
        status: response.status,
        correlationId: response.headers.get("x-correlation-id") || response.headers.get("x-request-id"),
      };
    },
  },
  plugins: [jwtClient() as any, twoFactorClient() as any, phoneNumberClient() as any],
});

async function authRequest<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(`${resolveAuthBaseURL(API_BASE_URL)}${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error?.message || payload.error || payload.message || "Authentication request failed") as Error & { status?: number; code?: string };
    error.status = response.status;
    error.code = payload.code || payload.error?.code || payload.error;
    throw error;
  }
  return payload as T;
}

export function registerBuyer(input: { name: string; phoneNumber: string; password: string; email?: string }) {
  const phoneNumber = normalizeSriLankanMobile(input.phoneNumber);
  if (!phoneNumber) throw new Error("INVALID_PHONE_NUMBER");
  return authRequest<{ otpRequired: true; maskedPhoneNumber: string; expiresIn: number }>("/buyer/register", {
    ...input,
    phoneNumber,
    email: input.email?.trim().toLowerCase() || undefined,
  });
}

export async function sendPhoneOtp(value: string): Promise<void> {
  const phoneNumber = normalizeSriLankanMobile(value);
  if (!phoneNumber) throw new Error("INVALID_PHONE_NUMBER");
  const result = await authClient.phoneNumber.sendOtp({ phoneNumber });
  if (result.error) throw new Error(result.error.message || "OTP_SEND_FAILED");
}

export async function verifyPhoneOtp(value: string, code: string, updatePhoneNumber = false): Promise<void> {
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

export async function resetPasswordByPhone(value: string, otp: string, newPassword: string): Promise<void> {
  const phoneNumber = normalizeSriLankanMobile(value);
  if (!phoneNumber) throw new Error("INVALID_PHONE_NUMBER");
  const result = await authClient.phoneNumber.resetPassword({ phoneNumber, otp, newPassword });
  if (result.error) throw new Error(result.error.message || "PASSWORD_RESET_FAILED");
}

export function requestBuyerEmailVerification(email: string): Promise<{ ok: true; email: string; expiresIn: number }> {
  const normalizedEmail = email.trim().toLowerCase();
  return authRequest<{ ok: true; email: string; expiresIn: number }>("/buyer/add-email", {
    email: normalizedEmail,
    callbackURL: window.location.origin,
  });
}

export async function requestSuperAdminOtp(): Promise<{ expiresIn: number }> {
  const response = await fetch(`${resolveAuthBaseURL(API_BASE_URL)}/super-admin/request-otp`, { method: "POST", credentials: "include" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Unable to send verification code");
  return body;
}

export async function verifySuperAdminOtp(code: string): Promise<{ elevatedUntil: number }> {
  const response = await fetch(`${resolveAuthBaseURL(API_BASE_URL)}/super-admin/verify-otp`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Invalid verification code");
  return body;
}

export async function requestAdminOtp(): Promise<{ expiresIn: number }> {
  const response = await fetch(`${resolveAuthBaseURL(API_BASE_URL)}/admin/request-otp`, { method: "POST", credentials: "include" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Unable to send verification code");
  return body;
}

export async function verifyAdminOtp(code: string): Promise<void> {
  const response = await fetch(`${resolveAuthBaseURL(API_BASE_URL)}/admin/verify-otp`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Invalid verification code");
}
