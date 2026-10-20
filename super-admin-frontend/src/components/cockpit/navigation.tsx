import type { MouseEvent, ReactNode } from "react";
import { useLocation } from "react-router-dom";
import type { Audit } from "@/api/superAdmin";

export type CockpitQueueKey =
  "email" | "sms" | "imageEnhancement" | "mediaProcessing" | "productUpload";

type Section =
  | "overview"
  | "users"
  | "orders"
  | "database"
  | "logs"
  | "audit"
  | "settings"
  | "health"
  | "enhancement"
  | "communications"
  | "recovery"
  | "feedback";

export type CockpitDestination =
  | { kind: "section"; section: Section }
  | { kind: "buyers"; status?: "active" | "suspended" | "disabled" }
  | { kind: "submittedOrders" }
  | { kind: "orders" }
  | { kind: "orderSearch"; orderNumber: string }
  | { kind: "products" }
  | { kind: "communications"; dateFrom: string; dateTo: string }
  | { kind: "activity"; source: string; eventType: string }
  | { kind: "allAudit" }
  | { kind: "queue"; queue: CockpitQueueKey };

export const cockpitDestination = {
  section: (section: Section): CockpitDestination => ({ kind: "section", section }),
  buyers: (status?: "active" | "suspended" | "disabled"): CockpitDestination => ({
    kind: "buyers",
    status,
  }),
  submittedOrders: (): CockpitDestination => ({ kind: "submittedOrders" }),
  orders: (): CockpitDestination => ({ kind: "orders" }),
  orderSearch: (orderNumber: string): CockpitDestination => ({
    kind: "orderSearch",
    orderNumber,
  }),
  products: (): CockpitDestination => ({ kind: "products" }),
  communications: (dateFrom: string, dateTo: string): CockpitDestination => ({
    kind: "communications",
    dateFrom,
    dateTo,
  }),
  activity: (event: Pick<Audit, "source" | "event_type">): CockpitDestination => ({
    kind: "activity",
    source: event.source === "auth" ? "auth" : "business",
    eventType: event.event_type,
  }),
  allAudit: (): CockpitDestination => ({ kind: "allAudit" }),
  queue: (queue: CockpitQueueKey): CockpitDestination => ({ kind: "queue", queue }),
};

function sectionParam(section: Section) {
  return section === "overview" ? undefined : section;
}

export function buildCockpitHref(
  search: string,
  destination: CockpitDestination,
  pathname = window.location.pathname,
  hash = window.location.hash,
): string {
  const params = new URLSearchParams(search);
  const setSection = (section: Section) => {
    const value = sectionParam(section);
    if (value) params.set("section", value);
    else params.delete("section");
  };
  switch (destination.kind) {
    case "section":
      setSection(destination.section);
      break;
    case "buyers":
      setSection("users");
      params.set("userRole", "buyer");
      params.delete("userSearch");
      params.delete("userPage");
      if (destination.status) params.set("userStatus", destination.status);
      else params.delete("userStatus");
      break;
    case "submittedOrders":
      setSection("orders");
      params.set("orderDecision", "submitted");
      params.delete("orderSearch");
      params.delete("orderPage");
      break;
    case "orders":
      setSection("orders");
      params.delete("orderDecision");
      params.delete("orderSearch");
      params.delete("orderPage");
      break;
    case "orderSearch":
      setSection("orders");
      params.set("orderSearch", destination.orderNumber);
      params.delete("orderDecision");
      params.delete("orderPage");
      break;
    case "products":
      setSection("database");
      params.set("databaseEntity", "products");
      for (const key of [
        "databaseSearch",
        "databaseField",
        "databaseValue",
        "databaseSort",
        "databasePage",
      ])
        params.delete(key);
      params.set("databaseDirection", "desc");
      break;
    case "communications":
      setSection("communications");
      params.set("communicationMode", "dateRange");
      params.set("communicationFrom", destination.dateFrom);
      params.set("communicationTo", destination.dateTo);
      params.delete("communicationMonth");
      break;
    case "activity":
      setSection("audit");
      params.set("auditSource", destination.source);
      params.set("auditEventType", destination.eventType);
      for (const key of ["auditActor", "auditTarget", "auditFrom", "auditTo", "auditPage"])
        params.delete(key);
      break;
    case "allAudit":
      setSection("audit");
      for (const key of [
        "auditSource",
        "auditEventType",
        "auditActor",
        "auditTarget",
        "auditFrom",
        "auditTo",
        "auditPage",
      ])
        params.delete(key);
      break;
    case "queue":
      params.set("cockpitQueue", destination.queue);
      break;
  }
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ""}${hash}`;
}

export function isPlainNavigationClick(event: MouseEvent<HTMLAnchorElement>) {
  return (
    !event.defaultPrevented &&
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

export function CockpitLink({
  destination,
  onNavigate,
  id,
  className,
  children,
  ariaLabel,
}: {
  destination: CockpitDestination;
  onNavigate: (destination: CockpitDestination, href: string) => void;
  id?: string;
  className?: string;
  children: ReactNode;
  ariaLabel?: string;
}) {
  const location = useLocation();
  const href = buildCockpitHref(location.search, destination, location.pathname, location.hash);
  return (
    <a
      id={id}
      href={href}
      aria-label={ariaLabel}
      className={className}
      onClick={(event) => {
        if (!isPlainNavigationClick(event)) return;
        event.preventDefault();
        onNavigate(destination, href);
      }}
    >
      {children}
    </a>
  );
}
