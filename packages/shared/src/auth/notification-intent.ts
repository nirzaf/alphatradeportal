import type { NotificationDestination } from "../api/notification-destinations";

const STORAGE_KEY = "alpha.notification.pending-intent.v1";
const INTENT_TTL_MS = 10 * 60 * 1000;

type Surface = "buyer" | "admin" | "super_admin";
type Principal = { id: number; role: string };
type RecordValue = {
  version: 1;
  surface: Surface;
  userId: number;
  role: string;
  createdAt: number;
  destination: NotificationDestination;
};

let activeIntent: RecordValue | null = null;

function validDestination(value: unknown): value is NotificationDestination {
  if (!value || typeof value !== "object") return false;
  const target = value as Record<string, unknown>;
  const positiveId = (id: unknown) => typeof id === "number" && Number.isSafeInteger(id) && id > 0;
  switch (target.kind) {
    case "order": {
      if (
        typeof target.orderNumber !== "string" ||
        target.orderNumber.length === 0 ||
        target.orderNumber.length > 40
      )
        return false;
      const hasControlCharacter = Array.from(target.orderNumber).some((character) => {
        const code = character.charCodeAt(0);
        return code < 32 || code === 127;
      });
      return (
        !hasControlCharacter &&
        !target.orderNumber.includes("/") &&
        !/[\\?#]/.test(target.orderNumber)
      );
    }
    case "orders":
    case "buyers":
      return true;
    case "buyer":
      return (
        positiveId(target.buyerId) &&
        (target.search === undefined || typeof target.search === "string") &&
        (target.status === undefined || typeof target.status === "string")
      );
    case "feedback":
      return positiveId(target.feedbackId);
    case "product":
      return positiveId(target.productId);
    case "claim":
      return positiveId(target.claimId);
    case "productImage":
      return (
        positiveId(target.productId) && (target.imageId === undefined || positiveId(target.imageId))
      );
    case "mediaAsset":
      return positiveId(target.assetId);
    case "inventoryProduct":
      return (
        typeof target.productId === "string" &&
        /^[1-9][0-9]{0,18}$/.test(target.productId) &&
        (target.productId.length < 19 || target.productId <= "9223372036854775807")
      );
    default:
      return false;
  }
}

function parseRecord(value: unknown): RecordValue | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (
    record.version !== 1 ||
    !["buyer", "admin", "super_admin"].includes(String(record.surface)) ||
    typeof record.userId !== "number" ||
    !Number.isSafeInteger(record.userId) ||
    record.userId <= 0 ||
    typeof record.role !== "string" ||
    record.role.length > 40 ||
    typeof record.createdAt !== "number" ||
    !Number.isFinite(record.createdAt) ||
    Date.now() - record.createdAt < 0 ||
    Date.now() - record.createdAt > INTENT_TTL_MS ||
    !validDestination(record.destination)
  )
    return null;
  return record as RecordValue;
}

export function setActiveNotificationIntent(
  destination: NotificationDestination,
  surface: Surface,
  principal: Principal,
): void {
  activeIntent = parseRecord({
    version: 1,
    surface,
    userId: principal.id,
    role: principal.role,
    createdAt: Date.now(),
    destination,
  });
}

/** Save only when the ordinary authenticated request boundary confirms session expiry. */
function requestMatchesIntent(path: string, intent: RecordValue): boolean {
  let url: URL;
  let pathname: string;
  try {
    url = new URL(path, window.location.origin);
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return false;
  }
  const destination = intent.destination;
  if (intent.surface === "buyer") {
    if (destination.kind === "order") return pathname === `/orders/${destination.orderNumber}`;
    if (destination.kind === "orders") return pathname === "/orders";
    if (destination.kind === "claim") return pathname === `/claims/${destination.claimId}`;
    if (destination.kind === "product")
      return (
        pathname.endsWith(`/products/${destination.productId}`) && pathname.startsWith("/catalog/")
      );
  }
  if (intent.surface === "admin") {
    if (destination.kind === "order")
      return (
        pathname === "/admin/orders" &&
        url.searchParams.get("orderNumber") === destination.orderNumber
      );
    if (destination.kind === "orders") return pathname === "/admin/orders";
    if (destination.kind === "buyer")
      return (
        pathname === "/admin/buyers" &&
        url.searchParams.get("buyerId") === String(destination.buyerId)
      );
    if (destination.kind === "buyers") return pathname === "/admin/buyers";
    if (destination.kind === "claim") return pathname === `/admin/claims/${destination.claimId}`;
    if (destination.kind === "product" || destination.kind === "productImage")
      return pathname === `/admin/products/${destination.productId}`;
    if (destination.kind === "mediaAsset")
      return pathname === `/admin/media/${destination.assetId}`;
    if (destination.kind === "inventoryProduct")
      return (
        pathname === "/admin/inventory/balances" &&
        url.searchParams.get("product_id") === destination.productId
      );
  }
  if (intent.surface === "super_admin" && destination.kind === "feedback") {
    return pathname === `/api/v1/super-admin/feedback/${destination.feedbackId}`;
  }
  return false;
}

export function persistActiveNotificationIntent(path: string): void {
  if (!activeIntent || !requestMatchesIntent(path, activeIntent)) return;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(activeIntent));
  } catch {
    /* Storage is optional; auth recovery continues without it. */
  }
  activeIntent = null;
}

export type PendingNotificationIntent =
  { kind: "continue"; destination: NotificationDestination } | { kind: "different_identity" };

export function readPendingNotificationIntent(
  surface: Surface,
  principal: Principal,
): PendingNotificationIntent | null {
  let raw: string | null;
  try {
    raw = window.sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    clearPendingNotificationIntent();
    return null;
  }
  const record = parseRecord(parsed);
  if (!record) {
    clearPendingNotificationIntent();
    return null;
  }
  if (
    record.surface !== surface ||
    record.userId !== principal.id ||
    record.role !== principal.role
  ) {
    return { kind: "different_identity" };
  }
  return { kind: "continue", destination: record.destination };
}

export function clearPendingNotificationIntent(): void {
  activeIntent = null;
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* Storage is optional. */
  }
}
