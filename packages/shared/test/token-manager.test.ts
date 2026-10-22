import { afterEach, describe, expect, it, vi } from "vitest";

const { token } = vi.hoisted(() => ({ token: vi.fn() }));

vi.mock("../src/auth/auth-client", () => ({ authClient: { token } }));

import {
  AccessTokenPrincipalChangedError,
  establishAccessTokenPrincipal,
  clearAccessToken,
  clearEstablishedAccessTokenPrincipal,
  getAccessToken,
  getAccessTokenClaims,
  isAccessTokenPrincipalTransitionPending,
  resetAccessTokenPrincipalState,
  setAccessToken,
  subscribeToAccessTokenPrincipalChange,
} from "../src/auth/token-manager";

function jwt(payload: Record<string, unknown>): string {
  const encoded = btoa(JSON.stringify(payload))
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
  return `header.${encoded}.signature`;
}

describe("access token manager", () => {
  afterEach(() => {
    clearAccessToken();
    resetAccessTokenPrincipalState();
    token.mockReset();
  });

  it("coalesces concurrent refreshes into one token request", async () => {
    const freshToken = jwt({
      exp: Math.floor(Date.now() / 1000) + 600,
      role: "buyer",
      sub: "auth-buyer-a",
      session_id: "session-a",
    });
    let resolveRefresh: ((value: unknown) => void) | undefined;
    token.mockReturnValue(
      new Promise((resolve) => {
        resolveRefresh = resolve;
      }),
    );

    const first = getAccessToken(true);
    const second = getAccessToken(true);
    expect(token).toHaveBeenCalledOnce();

    resolveRefresh?.({ data: { token: freshToken } });
    await expect(Promise.all([first, second])).resolves.toEqual([freshToken, freshToken]);
    expect(getAccessTokenClaims()).toMatchObject({ role: "buyer" });
    await expect(getAccessToken()).resolves.toBe(freshToken);
    expect(token).toHaveBeenCalledOnce();
  });

  it("clears invalid, missing, and explicitly removed tokens safely", async () => {
    setAccessToken("invalid-token");
    expect(getAccessTokenClaims()).toEqual({});
    token.mockResolvedValue({ error: { message: "unauthorized" } });
    await expect(getAccessToken()).resolves.toBeNull();
    setAccessToken(null);
    expect(getAccessTokenClaims()).toEqual({});
  });

  it("does not resurrect a token when logout clears an in-flight refresh", async () => {
    const staleToken = jwt({
      exp: Math.floor(Date.now() / 1000) + 600,
      role: "buyer",
      sub: "auth-buyer-a",
      session_id: "session-a",
    });
    const currentToken = jwt({
      exp: Math.floor(Date.now() / 1000) + 600,
      role: "buyer",
      sub: "auth-buyer-b",
      session_id: "session-b",
    });
    let resolveRefresh: ((value: unknown) => void) | undefined;
    token.mockReturnValue(
      new Promise((resolve) => {
        resolveRefresh = resolve;
      }),
    );

    const pending = getAccessToken(true);
    setAccessToken(currentToken);
    resolveRefresh?.({ data: { token: staleToken } });

    await expect(pending).resolves.toBeNull();
    expect(getAccessTokenClaims()).toMatchObject({ sub: "auth-buyer-b" });
  });

  it("rejects a renewed different principal before API dispatch and supports a fenced rehydration", async () => {
    const tokenA = jwt({
      exp: Math.floor(Date.now() / 1000) + 600,
      sub: "auth-buyer-a",
      session_id: "session-a",
    });
    const tokenB = jwt({
      exp: Math.floor(Date.now() / 1000) + 600,
      sub: "auth-buyer-b",
      session_id: "session-b",
    });
    const onPrincipalChange = vi.fn();
    const unsubscribe = subscribeToAccessTokenPrincipalChange(onPrincipalChange);
    setAccessToken(tokenA);
    expect(establishAccessTokenPrincipal(tokenA)).toBe(true);
    token.mockResolvedValue({ data: { token: tokenB } });

    await expect(getAccessToken(true)).rejects.toBeInstanceOf(AccessTokenPrincipalChangedError);
    expect(onPrincipalChange).toHaveBeenCalledOnce();
    expect(isAccessTokenPrincipalTransitionPending()).toBe(true);
    expect(getAccessTokenClaims()).toEqual({});

    token.mockResolvedValue({ data: { token: tokenB } });
    await expect(getAccessToken(true, true)).resolves.toBe(tokenB);
    expect(isAccessTokenPrincipalTransitionPending()).toBe(true);
    expect(establishAccessTokenPrincipal(tokenB)).toBe(true);
    expect(isAccessTokenPrincipalTransitionPending()).toBe(false);
    unsubscribe();
    clearEstablishedAccessTokenPrincipal();
  });

  it("treats a new session for the same subject as an identity transition", async () => {
    const previousToken = jwt({
      exp: Math.floor(Date.now() / 1000) + 600,
      sub: "auth-buyer-a",
      session_id: "session-a",
    });
    const renewedToken = jwt({
      exp: Math.floor(Date.now() / 1000) + 600,
      sub: "auth-buyer-a",
      session_id: "session-b",
    });
    setAccessToken(previousToken);
    expect(establishAccessTokenPrincipal(previousToken)).toBe(true);
    token.mockResolvedValue({ data: { token: renewedToken } });

    await expect(getAccessToken(true)).rejects.toBeInstanceOf(AccessTokenPrincipalChangedError);
    expect(isAccessTokenPrincipalTransitionPending()).toBe(true);
  });

  it("allows role and elevation claim updates for the same subject and session", async () => {
    const previousToken = jwt({
      exp: Math.floor(Date.now() / 1000) + 600,
      sub: "auth-admin-a",
      session_id: "session-admin",
      role: "admin",
      mfa: false,
    });
    const renewedToken = jwt({
      exp: Math.floor(Date.now() / 1000) + 600,
      sub: "auth-admin-a",
      session_id: "session-admin",
      role: "admin",
      mfa: true,
    });
    setAccessToken(previousToken);
    expect(establishAccessTokenPrincipal(previousToken)).toBe(true);
    token.mockResolvedValue({ data: { token: renewedToken } });

    await expect(getAccessToken(true)).resolves.toBe(renewedToken);
    expect(isAccessTokenPrincipalTransitionPending()).toBe(false);
  });
});
