import { isReleaseIdentity, type ReleaseIdentity } from "./release-identity";

// Native registration avoids Workbox's automatic reload of other open clients.
// Activation is only requested by the local, guarded refresh action.
let registration: Promise<ServiceWorkerRegistration> | undefined;
export function registerPortalWorker() {
  if (!("serviceWorker" in navigator) || !window.isSecureContext) return undefined;
  try {
    registration ??= navigator.serviceWorker.register("/sw.js", {
      scope: "/",
      updateViaCache: "none",
    });
    return registration;
  } catch {
    return Promise.reject(new Error("PWA_REGISTRATION_UNAVAILABLE"));
  }
}

export function readWorkerRelease(worker: ServiceWorker): Promise<ReleaseIdentity | null> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timeout = window.setTimeout(() => {
      channel.port1.close();
      channel.port2.close();
      resolve(null);
    }, 3000);
    channel.port1.onmessage = (event: MessageEvent<{ type?: string; identity?: unknown }>) => {
      window.clearTimeout(timeout);
      channel.port1.close();
      channel.port2.close();
      resolve(
        event.data?.type === "RELEASE_IDENTITY" && isReleaseIdentity(event.data.identity)
          ? event.data.identity
          : null,
      );
    };
    try {
      worker.postMessage({ type: "GET_RELEASE" }, [channel.port2]);
    } catch {
      window.clearTimeout(timeout);
      channel.port1.close();
      channel.port2.close();
      resolve(null);
    }
  });
}

export function reloadPortal() {
  window.location.reload();
}
