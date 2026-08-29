import { afterEach, describe, expect, it, vi } from "vitest";

const { token } = vi.hoisted(() => ({ token: vi.fn() }));

vi.mock("../src/auth/auth-client", () => ({ authClient: { token } }));

import {
  clearAccessToken,
  getAccessToken,
  getAccessTokenClaims,
  setAccessToken,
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
    token.mockReset();
  });

  it("coalesces concurrent refreshes into one token request", async () => {
    const freshToken = jwt({ exp: Math.floor(Date.now() / 1000) + 600, role: "buyer" });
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
    const staleToken = jwt({ exp: Math.floor(Date.now() / 1000) + 600, role: "buyer" });
    let resolveRefresh: ((value: unknown) => void) | undefined;
    token.mockReturnValue(
      new Promise((resolve) => {
        resolveRefresh = resolve;
      }),
    );

    const pending = getAccessToken(true);
    clearAccessToken();
    resolveRefresh?.({ data: { token: staleToken } });

    await expect(pending).resolves.toBeNull();
    expect(getAccessTokenClaims()).toEqual({});
  });
});
