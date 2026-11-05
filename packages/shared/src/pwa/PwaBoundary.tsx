import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useIsMutating, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, X } from "lucide-react";
import { useAuth } from "../contexts/AuthContext";
import { useLanguage } from "../i18n";
import { useModalFocus } from "../components/common/Dialog";
import IconButton from "../components/common/IconButton";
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
        'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="search"]), textarea',
      ),
    ).some((input) => input.value.length > 0)
  );
}

export function PwaBoundary(props: PwaProps) {
  return props.enabled ? <EnabledPwaBoundary {...props} /> : props.children;
}
function EnabledPwaBoundary({ children, enabled, release, publicOfflineContent }: PwaProps) {
  const { t } = useLanguage();
  const { loading, refreshUser, authReadState } = useAuth();
  const client = useQueryClient();
  const mutationCount = useIsMutating();
  const [online, setOnline] = useState(() => navigator.onLine);
  const [needsValidation, setNeedsValidation] = useState(() => !navigator.onLine);
  const [checking, setChecking] = useState(false);
  const [waiting, setWaiting] = useState<ServiceWorkerRegistration>();
  const [noticeDismissed, setNoticeDismissed] = useState(false);
  const [deferred, setDeferred] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [requestingUpdate, setRequestingUpdate] = useState(false);
  const [install, setInstall] = useState<InstallPrompt>();
  const [standalone, setStandalone] = useState(
    () => window.matchMedia("(display-mode: standalone)").matches,
  );
  const connectionRef = useRef<HTMLElement>(null);
  const releaseWindow = useRef<(() => Promise<void>) | undefined>(undefined);
  const blockUpdates = useRef(true);
  blockUpdates.current = Boolean(
    loading || checking || needsValidation || !online || client.isMutating(),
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
    mode.addEventListener("change", modeChanged);
    return () => {
      release();
      unsubscribe();
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", onlineHint);
      window.removeEventListener("beforeinstallprompt", installPrompt);
      window.removeEventListener("appinstalled", installed);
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
            setNoticeDismissed(false);
          }
        };
        const listeners: (() => void)[] = [];
        const found = () => {
          const worker = reg.installing;
          if (!worker) return;
          const installed = () => {
            if (worker.state === "installed" && navigator.serviceWorker.controller) {
              setWaiting(reg);
              setNoticeDismissed(false);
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
  const updateBlockReason = mutationCount > 0 || loading ? "pwaUpdateFinishWork" : undefined;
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
                <Button type="button" variant="secondary" onClick={() => setNoticeDismissed(false)}>
                  {t("pwaUpdateAvailable")}
                </Button>
              )}
            </div>
          </details>
        </aside>
      )}
      {waiting && !noticeDismissed && !blocked && (
        <section
          aria-label={t("pwaUpdateAvailable")}
          className="fixed left-1/2 top-[calc(env(safe-area-inset-top,0px)+0.5rem)] z-50 flex max-w-[calc(100vw-1rem)] -translate-x-1/2 items-center gap-1.5 rounded-full border border-slate-300 bg-white/95 py-1 pl-3 pr-1.5 text-slate-900 shadow-md backdrop-blur"
        >
          <p className="sr-only" role="status" aria-live="polite">
            {t("pwaUpdateAvailable")}
          </p>
          <span className="max-w-[7.5rem] truncate text-xs font-semibold">
            {t("pwaUpdateAvailable")}
          </span>
          <Button
            type="button"
            variant="secondary"
            loading={requestingUpdate}
            disabled={Boolean(updateBlockReason)}
            aria-describedby={updateBlockReason || deferred ? "pwa-update-reason" : undefined}
            leftIcon={<RefreshCw className="size-4" aria-hidden="true" />}
            className="whitespace-nowrap"
            onClick={() => void update()}
          >
            {t("pwaUpdateNow")}
          </Button>
          <IconButton
            label={t("pwaLater")}
            tooltip={t("pwaLater")}
            icon={<X className="size-4" />}
            disabled={requestingUpdate}
            onClick={() => setNoticeDismissed(true)}
          />
          {(updateBlockReason || deferred) && (
            <p
              id="pwa-update-reason"
              className="absolute left-1/2 top-[calc(100%+0.5rem)] w-max max-w-[calc(100vw-1rem)] -translate-x-1/2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-md"
              role="status"
              aria-live="polite"
            >
              {t(updateBlockReason ?? "pwaUpdateDeferred")}
            </p>
          )}
        </section>
      )}
    </>
  );
}
