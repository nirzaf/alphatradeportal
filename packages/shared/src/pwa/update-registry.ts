export type UpdateBlockerKind =
  | "dirty_form"
  | "write_in_flight"
  | "upload_in_flight"
  | "outcome_unknown"
  | "volatile_work"
  | "offline"
  | "auth_unavailable";

export type UpdateBlocker = {
  kind: UpdateBlockerKind;
  owner: string;
};

type Listener = () => void;
type WorkToken = {
  complete: () => void;
  outcomeUnknown: () => void;
};

const blockers = new Map<string, UpdateBlocker>();
const activeWrites = new Map<string, UpdateBlocker>();
const uncertainWrites = new Map<string, UpdateBlocker>();
const listeners = new Set<Listener>();
const gateWaiters = new Set<() => void>();
let quiescingOperation: string | null = null;

function createId() {
  return (
    globalThis.crypto?.randomUUID?.() ?? Date.now() + "-" + Math.random().toString(36).slice(2)
  );
}

function changed() {
  for (const listener of listeners) listener();
}

function addBlocker(id: string, blocker: UpdateBlocker, target = blockers) {
  target.set(id, blocker);
  changed();
  return () => {
    if (target.delete(id)) changed();
  };
}

export function registerUpdateBlocker(blocker: UpdateBlocker, id: string = createId()) {
  return addBlocker(id, blocker);
}

export function subscribeUpdateBlockers(listener: Listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getUpdateBlockers(): UpdateBlocker[] {
  return [...blockers.values(), ...activeWrites.values(), ...uncertainWrites.values()].slice(0, 20);
}

export function setUpdateQuiescence(operationId: string) {
  if (quiescingOperation && quiescingOperation !== operationId) return false;
  quiescingOperation = operationId;
  changed();
  return true;
}

export function releaseUpdateQuiescence(operationId: string) {
  if (quiescingOperation !== operationId) return;
  quiescingOperation = null;
  for (const release of gateWaiters) release();
  gateWaiters.clear();
  changed();
}

export function isUpdateQuiescing() {
  return quiescingOperation !== null;
}

async function waitForUpdateGate(signal?: AbortSignal | null) {
  while (quiescingOperation) {
    if (signal?.aborted) throw new DOMException("The user aborted a request.", "AbortError");
    await new Promise<void>((resolve, reject) => {
      const finish = () => {
        signal?.removeEventListener("abort", abort);
        gateWaiters.delete(finish);
        resolve();
      };
      const abort = () => {
        gateWaiters.delete(finish);
        reject(new DOMException("The user aborted a request.", "AbortError"));
      };
      gateWaiters.add(finish);
      signal?.addEventListener("abort", abort, { once: true });
    });
  }
}

export async function beginUpdateWrite(
  method: string,
  path: string,
  idempotencyKey: string | null,
  signal?: AbortSignal | null,
): Promise<WorkToken> {
  await waitForUpdateGate(signal);
  const operationKey = idempotencyKey
    ? [method.toUpperCase(), path, idempotencyKey].join(":")
    : createId();
  const tokenId = createId();
  const blocker = {
    kind: path.toLowerCase().includes("upload") ? "upload_in_flight" : "write_in_flight",
    owner: method.toUpperCase() === "POST" ? "submission" : "operation",
  } satisfies UpdateBlocker;
  activeWrites.set(tokenId, blocker);
  changed();
  let settled = false;
  return {
    complete() {
      if (settled) return;
      settled = true;
      activeWrites.delete(tokenId);
      uncertainWrites.delete(operationKey);
      changed();
    },
    outcomeUnknown() {
      if (settled) return;
      settled = true;
      activeWrites.delete(tokenId);
      uncertainWrites.set(operationKey, { kind: "outcome_unknown", owner: "operation" });
      changed();
    },
  };
}

export function resolveUncertainUpdateWrite(idempotencyKey: string) {
  const matches = [...uncertainWrites.keys()].filter((key) => key.endsWith(":" + idempotencyKey));
  if (matches.some((key) => uncertainWrites.delete(key))) changed();
}
