import { ArrowRight, History } from "lucide-react";
import type { CockpitSummary } from "@/api/superAdmin";
import { CockpitLink, cockpitDestination, type CockpitDestination } from "./navigation";

const eventLabels: Record<string, string> = {
  buyer_registered: "Buyer registered",
  buyer_approved: "Buyer approved",
  buyer_suspended: "Buyer suspended",
  buyer_status_changed: "Buyer status changed",
  order_created: "Order submitted",
  order_submitted: "Order submitted",
  order_status_changed: "Order status changed",
  order_approved: "Order approved",
  order_rejected: "Order rejected",
  order_dispatched: "Order dispatched",
  order_delivered: "Order delivered",
  communication_delivery_failed: "Communication delivery failed",
  super_admin_user_status_changed: "User status changed",
  super_admin_mfa_reset: "MFA reset",
  super_admin_password_reset: "Password reset initiated",
  super_admin_sessions_revoked: "Sessions revoked",
  super_admin_role_changed: "User role changed",
  super_admin_bulk_status_changed: "Bulk user status changed",
  super_admin_settings_changed: "Settings changed",
  super_admin_image_enhancement_reprocess: "Image enhancement reprocess requested",
  super_admin_outbox_retry: "Outbox retry requested",
};

function readableEvent(eventType: string) {
  return eventLabels[eventType] ?? `Recorded event: ${eventType.replaceAll("_", " ")}`;
}

function formatUtc(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Time unavailable";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  }).format(date);
}

export default function CockpitRecentActivity({
  summary,
  onNavigate,
}: {
  summary: CockpitSummary;
  onNavigate: (destination: CockpitDestination, href: string) => void;
}) {
  const events = summary.recentActivity.slice(0, 5);
  return (
    <section aria-labelledby="cockpit-activity-title" className="grid gap-3">
      <div className="flex items-center gap-2">
        <History size={18} aria-hidden="true" className="text-brand-dark" />
        <div>
          <h3 id="cockpit-activity-title" className="m-0 font-display text-base font-extrabold">
            Recent activity
          </h3>
          <p className="m-0 mt-1 text-xs text-ink-muted">
            Latest qualifying retained events · all time; five shown from the bounded summary.
          </p>
        </div>
      </div>
      {events.length === 0 ? (
        <p className="m-0 text-sm text-ink-muted">
          No qualifying recent activity in the available summary.
        </p>
      ) : (
        <ol className="m-0 list-none divide-y divide-border p-0">
          {events.map((event, index) => (
            <li
              key={`${event.createdAt}-${event.source}-${event.eventType}-${index}`}
              className="grid gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start"
            >
              <div className="min-w-0">
                <p className="m-0 text-sm font-bold text-ink">{readableEvent(event.eventType)}</p>
                <p className="m-0 mt-1 text-xs text-ink-muted">
                  Source: {event.source === "auth" ? "Authentication" : "Business audit"}
                  {event.outcome && ` · Outcome: ${event.outcome}`}
                </p>
                <time className="mt-1 block text-xs text-ink-muted" dateTime={event.createdAt}>
                  {formatUtc(event.createdAt)}
                </time>
              </div>
              <CockpitLink
                destination={cockpitDestination.activity({
                  source: event.source,
                  event_type: event.eventType,
                })}
                onNavigate={onNavigate}
                className="inline-flex min-h-11 items-center gap-2 text-xs font-extrabold text-brand-dark no-underline hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                ariaLabel={`View audit events related to ${readableEvent(event.eventType)}; this is an event-type search, not an exact event.`}
              >
                View related audit events <ArrowRight size={14} aria-hidden="true" />
              </CockpitLink>
            </li>
          ))}
        </ol>
      )}
      <CockpitLink
        destination={cockpitDestination.allAudit()}
        onNavigate={onNavigate}
        className="inline-flex min-h-11 w-fit items-center gap-2 rounded-lg border border-border px-3 text-xs font-extrabold text-ink no-underline hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        View all audit events <ArrowRight size={14} aria-hidden="true" />
      </CockpitLink>
    </section>
  );
}
