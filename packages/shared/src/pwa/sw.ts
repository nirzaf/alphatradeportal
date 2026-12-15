import { PrecacheController } from "workbox-precaching";

declare const __ATC_BUILD_ID__: string;
declare const __ATC_RELEASE_SHA__: string;
declare const __ATC_DEPLOYMENT_GENERATION__: string;
declare const __ATC_PORTAL__: string;
declare const __ATC_PWA_REMOVING__: boolean;

type WindowClient = {
  id: string;
  url: string;
  postMessage(message: unknown, transfer?: Transferable[]): void;
};
type WorkerScope = {
  addEventListener(type: string, listener: (event: Event) => void): void;
  clients: {
    matchAll(options: { type: "window"; includeUncontrolled: boolean }): Promise<WindowClient[]>;
    claim(): Promise<void>;
  };
  registration: ServiceWorkerRegistration;
  location: Location;
  skipWaiting(): Promise<void>;
};
type ExtendableMessage = MessageEvent & {
  waitUntil(promise: Promise<unknown>): void;
  source: WindowClient | null;
};
type UpdateTarget = {
  portal: string;
  buildId: string;
  releaseSha: string;
  deploymentGeneration: string;
  protocolVersion: number;
  removing?: boolean;
};
type ClientReply = {
  ready?: boolean;
  blockers?: string[];
  protocolVersion?: number;
  portal?: string;
  buildId?: string;
};
const blockerKinds = new Set([
  "dirty_form",
  "write_in_flight",
  "upload_in_flight",
  "outcome_unknown",
  "volatile_work",
  "offline",
  "auth_unavailable",
  "unresponsive",
  "release_mismatch",
]);

const scope = globalThis as unknown as WorkerScope;
const identity: UpdateTarget = {
  portal: __ATC_PORTAL__,
  buildId: __ATC_BUILD_ID__,
  releaseSha: __ATC_RELEASE_SHA__,
  deploymentGeneration: __ATC_DEPLOYMENT_GENERATION__,
  protocolVersion: 1,
  ...(__ATC_PWA_REMOVING__ ? { removing: true } : {}),
};
const stateCache = "atc-pwa-update-v1";
const operationStateUrl = new URL("/__atc-pwa-update-operation", scope.location.origin).href;
let operationRunning = false;
let cacheCleanupRunning = false;
const precacheController = new PrecacheController({
  cacheName:
    `workbox-precache-${identity.portal}-${identity.buildId}-${identity.deploymentGeneration}`.replace(
      /[^a-z0-9_-]/gi,
      "_",
    ),
});

function validTarget(value: unknown): value is UpdateTarget {
  if (typeof value !== "object" || value === null) return false;
  const target = value as Partial<UpdateTarget>;
  return (
    target.portal === identity.portal &&
    typeof target.buildId === "string" &&
    target.buildId.length > 0 &&
    target.buildId.length <= 256 &&
    typeof target.releaseSha === "string" &&
    target.releaseSha.length <= 128 &&
    typeof target.deploymentGeneration === "string" &&
    target.deploymentGeneration.length > 0 &&
    target.deploymentGeneration.length <= 96 &&
    target.buildId === identity.buildId &&
    target.releaseSha === identity.releaseSha &&
    target.deploymentGeneration === identity.deploymentGeneration &&
    target.protocolVersion === identity.protocolVersion &&
    target.removing === identity.removing
  );
}

function isRelevantClient(client: WindowClient) {
  try {
    const url = new URL(client.url);
    const base = new URL(scope.registration.scope);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return false;
    return !/^\/(?:privacy-policy|terms|data-deletion|invoices|health|\.well-known)(?:\/|$)/.test(
      url.pathname,
    );
  } catch {
    return false;
  }
}

async function windowClients() {
  return (await scope.clients.matchAll({ type: "window", includeUncontrolled: true })).filter(
    isRelevantClient,
  );
}

function askClient(
  client: WindowClient,
  type: "CHECK_UPDATE_READY" | "PREPARE_UPDATE",
  operationId: string,
): Promise<ClientReply | null> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timeout = setTimeout(() => {
      channel.port1.close();
      channel.port2.close();
      resolve(null);
    }, 6000);
    channel.port1.onmessage = (event) => {
      clearTimeout(timeout);
      channel.port1.close();
      channel.port2.close();
      resolve(event.data as ClientReply);
    };
    try {
      client.postMessage({ type, operationId, target: identity }, [channel.port2]);
    } catch {
      clearTimeout(timeout);
      channel.port1.close();
      channel.port2.close();
      resolve(null);
    }
  });
}

async function reply(source: WindowClient | null, message: unknown) {
  source?.postMessage(message);
}

async function tellClient(client: WindowClient, message: unknown) {
  try {
    client.postMessage(message);
  } catch {
    // A client may close between discovery and its notification.
  }
}

async function tellClients(clients: WindowClient[], message: unknown) {
  await Promise.all(clients.map((client) => tellClient(client, message)));
}

function validClientReply(reply: ClientReply | null): reply is ClientReply {
  return Boolean(
    reply &&
    typeof reply.ready === "boolean" &&
    reply.protocolVersion === identity.protocolVersion &&
    reply.portal === identity.portal &&
    (!reply.blockers ||
      (Array.isArray(reply.blockers) &&
        reply.blockers.length <= 8 &&
        reply.blockers.every((item) => typeof item === "string" && blockerKinds.has(item)))),
  );
}

function readClientRelease(client: WindowClient): Promise<UpdateTarget | null> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timeout = setTimeout(() => {
      channel.port1.close();
      channel.port2.close();
      resolve(null);
    }, 3000);
    channel.port1.onmessage = (event) => {
      clearTimeout(timeout);
      channel.port1.close();
      channel.port2.close();
      const data = event.data as { identity?: unknown } | null;
      resolve(validTarget(data?.identity) ? data.identity : null);
    };
    try {
      client.postMessage({ type: "CHECK_CLIENT_RELEASE", target: identity }, [channel.port2]);
    } catch {
      clearTimeout(timeout);
      channel.port1.close();
      channel.port2.close();
      resolve(null);
    }
  });
}

async function cleanupOldPrecacheCaches() {
  if (cacheCleanupRunning) return;
  cacheCleanupRunning = true;
  try {
    const cacheName = precacheController.strategy.cacheName;
    const oldCaches = (await caches.keys()).filter(
      (name) => name.startsWith("workbox-precache-") && name !== cacheName,
    );
    if (!oldCaches.length) return;
    const clients = await windowClients();
    const releases = await Promise.all(clients.map(readClientRelease));
    if (!clients.length || releases.some((release) => !release)) return;
    const remaining = await windowClients();
    if (remaining.some((client) => !clients.some((initial) => initial.id === client.id))) return;
    await Promise.all(oldCaches.map((name) => caches.delete(name)));
  } finally {
    cacheCleanupRunning = false;
  }
}

async function saveOperation(operationId: string) {
  const cache = await caches.open(stateCache);
  await cache.put(
    operationStateUrl,
    new Response(JSON.stringify({ operationId, target: identity }), {
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    }),
  );
}

async function coordinateUpdate(event: ExtendableMessage, data: Record<string, unknown>) {
  const source = event.source;
  const operationId = data.operationId;
  if (
    !source ||
    !isRelevantClient(source) ||
    typeof operationId !== "string" ||
    operationId.length > 64 ||
    !validTarget(data.target)
  ) {
    await reply(source, { type: "UPDATE_RELEASE_MISMATCH", target: identity });
    return;
  }
  if (operationRunning) {
    await reply(source, { type: "UPDATE_BUSY", operationId, target: identity });
    return;
  }
  operationRunning = true;
  let activeOperationId = operationId;
  let preparedClients: WindowClient[] = [];
  let activationCommitted = false;
  try {
    const persisted = await loadUpdateOperation();
    if (persisted) activeOperationId = persisted.operationId;
    const clients = await windowClients();
    const readyReplies = await Promise.all(
      clients.map((client) => askClient(client, "CHECK_UPDATE_READY", activeOperationId)),
    );
    const missing = clients.filter((_, index) => !validClientReply(readyReplies[index] ?? null));
    const blocked = readyReplies.flatMap((item) => {
      if (!validClientReply(item)) return ["unresponsive"];
      if (item.ready) return [];
      return item.blockers?.length ? item.blockers : ["unresponsive"];
    });
    if (missing.length || blocked.length || !clients.length) {
      await tellClients(clients, {
        type: "UPDATE_WAITING",
        operationId: activeOperationId,
        target: identity,
        readyCount: readyReplies.filter((item) => validClientReply(item) && item.ready).length,
        clientCount: clients.length,
      });
      await Promise.all(
        clients.map((client, index) => {
          const item = readyReplies[index];
          if (validClientReply(item) && item.ready) return Promise.resolve();
          return tellClient(client, {
            type: "UPDATE_BLOCKED",
            operationId: activeOperationId,
            target: identity,
            blockers: validClientReply(item)
              ? (item.blockers ?? ["unresponsive"])
              : ["unresponsive"],
          });
        }),
      );
      await reply(source, {
        type: "UPDATE_BLOCKED",
        operationId: activeOperationId,
        target: identity,
        blockers: [...new Set([...blocked, ...(missing.length ? ["unresponsive"] : [])])].slice(
          0,
          8,
        ),
        readyCount: readyReplies.filter((item) => validClientReply(item) && item.ready).length,
        clientCount: clients.length,
      });
      return;
    }

    const prepared = await Promise.all(
      clients.map((client) => askClient(client, "PREPARE_UPDATE", activeOperationId)),
    );
    preparedClients = clients.filter(
      (_, index) => validClientReply(prepared[index] ?? null) && prepared[index]?.ready,
    );
    const failedPrepare = prepared.some((item) => !validClientReply(item) || !item.ready);
    const currentClients = await windowClients();
    const membershipChanged = currentClients.some(
      (client) => !clients.some((initial) => initial.id === client.id),
    );
    if (failedPrepare || membershipChanged) {
      await tellClients(clients, {
        type: "RELEASE_UPDATE",
        operationId: activeOperationId,
        target: identity,
      });
      await Promise.all(
        clients.map((client, index) => {
          const item = prepared[index];
          if (validClientReply(item) && item.ready) return Promise.resolve();
          return tellClient(client, {
            type: "UPDATE_BLOCKED",
            operationId: activeOperationId,
            target: identity,
            blockers: validClientReply(item)
              ? (item.blockers ?? ["write_in_flight"])
              : ["unresponsive"],
          });
        }),
      );
      await reply(source, {
        type: "UPDATE_BLOCKED",
        operationId: activeOperationId,
        target: identity,
        blockers: failedPrepare ? ["write_in_flight"] : ["unresponsive"],
        readyCount: prepared.filter((item) => validClientReply(item) && item.ready).length,
        clientCount: currentClients.length,
      });
      return;
    }

    await saveOperation(activeOperationId);
    activationCommitted = true;
    await tellClients(clients, {
      type: "UPDATE_ACTIVATING",
      operationId: activeOperationId,
      target: identity,
    });
    await reply(source, {
      type: "UPDATE_ACTIVATING",
      operationId: activeOperationId,
      target: identity,
    });
    void scope.skipWaiting().catch(async () => {
      const clients = await windowClients().catch(() => []);
      await tellClients(clients, {
        type: "UPDATE_FAILED",
        operationId: activeOperationId,
        target: identity,
      });
      await reply(source, {
        type: "UPDATE_FAILED",
        operationId: activeOperationId,
        target: identity,
      });
    });
  } catch {
    const clients = await windowClients().catch(() => []);
    if (!activationCommitted)
      await tellClients(preparedClients, {
        type: "RELEASE_UPDATE",
        operationId: activeOperationId,
        target: identity,
      });
    await tellClients(clients, {
      type: "UPDATE_FAILED",
      operationId: activeOperationId,
      target: identity,
    });
    await reply(source, {
      type: "UPDATE_FAILED",
      operationId: activeOperationId,
      target: identity,
    });
  } finally {
    operationRunning = false;
  }
}

function loadUpdateOperation(): Promise<{ operationId: string; target: UpdateTarget } | null> {
  return caches
    .open(stateCache)
    .then((cache) => cache.match(operationStateUrl))
    .then(async (response) => {
      if (!response) return null;
      const value = (await response.json()) as { operationId?: unknown; target?: unknown };
      return typeof value.operationId === "string" &&
        value.operationId.length > 0 &&
        value.operationId.length <= 64 &&
        validTarget(value.target)
        ? { operationId: value.operationId, target: value.target }
        : null;
    })
    .catch(() => null);
}

async function removePortalWorker() {
  for (const name of await caches.keys()) {
    if (name.startsWith("workbox-precache-") || name === stateCache) {
      await caches.delete(name);
    }
  }
  await scope.registration.unregister();
}

// Preserve each release's static assets until no live page needs its build.
// @ts-expect-error Injected by the vite-plugin-pwa injectManifest build.
precacheController.addToCacheList(self.__WB_MANIFEST);

if (__ATC_PWA_REMOVING__) {
  scope.addEventListener("message", (event) => {
    const messageEvent = event as ExtendableMessage;
    const data = messageEvent.data as Record<string, unknown> | null;
    if (!data || typeof data.type !== "string") return;
    if (data.type === "GET_RELEASE") {
      messageEvent.ports[0]?.postMessage({ type: "RELEASE_IDENTITY", identity });
      return;
    }
    if (
      data.type === "PWA_REMOVE" &&
      messageEvent.source &&
      isRelevantClient(messageEvent.source) &&
      validTarget(data.target)
    ) {
      messageEvent.waitUntil(removePortalWorker());
    }
  });
  scope.addEventListener("activate", (event) => {
    (event as unknown as { waitUntil(value: Promise<unknown>): void }).waitUntil(
      removePortalWorker(),
    );
  });
} else {
  scope.addEventListener("install", (event) => {
    void precacheController.install(event as Parameters<typeof precacheController.install>[0]);
  });
  scope.addEventListener("fetch", (event) => {
    const fetchEvent = event as unknown as {
      request: Request;
      respondWith(response: Promise<Response>): void;
    };
    const url = new URL(fetchEvent.request.url);
    if (fetchEvent.request.mode === "navigate") {
      if (
        // The server validates Facebook share cards and returns the canonical storefront link.
        /^\/(?:api|p|invoices|health|\.well-known|privacy-policy|terms|data-deletion)(?:\/|\?|$)/.test(
          url.pathname,
        )
      )
        return;
      fetchEvent.respondWith(
        precacheController.matchPrecache("/index.html").then((cached) => {
          if (cached) return cached;
          return fetch(fetchEvent.request);
        }),
      );
      return;
    }
    if (
      url.origin !== scope.location.origin ||
      !precacheController.getCacheKeyForURL(fetchEvent.request.url)
    )
      return;
    fetchEvent.respondWith(
      precacheController.matchPrecache(fetchEvent.request).then((cached) => {
        if (cached) return cached;
        return fetch(fetchEvent.request);
      }),
    );
  });

  scope.addEventListener("message", (event) => {
    const messageEvent = event as ExtendableMessage;
    const data = messageEvent.data as Record<string, unknown> | null;
    if (!data || typeof data.type !== "string") return;
    if (data.type === "GET_RELEASE") {
      messageEvent.ports[0]?.postMessage({
        type: "RELEASE_IDENTITY",
        identity,
      });
      return;
    }
    if (
      data.type === "VERIFY_CLIENT_RELEASE" &&
      messageEvent.source &&
      isRelevantClient(messageEvent.source) &&
      validTarget(data.target)
    ) {
      messageEvent.waitUntil(cleanupOldPrecacheCaches());
      return;
    }
    if (
      data.type === "SKIP_WAITING" &&
      messageEvent.source &&
      isRelevantClient(messageEvent.source)
    ) {
      // The currently deployed worker uses this guarded message for its one-time upgrade.
      const source = messageEvent.source;
      messageEvent.ports[0]?.postMessage({ accepted: true });
      void scope
        .skipWaiting()
        .catch(() => source.postMessage({ type: "UPDATE_FAILED", target: identity }));
      return;
    }
    if (data.type === "PREPARE_UPDATE") {
      messageEvent.waitUntil(coordinateUpdate(messageEvent, data));
    }
  });

  scope.addEventListener("activate", (event) => {
    (event as unknown as { waitUntil(value: Promise<unknown>): void }).waitUntil(
      (async () => {
        const operation = await loadUpdateOperation();
        await scope.clients.claim();
        if (operation) {
          await tellClients(await windowClients(), {
            type: "UPDATE_ACTIVATED",
            operationId: operation.operationId,
            target: identity,
          });
        }
      })(),
    );
  });
}
