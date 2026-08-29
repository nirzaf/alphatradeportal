import { sendCatalogAnalytics, type CatalogAnalyticsEvent } from "@alphatrade/shared/api";

const SESSION_KEY = "atc.buyer.analytics.session";
const FLUSH_INTERVAL_MS = 5000;
const FLUSH_THRESHOLD = 5;
let queue: CatalogAnalyticsEvent[] = [];
let flushTimer: number | null = null;
let sessionId: string | null = null;

function uuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function")
    return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1)
      bytes[index] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function getSessionId(): string {
  if (sessionId) return sessionId;
  try {
    sessionId = sessionStorage.getItem(SESSION_KEY);
    if (!sessionId) {
      sessionId = uuid();
      sessionStorage.setItem(SESSION_KEY, sessionId);
    }
  } catch {
    sessionId = uuid();
  }
  return sessionId;
}

function deviceClass(): CatalogAnalyticsEvent["deviceClass"] {
  if (typeof window === "undefined") return "unknown";
  if (typeof window.matchMedia !== "function") return "unknown";
  if (window.matchMedia("(max-width: 767px)").matches) return "mobile";
  if (window.matchMedia("(max-width: 1023px)").matches) return "tablet";
  return "desktop";
}

export function trackCatalogEvent(
  eventType: CatalogAnalyticsEvent["eventType"],
  fields: Omit<CatalogAnalyticsEvent, "eventId" | "sessionId" | "eventType" | "deviceClass"> = {},
) {
  queue.push({
    eventId: uuid(),
    sessionId: getSessionId(),
    eventType,
    deviceClass: deviceClass(),
    ...fields,
  });
  if (queue.length >= FLUSH_THRESHOLD) void flushCatalogAnalytics();
  else if (flushTimer === null && typeof window !== "undefined") {
    flushTimer = window.setTimeout(() => {
      flushTimer = null;
      void flushCatalogAnalytics();
    }, FLUSH_INTERVAL_MS);
  }
}

export async function flushCatalogAnalytics() {
  if (!queue.length) return;
  const batch = queue.splice(0, 25);
  try {
    await sendCatalogAnalytics(batch);
  } catch {
    // Analytics is best effort. Drop failed batches so a provider outage never
    // grows client memory or affects the buyer journey.
  }
}

export function pendingCatalogAnalyticsCount() {
  return queue.length;
}

export function resetCatalogAnalyticsForTests() {
  queue = [];
  sessionId = null;
  if (flushTimer !== null && typeof window !== "undefined") window.clearTimeout(flushTimer);
  flushTimer = null;
}

if (typeof window !== "undefined") {
  window.addEventListener("pagehide", () => {
    void flushCatalogAnalytics();
  });
}
