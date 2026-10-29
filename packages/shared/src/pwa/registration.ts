// Native registration avoids Workbox's automatic reload of other open clients.
// Activation is only requested by the local, guarded Update now action.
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

export function reloadPortal() {
  window.location.reload();
}
