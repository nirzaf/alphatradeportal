import { useState } from "react";
import { AlertTriangle, ArrowRight, CircleAlert, Info } from "lucide-react";
import { useLanguage } from "@alphatrade/shared";
import type { CockpitSummary } from "@/api/superAdmin";
import { CockpitLink, cockpitDestination, type CockpitDestination } from "./navigation";

type Props = {
  summary: CockpitSummary;
  onNavigate: (destination: CockpitDestination, href: string) => void;
};

const icons = { critical: CircleAlert, warning: AlertTriangle, info: Info };
const labels: Record<string, string> = {
  pending_buyers: "Pending buyer accounts",
  submitted_orders: "Orders awaiting review",
  failed_email: "Email failed job records/attempts",
  failed_sms: "SMS failed job records/attempts",
  email_backlog: "Large email queue backlog",
  sms_backlog: "Large SMS queue backlog",
  image_failures: "Image enhancement failure records/attempts",
  media_failures: "Media processing failure records/attempts",
  product_upload_failures: "Product upload failure records/attempts",
  email_queue_health: "Email queue status issue",
  sms_queue_health: "SMS queue status issue",
  image_queue_health: "Image enhancement queue status issue",
  media_queue_health: "Media processing queue status issue",
  product_upload_queue_health: "Product upload queue status issue",
  out_of_stock: "Active products out of stock",
  recent_errors: "Recent sampled error events",
  degraded_dependency: "Degraded dependencies",
};

function destinationFor(code: string): CockpitDestination {
  if (code === "pending_buyers") return cockpitDestination.buyers();
  if (code === "submitted_orders") return cockpitDestination.submittedOrders();
  if (code === "out_of_stock") return cockpitDestination.products();
  if (code === "recent_errors") return cockpitDestination.section("logs");
  if (code === "degraded_dependency") return cockpitDestination.section("health");
  if (code.includes("email")) return cockpitDestination.queue("email");
  if (code.includes("sms")) return cockpitDestination.queue("sms");
  if (code.includes("image")) return cockpitDestination.queue("imageEnhancement");
  if (code.includes("media")) return cockpitDestination.queue("mediaProcessing");
  return cockpitDestination.queue("productUpload");
}

function unitFor(code: string) {
  if (code.endsWith("_queue_health")) return "queue";
  if (code.includes("backlog")) return "pending records";
  if (code === "pending_buyers") return "buyers";
  if (code === "submitted_orders") return "orders";
  if (code === "out_of_stock") return "products";
  if (code === "recent_errors") return "sampled log entries";
  if (code === "degraded_dependency") return "dependencies";
  if (code.includes("email") || code.includes("sms")) return "job records/attempts";
  if (code.includes("image") || code.includes("media") || code.includes("upload"))
    return "job records/attempts";
  return "records";
}

export default function CockpitAttentionPanel({ summary, onNavigate }: Props) {
  const { t } = useLanguage();
  const [showAll, setShowAll] = useState(false);
  const items = summary.attention.items;
  const unknownQueueCount = [
    summary.operations.communications.email.status,
    summary.operations.communications.sms.status,
    summary.operations.imageEnhancement.status,
    summary.operations.mediaProcessing.status,
    summary.operations.productUpload.status,
  ].filter((status) => status === "unknown").length;
  const visibleItems = showAll ? items : items.slice(0, 3);
  const remaining = Math.max(0, items.length - visibleItems.length);
  const remainingCritical = items
    .slice(visibleItems.length)
    .filter((item) => item.severity === "critical").length;

  return (
    <section
      className="min-w-0 rounded-xl border border-border bg-white shadow-sm"
      aria-labelledby="cockpit-attention-title"
    >
      <header className="flex items-start justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <p className="m-0 text-[11px] font-extrabold uppercase tracking-[0.12em] text-brand-dark">
            {t("cockpitAttentionKicker")}
          </p>
          <h2 id="cockpit-attention-title" className="m-0 mt-1 font-display text-lg font-extrabold">
            {t("cockpitAttentionTitle")}
          </h2>
        </div>
        <span className="shrink-0 rounded-full bg-surface-subtle px-3 py-1.5 text-xs font-bold tabular-nums text-ink">
          {items.length} {items.length === 1 ? "category" : "categories"}
        </span>
      </header>
      {items.length === 0 ? (
        <p className="m-0 px-4 py-5 text-sm text-ink-muted">
          No attention categories in the available summary.
          {unknownQueueCount > 0 && (
            <span className="mt-1 block">
              Queue coverage is unknown for {unknownQueueCount}{" "}
              {unknownQueueCount === 1 ? "queue" : "queues"}.
            </span>
          )}
        </p>
      ) : (
        <>
          <ol id="cockpit-attention-items" className="m-0 divide-y divide-border p-0">
            {visibleItems.map((item) => {
              const Icon = icons[item.severity as keyof typeof icons] ?? Info;
              const destination = destinationFor(item.code);
              const severityLabel =
                item.severity === "critical"
                  ? "Critical"
                  : item.severity === "warning"
                    ? "Warning"
                    : "Information";
              return (
                <li key={item.code}>
                  <CockpitLink
                    destination={destination}
                    onNavigate={onNavigate}
                    ariaLabel={`${severityLabel}: ${labels[item.code] ?? item.label}, ${item.count} ${unitFor(item.code)}. Investigate.`}
                    className="flex min-h-14 items-center gap-3 px-4 py-2 text-left no-underline transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
                  >
                    <Icon
                      size={18}
                      aria-hidden="true"
                      className={
                        item.severity === "critical"
                          ? "text-error-text"
                          : item.severity === "warning"
                            ? "text-warning-text"
                            : "text-brand-dark"
                      }
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[11px] font-bold uppercase tracking-wide text-ink-muted">
                        {severityLabel}
                      </span>
                      <span className="block text-sm font-bold leading-snug text-ink">
                        {labels[item.code] ?? item.label}
                      </span>
                    </span>
                    <span className="shrink-0 text-right text-xs font-extrabold tabular-nums text-ink">
                      {item.count}
                      <span className="ml-1 font-medium text-ink-muted">{unitFor(item.code)}</span>
                    </span>
                    <ArrowRight size={16} aria-hidden="true" className="shrink-0 text-ink-muted" />
                  </CockpitLink>
                </li>
              );
            })}
          </ol>
          {items.length > 3 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3">
              {remaining > 0 ? (
                <p className="m-0 text-xs text-ink-muted">
                  {remaining} more {remaining === 1 ? "category" : "categories"}
                  {remainingCritical > 0 && ` · ${remainingCritical} critical`}
                </p>
              ) : (
                <span />
              )}
              <button
                type="button"
                aria-expanded={showAll}
                aria-controls="cockpit-attention-items"
                onClick={() => setShowAll((value) => !value)}
                className="min-h-11 rounded-lg px-3 text-xs font-extrabold text-brand-dark hover:bg-brand-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                {showAll ? "Show fewer" : `Show all ${items.length} categories`}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
