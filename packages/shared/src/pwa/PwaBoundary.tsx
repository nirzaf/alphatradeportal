import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useIsMutating, useQueryClient } from "@tanstack/react-query";
import { RefreshCw, X } from "lucide-react";
import { useAuth } from "../contexts/AuthContext";
import { useLanguage } from "../i18n";
import { useModalFocus } from "../components/common/Dialog";
import IconButton from "../components/common/IconButton";
import { Button } from "../components/ui/Button";
import { RequestError } from "../api/client";
import { getAppUpdateState, requestAppUpdate } from "../api/app-updates";
import { isSupportSession } from "../auth/support-session";
import {
  getUpdateBlockers,
  isUpdateQuiescing,
  releaseUpdateQuiescence,
  setUpdateQuiescence,
  subscribeUpdateBlockers,
  type UpdateBlockerKind,
} from "./update-registry";
import {
  isReleaseIdentity,
  sameRelease,
  type PortalName,
  type ReleaseIdentity,
} from "./release-identity";
import { readWorkerRelease, registerPortalWorker, reloadPortal } from "./registration";

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
};
type UpdateStatus =
  "idle" | "requested" | "waiting" | "preparing" | "activating" | "failed" | "mismatch" | "success";
type PwaMessage = {
  type?: string;
  operationId?: string;
  target?: unknown;
  blockers?: unknown;
  readyCount?: number;
  clientCount?: number;
};
type PwaProps = {
  children: ReactNode;
  enabled: boolean;
  portal?: PortalName;
  release?: string;
  buildId?: string;
  deploymentGeneration?: string;
  publicOfflineContent?: ReactNode;
};

const ACCEPTED_UPDATE_KEY = "atc:pwa:accepted-update:v1";
const UPDATE_PROTOCOL_VERSION = 1;
const REMOTE_REQUEST_TIMEOUT_MS = 5_000;
const SAFE_BLOCKERS = new Set<UpdateBlockerKind>([
  "dirty_form",
  "write_in_flight",
  "upload_in_flight",
  "outcome_unknown",
  "volatile_work",
  "offline",
  "auth_unavailable",
]);

function targetKey(target: ReleaseIdentity) {
  return [target.portal, target.buildId, target.deploymentGeneration].join(":");
}

function storageKey(kind: string, target: ReleaseIdentity) {
  return "atc:pwa:" + kind + ":" + encodeURIComponent(targetKey(target));
}

function safeStorageGet(storage: Storage, key: string) {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(storage: Storage, key: string, value: string | null) {
  try {
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
  } catch {
    return;
  }
}

function sanitizedBlockers(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  return values
    .filter(
      (value): value is string =>
        typeof value === "string" &&
        (SAFE_BLOCKERS.has(value as UpdateBlockerKind) ||
          value === "unresponsive" ||
          value === "release_mismatch"),
    )
    .slice(0, 8);
}

function blockerMessageKey(kind: string) {
  if (kind === "dirty_form" || kind === "volatile_work") return "pwaUpdateBlockDirty";
  if (kind === "write_in_flight" || kind === "upload_in_flight") return "pwaUpdateBlockWrite";
  if (kind === "outcome_unknown") return "pwaUpdateBlockUnknown";
  if (kind === "offline") return "pwaUpdateBlockOffline";
  if (kind === "auth_unavailable") return "pwaUpdateBlockAuth";
  return "pwaUpdateBlockOther";
}

function toReleaseIdentity(value: unknown): ReleaseIdentity | null {
  if (!isReleaseIdentity(value)) return null;
  return value;
}

function identityFromApi(target: {
  portal: PortalName;
  buildId: string;
  releaseSha: string;
  deploymentGeneration: string;
  protocolVersion: number;
}): ReleaseIdentity {
  return {
    portal: target.portal,
    buildId: target.buildId,
    releaseSha: target.releaseSha,
    deploymentGeneration: target.deploymentGeneration,
    protocolVersion: target.protocolVersion,
  };
}

export function PwaBoundary(props: PwaProps) {
  return props.enabled ? <EnabledPwaBoundary {...props} /> : props.children;
}

function EnabledPwaBoundary({
  children,
  enabled,
  portal = "buyer",
  release = "unknown",
  buildId = "unknown",
  deploymentGeneration = "unknown",
  publicOfflineContent,
}: PwaProps) {
  const { t } = useLanguage();
  const { user, loading, refreshUser, authReadState } = useAuth();
  const client = useQueryClient();
  const mutationCount = useIsMutating();
  // Both coordination endpoints require an active account in its own portal.
  const updateUserId = user?.status === "active" && !isSupportSession() ? user.id : undefined;
  const bundleIdentity = useMemo<ReleaseIdentity>(
    () => ({
      portal,
      buildId,
      releaseSha: release,
      deploymentGeneration,
      protocolVersion: UPDATE_PROTOCOL_VERSION,
    }),
    [buildId, deploymentGeneration, portal, release],
  );
  const [online, setOnline] = useState(() => navigator.onLine);
  const [needsValidation, setNeedsValidation] = useState(() => !navigator.onLine);
  const [checking, setChecking] = useState(false);
  const [registration, setRegistration] = useState<ServiceWorkerRegistration>();
  const [waiting, setWaiting] = useState<ServiceWorker>();
  const [waitingIdentity, setWaitingIdentity] = useState<ReleaseIdentity | null>(null);
  const [target, setTarget] = useState<ReleaseIdentity | null>(null);
  const [localBlockers, setLocalBlockers] = useState(getUpdateBlockers);
  const [remoteBlockers, setRemoteBlockers] = useState<string[]>([]);
  const [localPending, setLocalPending] = useState(false);
  const [status, setStatus] = useState<UpdateStatus>("idle");
  const [noticeDismissed, setNoticeDismissed] = useState(false);
  const [remoteRequestFailed, setRemoteRequestFailed] = useState(false);
  const [requestingIntent, setRequestingIntent] = useState(false);
  const [progress, setProgress] = useState<{ ready: number; total: number }>();
  const [install, setInstall] = useState<InstallPrompt>();
  const [standalone, setStandalone] = useState(
    () => window.matchMedia("(display-mode: standalone)").matches,
  );
  const connectionRef = useRef<HTMLElement>(null);
  const activeOperation = useRef<string | null>(null);
  const mismatchSource = useRef<"api_manifest" | "waiting_worker" | "controller" | "worker" | null>(
    null,
  );
  const manifestRequestSequence = useRef(0);
  const remoteRequestSequence = useRef(0);
  const automaticAttempted = useRef<string | null>(null);
  const reloadInitiated = useRef<string | null>(null);
  const previousBlockerCount = useRef(localBlockers.length);
  const operationTimer = useRef<number | undefined>(undefined);
  const offlineProbeAttempted = useRef(false);
  const latest = useRef({
    bundleIdentity,
    target,
    localBlockers,
    online,
    loading,
    authReadState,
    mutationCount,
    client,
    userId: updateUserId,
  });
  latest.current = {
    bundleIdentity,
    target,
    localBlockers,
    online,
    loading,
    authReadState,
    mutationCount,
    client,
    userId: updateUserId,
  };

  const currentBlockers = useCallback(() => {
    const current = latest.current;
    const kinds = getUpdateBlockers().map((blocker) => blocker.kind);
    if (!current.online) kinds.push("offline");
    if (current.loading || current.authReadState === "unavailable") kinds.push("auth_unavailable");
    if (current.mutationCount > 0 || current.client.isMutating() > 0) kinds.push("write_in_flight");
    return [...new Set(kinds)];
  }, []);
  const visibleBlockers = useMemo(() => {
    const blockers = [...localBlockers];
    if (!online) blockers.push({ kind: "offline", owner: "connection" });
    if (loading || authReadState === "unavailable")
      blockers.push({ kind: "auth_unavailable", owner: "session" });
    if (
      (mutationCount > 0 || client.isMutating() > 0) &&
      !blockers.some((item) => item.kind === "write_in_flight")
    )
      blockers.push({ kind: "write_in_flight", owner: "operation" });
    return blockers;
  }, [authReadState, client, loading, localBlockers, mutationCount, online]);

  const loadReleaseManifest = useCallback(async () => {
    const sequence = ++manifestRequestSequence.current;
    try {
      const response = await fetch("/app-release.json", {
        cache: "no-store",
        credentials: "omit",
      });
      if (!response.ok) throw new Error("RELEASE_MANIFEST_UNAVAILABLE");
      const identity = toReleaseIdentity(await response.json());
      if (!identity || identity.portal !== portal) throw new Error("RELEASE_MANIFEST_INVALID");
      if (sequence !== manifestRequestSequence.current) return;
      setTarget((current) => (current && sameRelease(current, identity) ? current : identity));
    } catch {
      if (sequence === manifestRequestSequence.current) setTarget(null);
    }
  }, [portal]);

  const inspectRegistration = useCallback(async (reg: ServiceWorkerRegistration) => {
    const candidate = reg.waiting;
    setWaiting(candidate ?? undefined);
    if (!candidate) {
      setWaitingIdentity(null);
      return;
    }
    const identity = await readWorkerRelease(candidate);
    if (identity?.removing) {
      candidate.postMessage({ type: "PWA_REMOVE", target: identity });
      setWaitingIdentity(null);
      return;
    }
    setWaitingIdentity(identity);
  }, []);

  const beginUpdate = useCallback(
    (currentTarget: ReleaseIdentity, force = false) => {
      const key = targetKey(currentTarget);
      if (activeOperation.current || !waiting || !waitingIdentity) return;
      if (!sameRelease(waitingIdentity, currentTarget)) {
        mismatchSource.current = "waiting_worker";
        setStatus("mismatch");
        return;
      }
      if (sameRelease(bundleIdentity, currentTarget)) {
        setStatus("success");
        safeStorageSet(localStorage, storageKey("pending", currentTarget), null);
        setLocalPending(false);
        return;
      }
      const blockers = currentBlockers();
      if (blockers.length) {
        setRemoteBlockers(blockers);
        setStatus("waiting");
        return;
      }
      setRemoteBlockers([]);
      if (!force && automaticAttempted.current === key) return;
      automaticAttempted.current = key;
      const operationId = globalThis.crypto?.randomUUID?.() ?? Date.now() + "-" + Math.random();
      activeOperation.current = operationId;
      setStatus("requested");
      try {
        waiting.postMessage({
          type: "PREPARE_UPDATE",
          operationId,
          target: currentTarget,
        });
      } catch {
        activeOperation.current = null;
        setStatus("failed");
      }
    },
    [bundleIdentity, currentBlockers, waiting, waitingIdentity],
  );

  const checkRemoteRequest = useCallback(async () => {
    if (!updateUserId || !target || !navigator.onLine) return;
    const sequence = ++remoteRequestSequence.current;
    const checkedTarget = target;
    const checkedUserId = updateUserId;
    try {
      const state = await getAppUpdateState();
      if (
        sequence !== remoteRequestSequence.current ||
        latest.current.userId !== checkedUserId ||
        !latest.current.target ||
        !sameRelease(latest.current.target, checkedTarget)
      )
        return;
      const apiTarget = identityFromApi(state.target);
      if (!sameRelease(apiTarget, checkedTarget)) {
        if (mismatchSource.current === null || mismatchSource.current === "api_manifest")
          mismatchSource.current = "api_manifest";
        setStatus("mismatch");
        return;
      }
      if (mismatchSource.current === "api_manifest") {
        mismatchSource.current = null;
        if (sameRelease(bundleIdentity, checkedTarget)) {
          safeStorageSet(localStorage, storageKey("pending", checkedTarget), null);
          setLocalPending(false);
          setStatus("idle");
        } else if (
          localPending ||
          state.request?.deploymentGeneration === checkedTarget.deploymentGeneration
        ) {
          setStatus("requested");
          if (state.request?.deploymentGeneration === checkedTarget.deploymentGeneration) {
            safeStorageSet(localStorage, storageKey("pending", checkedTarget), "1");
            setLocalPending(true);
          }
          automaticAttempted.current = null;
          beginUpdate(checkedTarget);
        } else {
          setStatus("idle");
        }
      }
      if (
        state.request?.deploymentGeneration === checkedTarget.deploymentGeneration &&
        !sameRelease(bundleIdentity, checkedTarget)
      ) {
        safeStorageSet(localStorage, storageKey("pending", checkedTarget), "1");
        setLocalPending(true);
        setStatus("requested");
        automaticAttempted.current = null;
        beginUpdate(checkedTarget);
      }
    } catch {
      // REST polling is a recovery path; a local update can still proceed if it fails.
    }
  }, [beginUpdate, bundleIdentity, localPending, target, updateUserId]);

  const verifyAndReload = useCallback(async (expected: ReleaseIdentity) => {
    const controller = navigator.serviceWorker?.controller;
    if (!controller) {
      setStatus("failed");
      return;
    }
    const controllerIdentity = await readWorkerRelease(controller);
    if (!controllerIdentity || !sameRelease(controllerIdentity, expected)) {
      mismatchSource.current = "controller";
      setStatus("mismatch");
      return;
    }
    const key = targetKey(expected);
    const reloadKey = storageKey("reload", expected);
    if (reloadInitiated.current === key) return;
    if (safeStorageGet(sessionStorage, reloadKey)) {
      setStatus("failed");
      return;
    }
    reloadInitiated.current = key;
    safeStorageSet(sessionStorage, reloadKey, "1");
    reloadPortal();
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeUpdateBlockers(() => setLocalBlockers(getUpdateBlockers()));
    const refreshBlockers = () => setLocalBlockers(getUpdateBlockers());
    const offline = () => {
      setOnline(false);
      setNeedsValidation(true);
    };
    const onlineHint = () => {
      setOnline(true);
      void loadReleaseManifest();
    };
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
    const unsubscribeReads = client.getQueryCache().subscribe(failedRead);
    const onFocus = () => {
      if (document.visibilityState === "visible") {
        automaticAttempted.current = null;
        void loadReleaseManifest();
        void registration?.update().catch(() => {});
        if (localPending && target) beginUpdate(target);
        void checkRemoteRequest();
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (!target || event.key !== storageKey("pending", target)) return;
      const pending = event.newValue === "1";
      setLocalPending(pending);
      if (!pending) automaticAttempted.current = null;
    };
    const onMessage = (event: MessageEvent<PwaMessage>) => {
      const message = event.data;
      if (!message || typeof message.type !== "string") return;
      const port = event.ports[0];
      if (message.type === "CHECK_CLIENT_RELEASE") {
        port?.postMessage({ identity: latest.current.bundleIdentity });
        return;
      }
      if (message.type === "CHECK_UPDATE_READY" || message.type === "PREPARE_UPDATE") {
        const operationId = message.operationId;
        const messageTarget = toReleaseIdentity(message.target);
        const currentTarget = latest.current.target;
        const replyWith = (ready: boolean, blockers: string[]) =>
          port?.postMessage({
            ready,
            blockers: blockers.slice(0, 8),
            protocolVersion: UPDATE_PROTOCOL_VERSION,
            portal,
            buildId,
          });
        if (
          typeof operationId !== "string" ||
          !messageTarget ||
          messageTarget.portal !== portal ||
          messageTarget.protocolVersion !== UPDATE_PROTOCOL_VERSION ||
          !currentTarget ||
          !sameRelease(messageTarget, currentTarget)
        ) {
          replyWith(false, ["release_mismatch"]);
          return;
        }
        if (message.type === "CHECK_UPDATE_READY") {
          const blockers = currentBlockers();
          replyWith(blockers.length === 0, blockers);
          return;
        }
        if (!setUpdateQuiescence(operationId)) {
          replyWith(false, ["write_in_flight"]);
          return;
        }
        setStatus("preparing");
        void Promise.resolve().then(() => {
          const blockers = currentBlockers();
          if (blockers.length) {
            releaseUpdateQuiescence(operationId);
            setStatus("waiting");
            replyWith(false, blockers);
            return;
          }
          safeStorageSet(
            sessionStorage,
            ACCEPTED_UPDATE_KEY,
            JSON.stringify({ operationId, target: messageTarget }),
          );
          replyWith(true, []);
        });
        return;
      }
      if (message.target) {
        const messageTarget = toReleaseIdentity(message.target);
        if (
          !messageTarget ||
          !latest.current.target ||
          !sameRelease(messageTarget, latest.current.target)
        )
          return;
      }
      if (message.type === "RELEASE_UPDATE" && typeof message.operationId === "string") {
        releaseUpdateQuiescence(message.operationId);
        const accepted = safeStorageGet(sessionStorage, ACCEPTED_UPDATE_KEY);
        if (accepted?.includes(message.operationId)) {
          safeStorageSet(sessionStorage, ACCEPTED_UPDATE_KEY, null);
        }
        if (activeOperation.current === message.operationId) activeOperation.current = null;
        setStatus("waiting");
        return;
      }
      if (message.type === "UPDATE_WAITING") {
        setStatus("waiting");
        setProgress({
          ready: Number(message.readyCount) || 0,
          total: Number(message.clientCount) || 0,
        });
        return;
      }
      if (message.type === "UPDATE_BLOCKED") {
        if (activeOperation.current === message.operationId) activeOperation.current = null;
        window.clearTimeout(operationTimer.current);
        if (latest.current.target) {
          safeStorageSet(localStorage, storageKey("pending", latest.current.target), "1");
          setLocalPending(true);
        }
        setRemoteBlockers(sanitizedBlockers(message.blockers));
        setProgress({
          ready: Number(message.readyCount) || 0,
          total: Number(message.clientCount) || 0,
        });
        setStatus("waiting");
        return;
      }
      if (message.type === "UPDATE_BUSY") {
        if (activeOperation.current === message.operationId) activeOperation.current = null;
        setStatus("waiting");
        return;
      }
      if (message.type === "UPDATE_RELEASE_MISMATCH") {
        activeOperation.current = null;
        mismatchSource.current = "worker";
        setStatus("mismatch");
        return;
      }
      if (message.type === "UPDATE_FAILED") {
        if (typeof message.operationId === "string") {
          releaseUpdateQuiescence(message.operationId);
          const accepted = safeStorageGet(sessionStorage, ACCEPTED_UPDATE_KEY);
          if (accepted?.includes(message.operationId))
            safeStorageSet(sessionStorage, ACCEPTED_UPDATE_KEY, null);
        }
        if (activeOperation.current === message.operationId) activeOperation.current = null;
        setStatus("failed");
        return;
      }
      if (message.type === "UPDATE_ACTIVATING" || message.type === "UPDATE_ACTIVATED") {
        const messageTarget = toReleaseIdentity(message.target);
        let accepted: { operationId?: unknown; target?: unknown } | null;
        try {
          accepted = JSON.parse(safeStorageGet(sessionStorage, ACCEPTED_UPDATE_KEY) ?? "null") as {
            operationId?: unknown;
            target?: unknown;
          } | null;
        } catch {
          return;
        }
        const acceptedTarget = toReleaseIdentity(accepted?.target);
        if (
          typeof message.operationId !== "string" ||
          accepted?.operationId !== message.operationId ||
          !acceptedTarget ||
          !messageTarget ||
          !sameRelease(acceptedTarget, messageTarget)
        )
          return;
        setStatus("activating");
        window.clearTimeout(operationTimer.current);
        operationTimer.current = window.setTimeout(() => setStatus("failed"), 15000);
        if (message.type === "UPDATE_ACTIVATED") void verifyAndReload(messageTarget);
      }
    };
    const onControllerChange = () => {
      const accepted = safeStorageGet(sessionStorage, ACCEPTED_UPDATE_KEY);
      if (!accepted) return;
      try {
        const parsed = JSON.parse(accepted) as { operationId?: unknown; target?: unknown };
        const expected = toReleaseIdentity(parsed.target);
        if (typeof parsed.operationId === "string" && expected) void verifyAndReload(expected);
      } catch {
        setStatus("failed");
      }
    };
    window.addEventListener("offline", offline);
    window.addEventListener("online", onlineHint);
    window.addEventListener("beforeinstallprompt", installPrompt);
    window.addEventListener("appinstalled", installed);
    window.addEventListener("focus", onFocus);
    window.addEventListener("storage", onStorage);
    window.addEventListener("atc:app-update-requested", checkRemoteRequest);
    window.addEventListener("atc:app-update-state-check", checkRemoteRequest);
    document.addEventListener("visibilitychange", onFocus);
    mode.addEventListener("change", modeChanged);
    window.addEventListener("pageshow", refreshBlockers);
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("message", onMessage);
      navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    }
    void loadReleaseManifest();
    return () => {
      unsubscribe();
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", onlineHint);
      window.removeEventListener("beforeinstallprompt", installPrompt);
      window.removeEventListener("appinstalled", installed);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("atc:app-update-requested", checkRemoteRequest);
      window.removeEventListener("atc:app-update-state-check", checkRemoteRequest);
      document.removeEventListener("visibilitychange", onFocus);
      mode.removeEventListener("change", modeChanged);
      unsubscribeReads();
      window.removeEventListener("pageshow", refreshBlockers);
      window.clearTimeout(operationTimer.current);
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("message", onMessage);
        navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      }
    };
  }, [
    beginUpdate,
    buildId,
    checkRemoteRequest,
    client,
    currentBlockers,
    loadReleaseManifest,
    localPending,
    portal,
    registration,
    target,
    verifyAndReload,
  ]);

  useEffect(() => {
    let checkingRelease = false;
    const verifyClientRelease = async () => {
      const controller = navigator.serviceWorker?.controller;
      if (!controller || checkingRelease) return;
      checkingRelease = true;
      try {
        const controllerIdentity = await readWorkerRelease(controller);
        if (controllerIdentity && sameRelease(controllerIdentity, bundleIdentity))
          controller.postMessage({ type: "VERIFY_CLIENT_RELEASE", target: bundleIdentity });
      } finally {
        checkingRelease = false;
      }
    };
    const resume = () => {
      if (document.visibilityState === "visible") void verifyClientRelease();
    };
    void verifyClientRelease();
    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [bundleIdentity]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let cleanup = () => {};
    void registerPortalWorker()
      ?.then((reg) => {
        if (!active) return;
        setRegistration(reg);
        const inspect = () => void inspectRegistration(reg);
        const listeners: (() => void)[] = [];
        const found = () => {
          const worker = reg.installing;
          if (!worker) return;
          const installed = () => {
            if (worker.state === "installed" && navigator.serviceWorker.controller) {
              void loadReleaseManifest();
              inspect();
            }
            if (worker.state === "redundant" && activeOperation.current) {
              activeOperation.current = null;
              setStatus("failed");
            }
          };
          worker.addEventListener("statechange", installed);
          listeners.push(() => worker.removeEventListener("statechange", installed));
        };
        inspect();
        reg.addEventListener("updatefound", found);
        void reg.update().catch(() => {});
        cleanup = () => {
          reg.removeEventListener("updatefound", found);
          listeners.forEach((remove) => remove());
        };
      })
      .catch(() => {});
    return () => {
      active = false;
      cleanup();
    };
  }, [enabled, inspectRegistration, loadReleaseManifest]);

  useEffect(() => {
    if (!target) {
      setLocalPending(false);
      return;
    }
    const pending = safeStorageGet(localStorage, storageKey("pending", target)) === "1";
    setLocalPending(pending);
    setNoticeDismissed(safeStorageGet(localStorage, storageKey("dismissed", target)) === "1");
    if (sameRelease(bundleIdentity, target)) {
      safeStorageSet(localStorage, storageKey("pending", target), null);
      setLocalPending(false);
      const accepted = safeStorageGet(sessionStorage, ACCEPTED_UPDATE_KEY);
      const attempted = safeStorageGet(sessionStorage, storageKey("reload", target));
      if (accepted && attempted) {
        safeStorageSet(sessionStorage, ACCEPTED_UPDATE_KEY, null);
        safeStorageSet(sessionStorage, storageKey("reload", target), null);
        setStatus("success");
        window.setTimeout(() => setStatus("idle"), 5000);
      }
    } else if (safeStorageGet(sessionStorage, storageKey("reload", target))) {
      setStatus("failed");
    }
  }, [bundleIdentity, target]);

  useEffect(() => {
    const previousCount = previousBlockerCount.current;
    previousBlockerCount.current = visibleBlockers.length;
    if (
      previousCount > 0 &&
      visibleBlockers.length === 0 &&
      localPending &&
      target &&
      waitingIdentity &&
      sameRelease(waitingIdentity, target)
    ) {
      automaticAttempted.current = null;
      beginUpdate(target);
    }
  }, [beginUpdate, localPending, target, visibleBlockers.length, waitingIdentity]);

  useEffect(() => {
    if (
      !localPending ||
      !target ||
      !waitingIdentity ||
      visibleBlockers.length > 0 ||
      status === "activating" ||
      status === "failed" ||
      status === "mismatch"
    )
      return;
    if (automaticAttempted.current !== targetKey(target)) beginUpdate(target);
  }, [beginUpdate, localPending, status, target, visibleBlockers.length, waitingIdentity]);

  useEffect(() => {
    if (!updateUserId) return;
    let busy = false;
    let timer: number | undefined;
    const check = async () => {
      if (busy || !navigator.onLine || document.visibilityState === "hidden") return;
      busy = true;
      try {
        await checkRemoteRequest();
      } finally {
        busy = false;
      }
    };
    const schedule = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(
        () => {
          void check();
          schedule();
        },
        60_000 + Math.floor(Math.random() * 10_000),
      );
    };
    const wake = () => {
      if (document.visibilityState === "visible") void check();
    };
    void check();
    schedule();
    window.addEventListener("online", wake);
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener("online", wake);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [checkRemoteRequest, updateUserId]);

  const retry = useCallback(async () => {
    if (checking) return;
    setChecking(true);
    try {
      await refreshUser();
      await client.invalidateQueries();
      const networkFailure = client
        .getQueryCache()
        .getAll()
        .some(
          (query) =>
            query.isActive() &&
            query.state.error instanceof RequestError &&
            query.state.error.kind === "network",
        );
      setOnline(!networkFailure);
      setNeedsValidation(networkFailure);
    } catch {
      setOnline(false);
      setNeedsValidation(true);
    } finally {
      setChecking(false);
    }
  }, [checking, client, refreshUser]);

  useEffect(() => {
    if (navigator.onLine || loading || offlineProbeAttempted.current) return;
    offlineProbeAttempted.current = true;
    void retry();
  }, [loading, retry]);

  const requestUpdate = async () => {
    if (requestingIntent || !target || !waiting || !waitingIdentity) return;
    setRemoteRequestFailed(false);
    safeStorageSet(localStorage, storageKey("pending", target), "1");
    setLocalPending(true);
    setStatus("requested");
    automaticAttempted.current = null;
    setRequestingIntent(true);
    if (updateUserId) {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), REMOTE_REQUEST_TIMEOUT_MS);
      try {
        await requestAppUpdate(target.deploymentGeneration, controller.signal);
      } catch {
        setRemoteRequestFailed(true);
      } finally {
        window.clearTimeout(timeout);
      }
    }
    setRequestingIntent(false);
    beginUpdate(target, true);
  };

  const dismissNotice = () => {
    if (target) safeStorageSet(localStorage, storageKey("dismissed", target), "1");
    setNoticeDismissed(true);
  };
  const showNotice = Boolean(
    waiting &&
    waitingIdentity &&
    target &&
    sameRelease(waitingIdentity, target) &&
    !sameRelease(bundleIdentity, target),
  );
  const updateActionDisabled =
    status === "preparing" || status === "activating" || status === "mismatch";
  const blocked = !online || needsValidation || checking || authReadState === "unavailable";
  const quiescing = isUpdateQuiescing();
  const currentStatusKey =
    status === "preparing"
      ? "pwaUpdatePreparing"
      : status === "activating"
        ? "pwaUpdating"
        : status === "failed"
          ? "pwaUpdateFailed"
          : status === "mismatch"
            ? "pwaUpdateMismatch"
            : status === "success"
              ? "pwaUpdateSuccess"
              : status === "waiting"
                ? "pwaUpdateWaiting"
                : null;
  const currentBlocker = visibleBlockers[0]?.kind ?? remoteBlockers[0];
  const statusText = currentStatusKey
    ? t(currentStatusKey, {
        ready: progress?.ready ?? 0,
        total: progress?.total ?? 0,
      })
    : null;
  const blockerText = currentBlocker ? t(blockerMessageKey(currentBlocker)) : null;
  useModalFocus(connectionRef, enabled && blocked, () => {});
  if (!enabled) return children;

  return (
    <>
      <div
        data-release={release}
        data-build-id={buildId}
        data-deployment-generation={deploymentGeneration}
        hidden={blocked}
        inert={blocked || quiescing || undefined}
      >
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
          <h1 className="text-2xl font-bold">{t("pwaOffline")}</h1>
          <p className="text-slate-700" role="status">
            {t("pwaOnlineRequired")}
          </p>
          <Button
            type="button"
            variant="secondary"
            disabled={checking}
            onClick={() => void retry()}
          >
            {t(checking ? "pwaChecking" : "pwaRetry")}
          </Button>
          {authReadState === "unavailable" && <p role="status">{t("pwaUnavailable")}</p>}
          {publicOfflineContent}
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
              {showNotice ? " •" : ""}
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
              {showNotice && <p>{t("pwaUpdateHelp")}</p>}
              {showNotice && noticeDismissed && !updateActionDisabled && (
                <Button type="button" variant="secondary" onClick={() => setNoticeDismissed(false)}>
                  {t("pwaUpdateAvailable")}
                </Button>
              )}
              {statusText && <p role="status">{statusText}</p>}
              {blockerText && <p role="status">{blockerText}</p>}
              {remoteRequestFailed && <p role="status">{t("pwaUpdateRemoteFailed")}</p>}
              {status === "failed" && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    void loadReleaseManifest();
                    void registration?.update().catch(() => {});
                    setStatus("requested");
                    automaticAttempted.current = null;
                    if (target) beginUpdate(target, true);
                  }}
                >
                  {t("pwaUpdateRetry")}
                </Button>
              )}
            </div>
          </details>
        </aside>
      )}
      {showNotice && !noticeDismissed && !blocked && (
        <section
          aria-label={t("pwaUpdateAvailable")}
          className="fixed right-[max(0.5rem,env(safe-area-inset-right,0px))] top-[calc(env(safe-area-inset-top,0px)+4.75rem)] z-50 flex max-w-[calc(100vw-1rem)] items-center justify-end gap-1 rounded-full border border-slate-300 bg-white/95 py-0.5 pl-2 pr-1 text-slate-900 shadow-md backdrop-blur"
        >
          <p className="sr-only" role="status" aria-live="polite">
            {t("pwaUpdateAvailable")}
          </p>
          {!updateActionDisabled && (
            <Button
              type="button"
              variant="secondary"
              aria-describedby={statusText ? "pwa-update-status" : undefined}
              aria-label={t(updateUserId ? "pwaUpdateNow" : "pwaUpdateThisApp")}
              leftIcon={<RefreshCw className="size-4" aria-hidden="true" />}
              className="whitespace-nowrap"
              onClick={() => void requestUpdate()}
            >
              {t("pwaUpdateCompact")}
            </Button>
          )}
          <IconButton
            label={t("pwaLater")}
            tooltip={t("pwaLater")}
            icon={<X className="size-4" />}
            disabled={status === "preparing" || status === "activating"}
            onClick={dismissNotice}
          />
          {(statusText || blockerText || remoteRequestFailed) && (
            <p
              id="pwa-update-status"
              className="absolute right-0 top-[calc(100%+0.5rem)] w-max max-w-[calc(100vw-1rem)] rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-md"
              role="status"
              aria-live="polite"
            >
              {[statusText, blockerText, remoteRequestFailed && t("pwaUpdateRemoteFailed")]
                .filter(Boolean)
                .join(" ")}
            </p>
          )}
        </section>
      )}
      {status === "success" && !showNotice && !blocked && (
        <p
          className="fixed left-1/2 top-[calc(env(safe-area-inset-top,0px)+0.5rem)] z-50 -translate-x-1/2 rounded-full border border-slate-200 bg-white/95 px-3 py-2 text-xs text-slate-900 shadow-md"
          role="status"
          aria-live="polite"
        >
          {t("pwaUpdateSuccess")}
        </p>
      )}
      {quiescing && status === "activating" && (
        <p className="sr-only" role="status" aria-live="polite">
          {t("pwaUpdatingHelp")}
        </p>
      )}
    </>
  );
}
