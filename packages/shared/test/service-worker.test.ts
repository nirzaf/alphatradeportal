// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const workerState = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown) => void>(),
  controller: null as {
    addToCacheList: ReturnType<typeof vi.fn>;
    install: ReturnType<typeof vi.fn>;
    matchPrecache: ReturnType<typeof vi.fn>;
    getCacheKeyForURL: ReturnType<typeof vi.fn>;
    strategy: { cacheName: string };
  } | null,
  clients: [] as Array<Record<string, unknown>>,
  cacheNames: [] as string[],
  cache: null as {
    match: ReturnType<typeof vi.fn>;
    put: ReturnType<typeof vi.fn>;
  } | null,
  skipWaiting: vi.fn(),
  unregister: vi.fn(),
  claim: vi.fn(),
  deleteCache: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("workbox-precaching", () => ({
  PrecacheController: class {
    addToCacheList = vi.fn();
    install = vi.fn().mockResolvedValue(undefined);
    matchPrecache = vi.fn().mockResolvedValue(undefined);
    getCacheKeyForURL = vi.fn().mockReturnValue(true);
    strategy: { cacheName: string };

    constructor({ cacheName }: { cacheName: string }) {
      this.strategy = { cacheName };
      workerState.controller = this;
    }
  },
}));

const identity = {
  portal: "buyer",
  buildId: "buyer:sha:generation",
  releaseSha: "sha",
  deploymentGeneration: "generation",
  protocolVersion: 1,
};

function client(
  id: string,
  options: {
    url?: string;
    readyReply?: Record<string, unknown>;
    prepareReply?: Record<string, unknown>;
  } = {},
) {
  const messages: unknown[] = [];
  const result = {
    id,
    url: options.url ?? `https://portal.example.test/${id}`,
    messages,
    postMessage(message: { type?: string }, ports?: MessagePort[]) {
      messages.push(message);
      const port = ports?.[0];
      if (!port) return;
      const data =
        message.type === "CHECK_CLIENT_RELEASE"
          ? { identity }
          : message.type === "PREPARE_UPDATE"
            ? (options.prepareReply ?? {
                ready: true,
                protocolVersion: 1,
                portal: "buyer",
                buildId: identity.buildId,
              })
            : (options.readyReply ?? {
                ready: true,
                protocolVersion: 1,
                portal: "buyer",
                buildId: identity.buildId,
              });
      port.postMessage(data);
    },
  };
  return result;
}

async function loadWorker(removing = false) {
  vi.resetModules();
  workerState.handlers = new Map();
  workerState.controller = null;
  workerState.clients = [];
  workerState.cacheNames = [];
  workerState.skipWaiting.mockReset().mockResolvedValue(undefined);
  workerState.unregister.mockReset().mockResolvedValue(true);
  workerState.claim.mockReset().mockResolvedValue(undefined);
  workerState.deleteCache.mockReset().mockResolvedValue(true);
  workerState.fetch.mockReset().mockResolvedValue(new Response("network"));
  const stored = new Map<string, Response>();
  workerState.cache = {
    match: vi.fn(async (key: string) => stored.get(String(key))),
    put: vi.fn(async (key: string, value: Response) => {
      stored.set(String(key), value);
    }),
  };
  vi.stubGlobal("__ATC_PORTAL__", identity.portal);
  vi.stubGlobal("__ATC_BUILD_ID__", identity.buildId);
  vi.stubGlobal("__ATC_RELEASE_SHA__", identity.releaseSha);
  vi.stubGlobal("__ATC_DEPLOYMENT_GENERATION__", identity.deploymentGeneration);
  vi.stubGlobal("__ATC_PWA_REMOVING__", removing);
  vi.stubGlobal("self", { __WB_MANIFEST: [{ url: "/index.html", revision: "r1" }] });
  vi.stubGlobal("addEventListener", (type: string, listener: (event: unknown) => void) => {
    workerState.handlers.set(type, listener);
  });
  vi.stubGlobal("clients", {
    matchAll: vi.fn(async () => workerState.clients),
    claim: workerState.claim,
  });
  vi.stubGlobal("registration", {
    scope: "https://portal.example.test/",
    unregister: workerState.unregister,
  });
  vi.stubGlobal("location", new URL("https://portal.example.test/sw.js"));
  vi.stubGlobal("skipWaiting", workerState.skipWaiting);
  vi.stubGlobal("caches", {
    keys: vi.fn(async () => workerState.cacheNames),
    open: vi.fn(async () => workerState.cache),
    delete: workerState.deleteCache,
  });
  vi.stubGlobal("fetch", workerState.fetch);
  await import("../src/pwa/sw");
  return { stored };
}

function event(data: unknown, source: ReturnType<typeof client> | null = null) {
  const waits: Promise<unknown>[] = [];
  return {
    data,
    source,
    ports: [] as MessagePort[],
    waits,
    waitUntil(promise: Promise<unknown>) {
      waits.push(Promise.resolve(promise));
    },
  };
}

async function message(data: unknown, source: ReturnType<typeof client> | null = null) {
  const value = event(data, source);
  workerState.handlers.get("message")?.(value);
  await Promise.all(value.waits);
  return value;
}

afterEach(() => vi.unstubAllGlobals());

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("coordinated service worker", () => {
  it("pre-caches the manifest, serves app navigation offline, and bypasses API/legal routes", async () => {
    await loadWorker();
    const precache = workerState.controller!;
    expect(precache.addToCacheList).toHaveBeenCalledWith([{ url: "/index.html", revision: "r1" }]);

    const install = { install: true };
    workerState.handlers.get("install")?.(install);
    expect(precache.install).toHaveBeenCalledWith(install);

    const cachedPage = new Response("cached shell");
    precache.matchPrecache.mockResolvedValueOnce(cachedPage);
    const navigation = {
      request: { url: "https://portal.example.test/orders", mode: "navigate" },
      respondWith: vi.fn(),
    };
    workerState.handlers.get("fetch")?.(navigation);
    await expect(navigation.respondWith.mock.calls[0]?.[0]).resolves.toBe(cachedPage);

    const api = {
      request: { url: "https://portal.example.test/api/v1/orders", mode: "navigate" },
      respondWith: vi.fn(),
    };
    workerState.handlers.get("fetch")?.(api);
    expect(api.respondWith).not.toHaveBeenCalled();

    const legal = {
      request: { url: "https://portal.example.test/privacy-policy", mode: "navigate" },
      respondWith: vi.fn(),
    };
    workerState.handlers.get("fetch")?.(legal);
    expect(legal.respondWith).not.toHaveBeenCalled();

    const share = {
      request: {
        url: "https://portal.example.test/p/acebac12-3bb2-41fa-b35c-9c16ba8a25ad?product=1&source=facebook",
        mode: "navigate",
      },
      respondWith: vi.fn(),
    };
    workerState.handlers.get("fetch")?.(share);
    expect(share.respondWith).not.toHaveBeenCalled();
  });

  it("falls back to network and only caches same-origin precached assets", async () => {
    await loadWorker();
    const precache = workerState.controller!;
    const page = {
      request: { url: "https://portal.example.test/catalog", mode: "navigate" },
      respondWith: vi.fn(),
    };
    await precache.matchPrecache.mockResolvedValueOnce(undefined);
    workerState.handlers.get("fetch")?.(page);
    await expect(page.respondWith.mock.calls[0]?.[0]).resolves.toBeInstanceOf(Response);
    expect(workerState.fetch).toHaveBeenCalledWith(page.request);

    const asset = {
      request: new Request("https://portal.example.test/app.js"),
      respondWith: vi.fn(),
    };
    workerState.handlers.get("fetch")?.(asset);
    expect(asset.respondWith).toHaveBeenCalledOnce();

    const external = {
      request: new Request("https://cdn.example.test/app.js"),
      respondWith: vi.fn(),
    };
    workerState.handlers.get("fetch")?.(external);
    expect(external.respondWith).not.toHaveBeenCalled();

    precache.getCacheKeyForURL.mockReturnValueOnce(false);
    const uncached = {
      request: new Request("https://portal.example.test/other.js"),
      respondWith: vi.fn(),
    };
    workerState.handlers.get("fetch")?.(uncached);
    expect(uncached.respondWith).not.toHaveBeenCalled();
  });

  it("reports its identity and rejects irrelevant or mismatched update requests", async () => {
    await loadWorker();
    const response = new MessageChannel();
    const received = new Promise((resolve) => {
      response.port1.onmessage = (messageEvent) => resolve(messageEvent.data);
    });
    const getRelease = event({ type: "GET_RELEASE" });
    getRelease.ports.push(response.port2);
    workerState.handlers.get("message")?.(getRelease);
    expect(await received).toEqual({ type: "RELEASE_IDENTITY", identity });

    const source = client("buyer-tab", { url: "https://portal.example.test/privacy-policy" });
    await message({ type: "PREPARE_UPDATE", operationId: "op-1", target: identity }, source);
    expect(source.messages).toContainEqual({ type: "UPDATE_RELEASE_MISMATCH", target: identity });

    const wrongTarget = { ...identity, releaseSha: "other" };
    const validSource = client("buyer-tab");
    await message(
      { type: "PREPARE_UPDATE", operationId: "op-2", target: wrongTarget },
      validSource,
    );
    expect(validSource.messages).toContainEqual({
      type: "UPDATE_RELEASE_MISMATCH",
      target: identity,
    });
  });

  it("blocks when a client is unavailable and commits only after all clients prepare", async () => {
    await loadWorker();
    const source = client("buyer-tab");
    workerState.clients = [];
    await message({ type: "PREPARE_UPDATE", operationId: "op-empty", target: identity }, source);
    expect(source.messages).toContainEqual(expect.objectContaining({ type: "UPDATE_BLOCKED" }));
    expect(workerState.skipWaiting).not.toHaveBeenCalled();

    workerState.clients = [source];
    await message({ type: "PREPARE_UPDATE", operationId: "op-ready", target: identity }, source);
    expect(workerState.cache!.put).toHaveBeenCalledOnce();
    expect(workerState.skipWaiting).toHaveBeenCalledOnce();
    expect(source.messages).toContainEqual(expect.objectContaining({ type: "UPDATE_ACTIVATING" }));
    const saved = await workerState.cache!.match.mock.results[0]?.value;
    expect(saved).toBeUndefined();
  });

  it("releases prepared clients when preparation is blocked and resumes stored operations on activation", async () => {
    const { stored } = await loadWorker();
    const source = client("buyer-tab", {
      prepareReply: {
        ready: false,
        blockers: ["write_in_flight"],
        protocolVersion: 1,
        portal: "buyer",
        buildId: identity.buildId,
      },
    });
    workerState.clients = [source];
    await message({ type: "PREPARE_UPDATE", operationId: "op-blocked", target: identity }, source);
    expect(source.messages).toContainEqual(expect.objectContaining({ type: "RELEASE_UPDATE" }));
    expect(source.messages).toContainEqual(expect.objectContaining({ type: "UPDATE_BLOCKED" }));
    expect(workerState.skipWaiting).not.toHaveBeenCalled();

    await stored.set(
      "https://portal.example.test/__atc-pwa-update-operation",
      new Response(JSON.stringify({ operationId: "op-resume", target: identity })),
    );
    const activate = event({ activate: true });
    workerState.handlers.get("activate")?.(activate);
    await Promise.all(activate.waits);
    expect(workerState.claim).toHaveBeenCalledOnce();
    expect(source.messages).toContainEqual(expect.objectContaining({ type: "UPDATE_ACTIVATED" }));
  });

  it("deletes old precache only after every relevant page confirms the same release", async () => {
    await loadWorker();
    const page = client("buyer-tab");
    workerState.clients = [page];
    workerState.cacheNames = [
      "workbox-precache-buyer-old",
      workerState.controller!.strategy.cacheName,
      "unrelated-cache",
    ];
    const verified = event({ type: "VERIFY_CLIENT_RELEASE", target: identity }, page);
    workerState.handlers.get("message")?.(verified);
    await Promise.all(verified.waits);
    expect(workerState.deleteCache).toHaveBeenCalledWith("workbox-precache-buyer-old");
    expect(workerState.deleteCache).not.toHaveBeenCalledWith("unrelated-cache");
  });

  it("removes only portal caches when the retiring worker is activated or explicitly removed", async () => {
    await loadWorker(true);
    const page = client("buyer-tab");
    workerState.clients = [page];
    workerState.cacheNames = ["workbox-precache-buyer-old", "atc-pwa-update-v1", "unrelated-cache"];
    const remove = event({ type: "PWA_REMOVE", target: { ...identity, removing: true } }, page);
    workerState.handlers.get("message")?.(remove);
    await Promise.all(remove.waits);
    expect(workerState.deleteCache).toHaveBeenCalledWith("workbox-precache-buyer-old");
    expect(workerState.deleteCache).toHaveBeenCalledWith("atc-pwa-update-v1");
    expect(workerState.deleteCache).not.toHaveBeenCalledWith("unrelated-cache");
    expect(workerState.unregister).toHaveBeenCalledOnce();
  });
});
