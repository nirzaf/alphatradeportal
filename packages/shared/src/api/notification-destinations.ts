import type { NotificationItem } from "../types";
import { resolvePortalUrl } from "../portal-urls";

export type NotificationDestination =
  | { kind: "order"; orderNumber: string }
  | { kind: "orders" }
  | { kind: "buyer"; buyerId: number; search?: string; status?: string }
  | { kind: "buyers" }
  | { kind: "feedback"; feedbackId: number }
  | { kind: "product"; productId: number }
  | { kind: "claim"; claimId: number }
  | { kind: "productImage"; productId: number; imageId?: number }
  | { kind: "mediaAsset"; assetId: number }
  | { kind: "task"; taskId: string }
  | { kind: "inventoryProduct"; productId: string };

export type NotificationSurface = "buyer" | "admin" | "super_admin";
export type NotificationActionResult =
  | { kind: "action"; destination: NotificationDestination }
  | { kind: "informational" }
  | { kind: "unavailable" };

export function notificationDestinationHref(
  destination: NotificationDestination,
  surface: NotificationSurface,
): string {
  const params = new URLSearchParams();
  let root = "/";
  if (surface === "buyer") {
    switch (destination.kind) {
      case "order":
        params.set("view", "buyer");
        params.set("buyerSection", "orders");
        params.set("buyerOrder", destination.orderNumber);
        break;
      case "orders":
        params.set("view", "buyer");
        params.set("buyerSection", "orders");
        break;
      case "claim":
        params.set("view", "buyer");
        params.set("buyerSection", "claims");
        params.set("claimId", String(destination.claimId));
        break;
      case "product":
        params.set("product", String(destination.productId));
        break;
      case "buyer":
        params.set("view", "buyer");
        break;
      default:
        return "/";
    }
  } else if (surface === "super_admin" && destination.kind !== "feedback") {
    root = resolvePortalUrl("admin");
  }

  if (surface === "buyer" && destination.kind === "buyer") return root;

  if (surface !== "buyer") {
    switch (destination.kind) {
      case "order":
        params.set("section", "orders");
        params.set("orderNumber", destination.orderNumber);
        break;
      case "orders":
        params.set("section", "orders");
        break;
      case "buyer":
        params.set("section", "buyers");
        params.set("buyerId", String(destination.buyerId));
        break;
      case "buyers":
        params.set("section", "buyers");
        break;
      case "claim":
        params.set("section", "orders");
        params.set("claimId", String(destination.claimId));
        break;
      case "product":
        params.set("section", "catalog");
        params.set("productId", String(destination.productId));
        break;
      case "productImage":
        params.set("section", "catalog");
        params.set("productId", String(destination.productId));
        if (destination.imageId) params.set("reviewImageId", String(destination.imageId));
        break;
      case "mediaAsset":
        params.set("section", "media");
        params.set("mediaAssetId", String(destination.assetId));
        break;
      case "task":
        params.set("section", "tasks");
        params.set("taskId", destination.taskId);
        break;
      case "inventoryProduct":
        params.set("section", "inventory");
        params.set("inventoryTab", "balances");
        params.set("inventoryProduct", destination.productId);
        break;
      case "feedback":
        params.set("section", "feedback");
        params.set("feedbackId", String(destination.feedbackId));
        break;
    }
  }
  return `${root}${root.includes("?") ? "&" : "?"}${params.toString()}`;
}

function positiveInteger(value: unknown): number | null {
  if (typeof value === "number") return Number.isSafeInteger(value) && value > 0 ? value : null;
  if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function safeTaskId(value: unknown): string | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? String(value) : null;
  }
  if (typeof value !== "string" || !/^[1-9][0-9]{0,18}$/.test(value)) return null;
  return value.length < 19 || value <= "9223372036854775807" ? value : null;
}

function safeOrderNumber(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  const hasControlCharacter = Array.from(normalized).some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127;
  });
  if (
    !normalized ||
    normalized.length > 40 ||
    hasControlCharacter ||
    normalized.includes("/") ||
    /[\\?#]/.test(normalized) ||
    normalized === "." ||
    normalized === ".."
  )
    return null;
  return normalized;
}

function targetFromNotification(notification: NotificationItem): NotificationDestination | null {
  const target = notification.target;
  if (target !== null && target !== undefined) {
    if (target.version !== 1) return null;
    let destination: NotificationDestination | null;
    switch (target.kind) {
      case "order": {
        const orderNumber = safeOrderNumber(target.orderNumber);
        destination = orderNumber ? { kind: "order", orderNumber } : null;
        break;
      }
      case "buyer": {
        const buyerId = positiveInteger(target.id);
        destination = buyerId ? { kind: "buyer", buyerId } : null;
        break;
      }
      case "feedback": {
        const feedbackId = positiveInteger(target.id);
        destination = feedbackId ? { kind: "feedback", feedbackId } : null;
        break;
      }
      case "product": {
        const productId = positiveInteger(target.id);
        destination = productId ? { kind: "product", productId } : null;
        break;
      }
      case "claim": {
        const claimId = positiveInteger(target.id);
        destination = claimId ? { kind: "claim", claimId } : null;
        break;
      }
      case "productImage": {
        const productId = positiveInteger(target.productId);
        const imageId = positiveInteger(target.imageId);
        destination = productId
          ? { kind: "productImage", productId, ...(imageId ? { imageId } : {}) }
          : null;
        break;
      }
      case "mediaAsset": {
        const assetId = positiveInteger(target.id);
        destination = assetId ? { kind: "mediaAsset", assetId } : null;
        break;
      }
      case "task": {
        const taskId = safeTaskId(target.id);
        destination = taskId ? { kind: "task", taskId } : null;
        break;
      }
      case "inventoryProduct": {
        const productId = safeTaskId(target.productId);
        destination = productId ? { kind: "inventoryProduct", productId } : null;
        break;
      }
      default:
        return null;
    }
    if (!destination) return null;
    const legacy = targetFromLegacyNotification(notification);
    if (
      notification.entity_type != null &&
      (!legacy || JSON.stringify(legacy) !== JSON.stringify(destination))
    )
      return null;
    return destination;
  }

  return targetFromLegacyNotification(notification);
}

function targetFromLegacyNotification(
  notification: NotificationItem,
): NotificationDestination | null {
  const entityId = notification.entity_id?.trim() ?? "";
  switch (notification.entity_type) {
    case "order": {
      const orderNumber = safeOrderNumber(entityId);
      return orderNumber ? { kind: "order", orderNumber } : null;
    }
    case "buyer": {
      const buyerId = positiveInteger(entityId);
      return buyerId ? { kind: "buyer", buyerId } : null;
    }
    case "feedback": {
      const feedbackId = positiveInteger(entityId);
      return feedbackId ? { kind: "feedback", feedbackId } : null;
    }
    case "product": {
      const productId = positiveInteger(entityId);
      return productId ? { kind: "product", productId } : null;
    }
    case "claim": {
      const claimId = positiveInteger(entityId);
      return claimId ? { kind: "claim", claimId } : null;
    }
    case "product_image": {
      const productId = positiveInteger(entityId);
      const imageId = positiveInteger(notification.variables?.imageId);
      return productId
        ? { kind: "productImage", productId, ...(imageId ? { imageId } : {}) }
        : null;
    }
    case "media_asset": {
      const assetId = positiveInteger(entityId);
      return assetId ? { kind: "mediaAsset", assetId } : null;
    }
    case "task": {
      const taskId = safeTaskId(entityId);
      return taskId ? { kind: "task", taskId } : null;
    }
    case "inventory_product": {
      const productId = safeTaskId(entityId);
      return productId ? { kind: "inventoryProduct", productId } : null;
    }
    default:
      return null;
  }
}

export function resolveNotificationAction(
  notification: NotificationItem,
  context: { surface: NotificationSurface; role: string; userId: number },
): NotificationActionResult {
  if (notification.entity_type == null && notification.target == null)
    return { kind: "informational" };
  const destination = targetFromNotification(notification);
  if (!destination) return { kind: "unavailable" };
  if (context.surface === "buyer") {
    const permitted =
      context.role === "buyer" &&
      (destination.kind === "order" ||
        destination.kind === "orders" ||
        destination.kind === "product" ||
        destination.kind === "claim" ||
        (destination.kind === "buyer" && destination.buyerId === context.userId));
    return permitted ? { kind: "action", destination } : { kind: "unavailable" };
  }
  if (
    destination.kind === "inventoryProduct" &&
    (context.surface !== "admin" || !["admin", "catalog_staff"].includes(context.role))
  )
    return { kind: "unavailable" };
  if (context.role === "catalog_staff") {
    const permitted =
      context.surface === "admin" &&
      (destination.kind === "product" ||
        destination.kind === "productImage" ||
        destination.kind === "mediaAsset" ||
        destination.kind === "task" ||
        destination.kind === "inventoryProduct");
    return permitted ? { kind: "action", destination } : { kind: "unavailable" };
  }
  if (context.role !== "admin" && context.role !== "super_admin") return { kind: "unavailable" };
  if (destination.kind === "feedback" && context.surface !== "super_admin")
    return { kind: "unavailable" };
  return { kind: "action", destination };
}
