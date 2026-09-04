import { authClient } from "./auth-client";
import { getSupportToken, isSupportSession, supportClaims } from "./support-session";

type TokenResponse = Awaited<ReturnType<typeof authClient.token>>;

let accessToken: string | null = null;
let accessTokenExpiresAt = 0;
let refreshPromise: Promise<string | null> | null = null;
let tokenGeneration = 0;

export function setAccessToken(token: string | null): void {
  if (!token) {
    clearAccessToken();
    return;
  }
  tokenGeneration += 1;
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
  if (isSupportSession()) return getSupportToken();
  if (!force && accessToken && accessTokenExpiresAt > Date.now() + 30_000) return accessToken;
  if (refreshPromise) return refreshPromise;
  const requestGeneration = tokenGeneration;
  const request = authClient
    .token()
    .then((result: TokenResponse) => {
      if (requestGeneration !== tokenGeneration) return null;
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
      if (refreshPromise === request) refreshPromise = null;
    });
  refreshPromise = request;
  return refreshPromise;
}

export function getAccessTokenClaims(): Record<string, unknown> {
  if (isSupportSession()) return supportClaims(getSupportToken() || "");
  if (!accessToken) return {};
  try {
    return JSON.parse(atob(accessToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
  } catch {
    return {};
  }
}

export function clearAccessToken(): void {
  tokenGeneration += 1;
  accessToken = null;
  accessTokenExpiresAt = 0;
  refreshPromise = null;
}
