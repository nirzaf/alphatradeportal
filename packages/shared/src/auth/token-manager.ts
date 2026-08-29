import { authClient } from "./auth-client";

let accessToken: string | null = null;
let accessTokenExpiresAt = 0;
let refreshPromise: Promise<string | null> | null = null;

export function setAccessToken(token: string | null): void {
  if (!token) {
    clearAccessToken();
    return;
  }
  accessToken = token;
  accessTokenExpiresAt = readExpiry(token);
}

function readExpiry(token: string): number {
  try {
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return Number(payload.exp ?? 0) * 1000;
  } catch {
    return 0;
  }
}

export async function getAccessToken(force = false): Promise<string | null> {
  if (!force && accessToken && accessTokenExpiresAt > Date.now() + 30_000) return accessToken;
  if (refreshPromise) return refreshPromise;
  refreshPromise = authClient
    .token()
    .then((result: any) => {
      if (result.error || !result.data?.token) {
        clearAccessToken();
        return null;
      }
      const token = result.data.token as string;
      accessToken = token;
      accessTokenExpiresAt = readExpiry(token);
      return token;
    })
    .finally(() => {
      refreshPromise = null;
    });
  return refreshPromise;
}

export function getAccessTokenClaims(): Record<string, unknown> {
  if (!accessToken) return {};
  try {
    return JSON.parse(atob(accessToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return {};
  }
}

export function clearAccessToken(): void {
  accessToken = null;
  accessTokenExpiresAt = 0;
}
