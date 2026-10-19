import { afterEach, describe, expect, it, vi } from "vitest";

const { token, signOut } = vi.hoisted(() => ({ token: vi.fn(), signOut: vi.fn() }));
vi.mock("../src/auth/auth-client", () => ({ authClient: { token, signOut } }));
import { getAccessToken, getAccessTokenClaims, clearAccessToken } from "../src/auth/token-manager";
import {
  initializeSupportSession,
  isSupportSession,
  endSupportSession,
  assertNormalAuthSession,
} from "../src/auth/support-session";
import { request } from "../src/api/client";

const makeToken = (portal = "buyer", exp = Math.floor(Date.now() / 1000) + 900) =>
  `header.${btoa(JSON.stringify({ sub: "target-user", support_session_id: "support-test", support_role: portal, exp, mfa: portal === "admin" || portal === "catalog_staff" }))}.signature`;

afterEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  clearAccessToken();
  vi.restoreAllMocks();
  token.mockReset();
  signOut.mockReset();
});

describe("tab-scoped Open as sessions", () => {
  it.each(["buyer", "admin"] as const)(
    "exchanges %s once, scrubs the URL and never refreshes the operator token",
    async (portal) => {
      const supportToken = makeToken(portal);
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValue(new Response(JSON.stringify({ token: supportToken })));
      window.history.replaceState(null, "", "/?section=orders#support=one-time-code");
      await initializeSupportSession(portal);
      expect(window.location.hash).toBe("");
      expect(window.location.search).toBe("?section=orders");
      await initializeSupportSession(portal);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(isSupportSession()).toBe(true);
      expect(await getAccessToken(true)).toBe(supportToken);
      expect(getAccessTokenClaims().sub).toBe("target-user");
      expect(token).not.toHaveBeenCalled();
      expect(() => assertNormalAuthSession()).toThrow("SUPPORT_AUTH_ACTION_UNAVAILABLE");
    },
  );

  it("accepts Catalog Staff only in the Admin portal and rejects it in Buyer", async () => {
    const supportToken = makeToken("catalog_staff");
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ token: supportToken })));
    window.history.replaceState(null, "", "/#support=staff-code");
    await initializeSupportSession("admin");
    expect(isSupportSession()).toBe(true);
    expect(await getAccessToken(true)).toBe(supportToken);
    expect(fetch).toHaveBeenCalledTimes(1);

    sessionStorage.clear();
    window.history.replaceState(null, "", "/#support=staff-code");
    await initializeSupportSession("buyer");
    expect(await getAccessToken(true)).toBeNull();
    expect(isSupportSession()).toBe(true);
  });

  it("ends only the support grant, retains the fail-closed tab marker and never signs out the operator", async () => {
    const supportToken = makeToken();
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ token: supportToken })));
    window.history.replaceState(null, "", "/#support=code");
    await initializeSupportSession("buyer");
    fetch.mockResolvedValue(new Response('{"ok":true}'));
    await endSupportSession();
    expect(fetch.mock.lastCall?.[0]).toContain("/support/end");
    expect(fetch.mock.lastCall?.[1]).toMatchObject({
      credentials: "omit",
      headers: { Authorization: `Bearer ${supportToken}` },
    });
    expect(await getAccessToken(true)).toBeNull();
    expect(isSupportSession()).toBe(true);
    expect(signOut).not.toHaveBeenCalled();
    expect(token).not.toHaveBeenCalled();
  });

  it("closes the local support tab when remote revoke fails", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ token: makeToken() })))
      .mockRejectedValueOnce(new TypeError("Network unavailable"));
    const support = await import("../src/auth/support-session");
    window.history.replaceState(null, "", "/#support=code");
    await initializeSupportSession("buyer");
    await expect(endSupportSession()).rejects.toThrow("Network unavailable");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(await getAccessToken(true)).toBeNull();
    expect(isSupportSession()).toBe(true);
    expect(support.supportRevocationFailed()).toBe(true);
    expect(signOut).not.toHaveBeenCalled();
    expect(token).not.toHaveBeenCalled();
  });

  it("401 in a support tab neither refreshes nor deletes the shared cookie", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ token: makeToken() })));
    window.history.replaceState(null, "", "/#support=code");
    await initializeSupportSession("buyer");
    fetch.mockResolvedValue(new Response("{}", { status: 401 }));
    await expect(request("/orders")).rejects.toMatchObject({ status: 401 });
    expect(fetch.mock.lastCall?.[1]?.credentials).toBe("omit");
    expect(token).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
    expect(await getAccessToken(true)).toBeNull();
  });

  it.each(["expired", "wrong-portal", "failed"])(
    "fails closed for %s handoffs",
    async (condition) => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        condition === "failed"
          ? new Response("{}", { status: 401 })
          : new Response(
              JSON.stringify({
                token: condition === "expired" ? makeToken("buyer", 1) : makeToken("admin"),
              }),
            ),
      );
      window.history.replaceState(null, "", "/#support=code");
      await initializeSupportSession("buyer");
      expect(await getAccessToken(true)).toBeNull();
      expect(isSupportSession()).toBe(true);
      expect(token).not.toHaveBeenCalled();
      expect(signOut).not.toHaveBeenCalled();
    },
  );

  it("refuses blocked tab storage and retains only a non-secret fail-closed marker across reloads", async () => {
    const fetch = vi.spyOn(globalThis, "fetch");
    const storage = vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new DOMException("Storage is blocked", "SecurityError");
    });
    window.history.replaceState(null, "", "/?section=orders#support=secret-code");
    try {
      await initializeSupportSession("buyer");
      expect(window.location.hash).toBe("#support=unavailable");
      expect(window.location.search).toBe("?section=orders");
      expect(await getAccessToken(true)).toBeNull();
      expect(isSupportSession()).toBe(true);

      vi.resetModules();
      const reloaded = await import("../src/auth/support-session");
      await reloaded.initializeSupportSession("buyer");
      expect(reloaded.isSupportSession()).toBe(true);
      expect(reloaded.getSupportToken()).toBeNull();
      expect(fetch).not.toHaveBeenCalled();
      expect(token).not.toHaveBeenCalled();
      expect(signOut).not.toHaveBeenCalled();
    } finally {
      storage.mockRestore();
      await initializeSupportSession("buyer");
    }
  });
});
