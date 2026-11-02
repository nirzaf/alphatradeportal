import { isSupportSession } from "@alphatrade/shared/auth";

export type PendingPromotion = {
  revisionId: string;
  encounteredAt: number;
  encounteredMonotonic?: number;
  observationId?: string;
  attempt?: PromotionAttempt;
};

export type PromotionAttempt = {
  owner: string;
  needsWithdrawal: boolean;
  consentConfirmed: boolean;
  consentEpoch: string | null;
  grantUncertain: boolean;
  inFlight: boolean;
  cleanupStarted: boolean;
  intentToken?: string;
  intentExpiresAt?: number;
  intentDeadlineMonotonic?: number;
  intentAgeMs?: number;
  conflict?: boolean;
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const recoveryKey = "atc:buyer:promotion-observation-recovery:v1";
export const promotionWindowMs = 30 * 24 * 60 * 60 * 1000;
let pending: PendingPromotion | null = null;
const attempts = new Map<string, PendingPromotion>();
const listeners = new Set<() => void>();
let bootstrapFragment: {
  pathname: string;
  search: string;
  promotionValues: string[];
  hasSupport: boolean;
  supportRemainder: string;
} | null = null;

function monotonicNow(): number | undefined {
  const value = typeof performance === "undefined" ? undefined : performance.now();
  return value !== undefined && Number.isFinite(value) ? value : undefined;
}

export function promotionIntentExpired(attempt: PromotionAttempt): boolean {
  if (!attempt.intentToken || !attempt.intentExpiresAt) return true;
  const monotonic = monotonicNow();
  return (
    Date.now() >= attempt.intentExpiresAt ||
    (monotonic !== undefined &&
      attempt.intentDeadlineMonotonic !== undefined &&
      monotonic >= attempt.intentDeadlineMonotonic)
  );
}

export function promotionAgeMs(value: PendingPromotion): number {
  const now = monotonicNow();
  const monotonicAge =
    now !== undefined && value.encounteredMonotonic !== undefined
      ? now - value.encounteredMonotonic
      : 0;
  // The wall clock also covers browsers whose monotonic clock pauses during sleep.
  // A backward wall-clock adjustment must never extend the attribution window.
  return Math.max(0, Math.floor(monotonicAge), Math.floor(Date.now() - value.encounteredAt));
}

/** Remove the former durable retry record without touching other browser storage. */
function clearLegacyPromotionRecovery() {
  try {
    sessionStorage.removeItem(recoveryKey);
  } catch {
    // Storage may be unavailable; new attempts never write to it.
  }
}

function removeFragmentFields(hash: string, fields: readonly string[]): string {
  const retained = hash
    .slice(1)
    .split("&")
    .filter((part) => {
      const entry = new URLSearchParams(part);
      return !fields.some((field) => entry.has(field));
    })
    .join("&");
  return retained ? `#${retained}` : "";
}

/** Capture only in memory; the router owns removal of the fragment from the URL. */
export function capturePromotionFragment(
  hash = window.location.hash,
): PendingPromotion | null | undefined {
  clearLegacyPromotionRecovery();
  const fragment = new URLSearchParams(hash.slice(1));
  if (!fragment.has("promotion")) return undefined;
  const values = fragment.getAll("promotion");
  const hasSupport = fragment.has("support") || isSupportSession();
  // Resolve an earlier attempt before accepting a different fragment: its UUID
  // may be needed to remove an observation whose response was lost.
  if (hasSupport) {
    setPendingPromotion(null);
    return null;
  }
  if (pending?.attempt) return pending;
  setPendingPromotion(
    values.length === 1 && uuidPattern.test(values[0])
      ? {
          revisionId: values[0].toLowerCase(),
          encounteredAt: Date.now(),
          encounteredMonotonic: monotonicNow(),
        }
      : null,
  );
  return pending;
}

/** Capture before support initialization, without altering its one-time credential. */
export function captureInitialPromotionFragment() {
  const { pathname, search, hash } = window.location;
  const fragment = new URLSearchParams(hash.slice(1));
  const hasSupport = fragment.has("support");
  const promotionValues = fragment.getAll("promotion");
  capturePromotionFragment(hash);
  bootstrapFragment =
    hasSupport || fragment.has("promotion")
      ? {
          pathname,
          search,
          promotionValues,
          hasSupport,
          supportRemainder: hasSupport ? removeFragmentFields(hash, ["support", "promotion"]) : "",
        }
      : null;
}

/** Consume a routed fragment once and return the hash to replace, if needed. */
export function consumePromotionLocation(location: {
  pathname: string;
  search: string;
  hash: string;
}): string | undefined {
  const bootstrap = bootstrapFragment;
  bootstrapFragment = null;
  const sameRoute =
    bootstrap?.pathname === location.pathname && bootstrap.search === location.search;
  if (
    sameRoute &&
    bootstrap.hasSupport &&
    bootstrap.supportRemainder &&
    (location.hash === "" || location.hash === "#support=unavailable")
  ) {
    return location.hash
      ? `${location.hash}&${bootstrap.supportRemainder.slice(1)}`
      : bootstrap.supportRemainder;
  }

  const fragment = new URLSearchParams(location.hash.slice(1));
  if (!fragment.has("promotion")) return undefined;
  const initialCapture =
    sameRoute &&
    bootstrap.hasSupport === fragment.has("support") &&
    JSON.stringify(bootstrap.promotionValues) === JSON.stringify(fragment.getAll("promotion"));
  if (!initialCapture) capturePromotionFragment(location.hash);
  return removeFragmentFields(location.hash, ["promotion"]);
}

export function getPendingPromotion() {
  if (pending && !pending.attempt && promotionAgeMs(pending) >= promotionWindowMs) pending = null;
  return pending;
}

export function setPendingPromotion(value: PendingPromotion | null) {
  pending = value;
  if (value?.attempt) {
    attempts.set(value.attempt.owner, value);
  }
  listeners.forEach((listener) => listener());
}

export function subscribePendingPromotion(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPromotionAttempt(owner: string) {
  return attempts.get(owner) ?? null;
}

export function refreshPromotionAttempt(attempt: PromotionAttempt) {
  const current = attempts.get(attempt.owner);
  if (current?.attempt !== attempt) return;
  const updated = { ...current };
  attempts.set(attempt.owner, updated);
  if (pending?.attempt === attempt) setPendingPromotion(updated);
}

export function clearPromotionAttempt(attempt: PromotionAttempt) {
  if (attempts.get(attempt.owner)?.attempt === attempt) {
    attempt.intentToken = undefined;
    attempts.delete(attempt.owner);
  }
}

export function clearPromotionAttempts() {
  for (const value of attempts.values()) {
    if (value.attempt) value.attempt.intentToken = undefined;
  }
  attempts.clear();
}
