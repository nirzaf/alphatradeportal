import { createAuthClient } from "better-auth/react";
import { jwtClient, twoFactorClient } from "better-auth/client/plugins";

// Better Auth's generated client plugin types currently expose incompatible
// generic signatures between the React and browser plugin entrypoints.
const API_BASE = import.meta.env.VITE_API_URL || "/api";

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
  baseURL: resolveAuthBaseURL(API_BASE),
  plugins: [jwtClient() as any, twoFactorClient() as any],
});

export async function requestSuperAdminOtp(): Promise<{ expiresIn: number }> {
  const response = await fetch(`${resolveAuthBaseURL(API_BASE)}/super-admin/request-otp`, { method: "POST", credentials: "include" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Unable to send verification code");
  return body;
}

export async function verifySuperAdminOtp(code: string): Promise<{ elevatedUntil: number }> {
  const response = await fetch(`${resolveAuthBaseURL(API_BASE)}/super-admin/verify-otp`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Invalid verification code");
  return body;
}

export async function requestAdminOtp(): Promise<{ expiresIn: number }> {
  const response = await fetch(`${resolveAuthBaseURL(API_BASE)}/admin/request-otp`, { method: "POST", credentials: "include" });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Unable to send verification code");
  return body;
}

export async function verifyAdminOtp(code: string): Promise<void> {
  const response = await fetch(`${resolveAuthBaseURL(API_BASE)}/admin/verify-otp`, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Invalid verification code");
}
