import { authClient } from "./auth-client";
import { getSupportToken, isSupportSession, supportClaims } from "./support-session";

import { hasLogoutIntent } from "./logout-intent";

type TokenResponse = Awaited<ReturnType<typeof authClient.token>>;
type AccessTokenPrincipal = { subject: string; sessionId: string | null };

export class AccessTokenPrincipalChangedError extends Error {
  constructor() {
    super("The authenticated principal changed. Refresh the portal identity before retrying.");
    this.name = "AccessTokenPrincipalChangedError";
  }
}

let accessToken: string | null = null;
let accessTokenExpiresAt = 0;
let refreshPromise: Promise<string | null> | null = null;
let tokenGeneration = 0;
let establishedPrincipal: AccessTokenPrincipal | null = null;
let principalTransitionPending = false;
const principalChangeListeners = new Set<() => void>();

function readPrincipal(token: string): AccessTokenPrincipal | null {
  try {
    const claims = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as {
      sub?: unknown;
      session_id?: unknown;
    };
    if (
      typeof claims.sub !== "string" ||
      !claims.sub ||
      typeof claims.session_id !== "string" ||
      !claims.session_id
    )
      return null;
    return {
      subject: claims.sub,
      sessionId: claims.session_id,
    };
  } catch {
    return null;
  }
}

function samePrincipal(expected: AccessTokenPrincipal, actual: AccessTokenPrincipal | null) {
  return Boolean(
    actual && expected.subject === actual.subject && expected.sessionId === actual.sessionId,
  );
}

export function establishAccessTokenPrincipal(token: string): boolean {
  const principal = readPrincipal(token);
  if (!principal) return false;
  establishedPrincipal = principal;
  principalTransitionPending = false;
  return true;
}

export function clearEstablishedAccessTokenPrincipal(): void {
  establishedPrincipal = null;
}

export function resetAccessTokenPrincipalState(): void {
  establishedPrincipal = null;
  principalTransitionPending = false;
}

export function isAccessTokenPrincipalTransitionPending(): boolean {
  return principalTransitionPending;
}

export function subscribeToAccessTokenPrincipalChange(listener: () => void): () => void {
  principalChangeListeners.add(listener);
  return () => principalChangeListeners.delete(listener);
}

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

export async function getAccessToken(
  force = false,
  allowPrincipalTransition = false,
): Promise<string | null> {
  if (isSupportSession()) return getSupportToken();
  if (hasLogoutIntent()) return null;
  if (principalTransitionPending && !allowPrincipalTransition)
    throw new AccessTokenPrincipalChangedError();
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
      const expectedPrincipal =
        establishedPrincipal ?? (accessToken ? readPrincipal(accessToken) : null);
      if (expectedPrincipal && !samePrincipal(expectedPrincipal, readPrincipal(token))) {
        if (!allowPrincipalTransition) {
          principalTransitionPending = true;
          clearAccessToken();
          for (const listener of principalChangeListeners) {
            try {
              listener();
            } catch {
              // Identity fencing must still reject this token if a listener fails.
            }
          }
          throw new AccessTokenPrincipalChangedError();
        }
        principalTransitionPending = true;
      }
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
