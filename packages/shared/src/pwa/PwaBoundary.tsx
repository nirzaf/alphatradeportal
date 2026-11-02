import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useIsMutating, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../contexts/AuthContext";
import { useLanguage } from "../i18n";
import { useModalFocus } from "../components/common/Dialog";
import { Button } from "../components/ui/Button";
import { RequestError } from "../api/client";
import { registerPortalWorker, reloadPortal } from "./registration";

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};
const windowLock = "alphatrade-pwa-window";

type PwaProps = {
  children: ReactNode;
  enabled: boolean;
  release?: string;
  publicOfflineContent?: ReactNode;
};
function hasUnfinishedSurface() {
  return (
    Boolean(document.querySelector('[role="dialog"], [aria-busy="true"]')) ||
    Array.from(
      document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
        'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]), textarea',
      ),
    ).some((input) => input.value.length > 0)
  );
}

export function PwaBoundary(props: PwaProps) {
  return props.enabled ? <EnabledPwaBoundary {...props} /> : props.children;
}
function EnabledPwaBoundary({ children, enabled, release, publicOfflineContent }: PwaProps) {
  const { t } = useLanguage();
  const { user, loading, refreshUser, authReadState } = useAuth();
  const client = useQueryClient();
  const mutationCount = useIsMutating();
  const [edited, setEdited] = useState(false);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [needsValidation, setNeedsValidation] = useState(() => !navigator.onLine);
  const [checking, setChecking] = useState(false);
  const [waiting, setWaiting] = useState<ServiceWorkerRegistration>();
  const [later, setLater] = useState(false);
  const [deferred, setDeferred] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [requestingUpdate, setRequestingUpdate] = useState(false);
  const [install, setInstall] = useState<InstallPrompt>();
  const [standalone, setStandalone] = useState(
    () => window.matchMedia("(display-mode: standalone)").matches,
  );
  const connectionRef = useRef<HTMLElement>(null);
  const dirty = useRef(false);
  const releaseWindow = useRef<(() => Promise<void>) | undefined>(undefined);
  const blockUpdates = useRef(true);
  blockUpdates.current = Boolean(
    user ||
    loading ||
    checking ||
    needsValidation ||
    !online ||
    dirty.current ||
    client.isMutating(),
  );

  const holdWindow = useCallback(() => {
    if (!navigator.locks) return async () => {};
    const controller = new AbortController();
    let release: (() => void) | undefined;
    const held = navigator.locks
      .request(
        windowLock,
        { mode: "shared", signal: controller.signal },
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
      )
      .catch(() => {});
    const dispose = async () => {
      controller.abort();
      release?.();
      await held;
    };
    releaseWindow.current = dispose;
    return dispose;
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const release = holdWindow();
    const changed = (event: Event) => {
      if (event.isTrusted) {
        dirty.current = true;
        setEdited(true);
        blockUpdates.current = true;
      }
    };
    const offline = () => {
      setOnline(false);
      setNeedsValidation(true);
    };
    const onlineHint = () => setOnline(true); // A hint alone never unlocks business screens.
    const installPrompt = (event: Event) => {
      event.preventDefault();
      setInstall(event as InstallPrompt);
    };
    const installed = () => {
      setInstall(undefined);
      setStandalone(true);
    };
    const mode = window.matchMedia("(display-mode: standalone)");
    const modeChanged = () => setStandalone(mode.matches);
    const failedRead = () => {
      const networkFailure = client
        .getQueryCache()
        .getAll()
        .some(
          (query) =>
            query.isActive() &&
            query.state.error instanceof RequestError &&
            query.state.error.kind === "network",
        );
      if (networkFailure) setNeedsValidation(true);
    };
    const unsubscribe = client.getQueryCache().subscribe(failedRead);
    window.addEventListener("offline", offline);
    window.addEventListener("online", onlineHint);
    window.addEventListener("beforeinstallprompt", installPrompt);
    window.addEventListener("appinstalled", installed);
    document.addEventListener("input", changed, true);
    document.addEventListener("change", changed, true);
    mode.addEventListener("change", modeChanged);
    return () => {
      release();
      unsubscribe();
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", onlineHint);
      window.removeEventListener("beforeinstallprompt", installPrompt);
      window.removeEventListener("appinstalled", installed);
      document.removeEventListener("input", changed, true);
      document.removeEventListener("change", changed, true);
      mode.removeEventListener("change", modeChanged);
    };
  }, [client, enabled, holdWindow]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let cleanup = () => {};
    void registerPortalWorker()
      ?.then((reg) => {
        if (!active) return;
        const inspect = () => {
          if (reg.waiting) {
            setWaiting(reg);
            setLater(false);
          }
        };
        const listeners: (() => void)[] = [];
        const found = () => {
          const worker = reg.installing;
          if (!worker) return;
          const installed = () => {
            if (worker.state === "installed" && navigator.serviceWorker.controller) {
              setWaiting(reg);
              setLater(false);
            }
          };
          worker.addEventListener("statechange", installed);
          listeners.push(() => worker.removeEventListener("statechange", installed));
        };
        inspect();
        reg.addEventListener("updatefound", found);
        // One check when this document starts; the browser also checks on navigations.
        void reg.update().catch(() => {});
        cleanup = () => {
          reg.removeEventListener("updatefound", found);
          listeners.forEach((remove) => remove());
        };
      })
      .catch(() => {}); // Registration failure must leave the online site usable.
    return () => {
      active = false;
      cleanup();
    };
  }, [enabled]);

  const retry = async () => {
    if (checking || !navigator.onLine) return;
    setChecking(true);
    try {
      await refreshUser();
      // Refetch reads only. No mutation queue or replay is introduced.
      await client.invalidateQueries();
      setNeedsValidation(
        client
          .getQueryCache()
          .getAll()
          .some(
            (query) =>
              query.isActive() &&
              query.state.error instanceof RequestError &&
              query.state.error.kind === "network",
          ),
      );
    } catch {
      setNeedsValidation(true);
    } finally {
      setChecking(false);
    }
  };
  const update = async () => {
    if (
      requestingUpdate ||
      blockUpdates.current ||
      hasUnfinishedSurface() ||
      !navigator.locks ||
      !waiting?.waiting
    ) {
      setDeferred(true);
      return;
    }
    // Every document holds a shared lock; exclusive acquisition refuses activation
    // while another tab/window could lose its old lazy chunks or unfinished work.
    await releaseWindow.current?.();
    let completed: Promise<void> | undefined;
    try {
      await navigator.locks.request(
        windowLock,
        { mode: "exclusive", ifAvailable: true },
        async (lock) => {
          if (!lock || blockUpdates.current || hasUnfinishedSurface() || client.isMutating()) {
            setDeferred(true);
            return;
          }
          const worker = waiting.waiting;
          if (!worker) return;
          setRequestingUpdate(true);
          let started: () => void = () => {};
          const activationStarted = new Promise<void>((resolve) => {
            started = resolve;
          });
          completed = new Promise<void>((resolve) => {
            // A posted activation request cannot be cancelled. Keep the app
            // inert if it is slow, and retain the listener for late activation.
            const timeout = window.setTimeout(() => setDeferred(true), 15000);
            function changed() {
              // New navigations wait on the activating worker. Release the window
              // lock at that point so activation can finish its storage cleanup.
              if (worker?.state === "activating" || worker?.state === "activated") {
                setUpdating(true);
                started();
              }
              if (worker?.state === "redundant") {
                window.clearTimeout(timeout);
                worker.removeEventListener("statechange", changed);
                setRequestingUpdate(false);
                setUpdating(false);
                setDeferred(true);
                started();
                resolve();
                return;
              }
              if (worker?.state !== "activated") return;
              window.clearTimeout(timeout);
              worker.removeEventListener("statechange", changed);
              reloadPortal();
              resolve();
            }
            worker.addEventListener("statechange", changed);
            worker.postMessage({ type: "SKIP_WAITING" });
          });
          await activationStarted;
        },
      );
      await completed;
    } catch {
      setRequestingUpdate(false);
      setUpdating(false);
      setDeferred(true);
    }
    holdWindow();
  };
  const updateBlockReason = user
    ? "pwaUpdateSignOut"
    : edited || mutationCount > 0 || loading
      ? "pwaUpdateFinishWork"
      : undefined;
  const blocked =
    !online || needsValidation || checking || updating || authReadState === "unavailable";
  useModalFocus(connectionRef, enabled && blocked, () => {});
  if (!enabled) return children;
  return (
    <>
      <div data-release={release} hidden={blocked} inert={blocked || requestingUpdate || undefined}>
        {children}
      </div>
      {blocked && (
        <main
          ref={connectionRef}
          tabIndex={-1}
          className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-5 p-6"
          aria-busy={checking}
        >
          <img src="/pwa-192x192.png" alt="Alpha Trade Centre" width="96" height="96" />
          <h1 className="text-2xl font-bold">{t(updating ? "pwaUpdating" : "pwaOffline")}</h1>
          <p className="text-slate-700" role="status">
            {t(updating ? "pwaUpdatingHelp" : "pwaOnlineRequired")}
          </p>
          {!updating && (
            <Button
              type="button"
              variant="secondary"
              disabled={!online || checking}
              onClick={() => void retry()}
            >
              {t(checking ? "pwaChecking" : "pwaRetry")}
            </Button>
          )}
          {authReadState === "unavailable" && <p role="status">{t("pwaUnavailable")}</p>}
          {!updating && !requestingUpdate && publicOfflineContent}
        </main>
      )}
      {!blocked && (
        <aside
          aria-label={t("pwaAppOptions")}
          className="m-3 w-fit max-w-[calc(100vw-1.5rem)] rounded-xl border border-slate-200 bg-white p-2 text-slate-900 shadow-sm"
        >
          <details>
            <summary className="min-h-11 cursor-pointer rounded-lg px-3 py-3 text-sm font-semibold focus-visible:outline-2">
              {t("pwaAppOptions")}
              {waiting ? " •" : ""}
            </summary>
            <div className="flex max-w-sm flex-col gap-3 p-3 text-sm">
              {!standalone &&
                (install ? (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      const prompt = install;
                      setInstall(undefined);
                      void prompt
                        .prompt()
                        .then(() => prompt.userChoice)
                        .catch(() => {});
                    }}
                  >
                    {t("pwaInstall")}
                  </Button>
                ) : (
                  <p>
                    {t(
                      /iPad|iPhone|iPod/.test(navigator.userAgent)
                        ? "pwaInstallIos"
                        : "pwaInstallHelp",
                    )}
                  </p>
                ))}
              <p>{t(publicOfflineContent ? "pwaShellAndGuide" : "pwaShellOnly")}</p>
              {waiting && (
                <Button type="button" variant="secondary" onClick={() => setLater(false)}>
                  {t("pwaUpdateAvailable")}
                </Button>
              )}
            </div>
          </details>
        </aside>
      )}
      {waiting && !later && !blocked && (
        <section
          role="status"
          aria-label={t("pwaUpdateAvailable")}
          className="fixed right-3 bottom-20 z-50 max-w-sm rounded-xl border border-slate-300 bg-white p-4 text-slate-900 shadow-lg"
        >
          <p className="font-semibold">{t("pwaUpdateAvailable")}</p>
          <p className="my-3 text-sm">{t("pwaUpdateSafety")}</p>
          {(updateBlockReason || deferred) && (
            <p id="pwa-update-reason" className="mb-3 text-sm" role="status">
              {t(updateBlockReason ?? "pwaUpdateDeferred")}
            </p>
          )}
          <div className="flex gap-3">
            <Button
              type="button"
              variant="secondary"
              loading={requestingUpdate}
              disabled={Boolean(updateBlockReason)}
              aria-describedby={updateBlockReason || deferred ? "pwa-update-reason" : undefined}
              onClick={() => void update()}
            >
              {t("pwaUpdateNow")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={requestingUpdate}
              onClick={() => setLater(true)}
            >
              {t("pwaLater")}
            </Button>
          </div>
        </section>
      )}
    </>
  );
}
