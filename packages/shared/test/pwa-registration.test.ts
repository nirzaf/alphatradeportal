import { afterEach, expect, it, vi } from "vitest";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});
it("does not register workers on unsupported or insecure contexts", async () => {
  const { registerPortalWorker } = await import("../src/pwa/registration");
  vi.stubGlobal("navigator", {});
  expect(registerPortalWorker()).toBeUndefined();
  const register = vi.fn();
  vi.stubGlobal("navigator", { serviceWorker: { register } });
  vi.stubGlobal("isSecureContext", false);
  expect(registerPortalWorker()).toBeUndefined();
  expect(register).not.toHaveBeenCalled();
});
it("registers once at the origin root with HTTP-cache bypass for updates", async () => {
  const promise = Promise.resolve({});
  const register = vi.fn().mockReturnValue(promise);
  vi.stubGlobal("navigator", { serviceWorker: { register } });
  vi.stubGlobal("isSecureContext", true);
  const { registerPortalWorker } = await import("../src/pwa/registration");
  expect(registerPortalWorker()).toBe(promise);
  expect(registerPortalWorker()).toBe(promise);
  expect(register).toHaveBeenCalledExactlyOnceWith("/sw.js", {
    scope: "/",
    updateViaCache: "none",
  });
});

it("turns a synchronous browser registration refusal into a handled rejection", async () => {
  vi.stubGlobal("navigator", {
    serviceWorker: {
      register: () => {
        throw new Error("browser refused");
      },
    },
  });
  vi.stubGlobal("isSecureContext", true);
  const { registerPortalWorker } = await import("../src/pwa/registration");
  await expect(registerPortalWorker()).rejects.toThrow("PWA_REGISTRATION_UNAVAILABLE");
});
