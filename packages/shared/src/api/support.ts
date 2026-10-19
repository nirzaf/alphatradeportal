import { API_BASE_URL } from "./base-url";
import { resolveAuthBaseURL } from "../auth/base-url";

export type SupportPortal = "admin" | "buyer";

async function supportRequest<T>(path: string, body: unknown, token?: string): Promise<T> {
  const response = await fetch(`${resolveAuthBaseURL(API_BASE_URL)}/support/${path}`, {
    method: "POST",
    credentials: token ? "omit" : "include",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "SUPPORT_SESSION_UNAVAILABLE");
  return result as T;
}

export const startSupportSession = (input: {
  targetUserId: number;
  portal: SupportPortal;
  targetRole?: "catalog_staff";
  reason?: string;
}) => supportRequest<{ code: string; portal: SupportPortal; expiresIn: number }>("start", input);

export const exchangeSupportSession = (code: string, portal: SupportPortal) =>
  supportRequest<{ token: string }>("exchange", { code, portal });

export const revokeSupportSession = (token: string) =>
  supportRequest<{ ok: true }>("end", {}, token);
