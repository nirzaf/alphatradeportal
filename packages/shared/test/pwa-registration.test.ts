import { MessageChannel } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const releaseIdentity = {
  portal: "admin",
  buildId: "admin:abc:generation-1",
  releaseSha: "abc",
  deploymentGeneration: "generation-1",
  protocolVersion: 1,
};

async function loadRegistration() {
  vi.resetModules();
  return import("../src/pwa/registration");
}

beforeEach(() => {
  vi.stubGlobal("MessageChannel", MessageChannel);
  vi.stubGlobal("navigator", {
    serviceWorker: { register: vi.fn().mockResolvedValue({ scope: "/" }) },
  });
  Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("PWA service worker registration", () => {
  it("skips unsupported or insecure contexts and caches the safe registration", async () => {
    const { registerPortalWorker } = await loadRegistration();
    vi.stubGlobal("navigator", {});
    expect(registerPortalWorker()).toBeUndefined();

    const register = vi.fn().mockResolvedValue({ scope: "/" });
    vi.stubGlobal("navigator", { serviceWorker: { register } });
    Object.defineProperty(window, "isSecureContext", { configurable: true, value: false });
    expect(registerPortalWorker()).toBeUndefined();

    Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
    const first = registerPortalWorker();
    const second = registerPortalWorker();
    expect(first).toBe(second);
    expect(register).toHaveBeenCalledOnce();
    expect(register).toHaveBeenCalledWith("/sw.js", { scope: "/", updateViaCache: "none" });
  });

  it("returns a rejected registration promise when browser registration throws", async () => {
    vi.stubGlobal("navigator", {
      serviceWorker: {
        register: vi.fn(() => {
          throw new Error("denied");
        }),
      },
    });
    const { registerPortalWorker } = await loadRegistration();
    await expect(registerPortalWorker()).rejects.toThrow("PWA_REGISTRATION_UNAVAILABLE");
  });

  it("accepts only a valid release identity from the worker message", async () => {
    const { readWorkerRelease } = await loadRegistration();
    const worker = {
      postMessage: vi.fn((_message: unknown, ports: MessagePort[]) => {
        ports[0]?.postMessage({ type: "RELEASE_IDENTITY", identity: releaseIdentity });
      }),
    } as unknown as ServiceWorker;
    await expect(readWorkerRelease(worker)).resolves.toEqual(releaseIdentity);
    expect(worker.postMessage).toHaveBeenCalledWith({ type: "GET_RELEASE" }, expect.any(Array));
  });

  it("returns null for invalid replies, postMessage errors, and timed-out workers", async () => {
    const { readWorkerRelease } = await loadRegistration();
    const invalidReply = {
      postMessage: (_message: unknown, ports: MessagePort[]) => {
        ports[0]?.postMessage({
          type: "RELEASE_IDENTITY",
          identity: { ...releaseIdentity, portal: "owner" },
        });
      },
    } as unknown as ServiceWorker;
    await expect(readWorkerRelease(invalidReply)).resolves.toBeNull();

    await expect(
      readWorkerRelease({
        postMessage: () => {
          throw new Error("closed");
        },
      } as unknown as ServiceWorker),
    ).resolves.toBeNull();

    vi.useFakeTimers();
    const pending = readWorkerRelease({ postMessage: () => undefined } as unknown as ServiceWorker);
    await vi.advanceTimersByTimeAsync(3000);
    await expect(pending).resolves.toBeNull();
  });
});
