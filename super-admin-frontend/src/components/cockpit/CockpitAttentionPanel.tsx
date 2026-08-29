import { AlertTriangle, ArrowRight, CircleAlert, Info } from "lucide-react";
import { useLanguage } from "@alphatrade/shared";
import type { CockpitSummary } from "@/api/superAdmin";

type Props = { summary: CockpitSummary; onNavigate: (section: string) => void };

export default function CockpitAttentionPanel({ summary, onNavigate }: Props) {
  const { t } = useLanguage();
  const icons = { critical: CircleAlert, warning: AlertTriangle, info: Info };
  const labels: Record<string, string> = {
    pending_buyers: t("cockpitPendingBuyers"),
    submitted_orders: t("cockpitOrdersRequiringReview"),
    failed_email: t("cockpitFailedEmail"),
    failed_sms: t("cockpitFailedSms"),
    email_backlog: t("cockpitLargeEmailBacklog"),
    sms_backlog: t("cockpitLargeSmsBacklog"),
    image_failures: t("cockpitFailedImages"),
    out_of_stock: t("cockpitOutOfStock"),
    recent_errors: t("cockpitRecentErrorEvents"),
    degraded_dependency: t("cockpitDegradedDependencies"),
  };
  return (
    <section
      className="overflow-hidden rounded-xl border border-border bg-white shadow-sm"
      aria-labelledby="cockpit-attention-title"
    >
      <header className="border-b border-border p-5">
        <p className="m-0 text-[11px] font-extrabold uppercase tracking-[0.14em] text-brand-dark">
          {t("cockpitAttentionKicker")}
        </p>
        <h2 id="cockpit-attention-title" className="m-0 mt-1 font-display text-lg font-extrabold">
          {t("cockpitAttentionTitle")}
        </h2>
      </header>
      {summary.attention.items.length === 0 ? (
        <p className="m-0 p-5 text-sm text-ink-muted">{t("cockpitNoAttention")}</p>
      ) : (
        <div className="divide-y divide-border">
          {summary.attention.items.map((item) => {
            const Icon = icons[item.severity as keyof typeof icons] ?? Info;
            return (
              <button
                key={item.code}
                type="button"
                onClick={() => onNavigate(item.section)}
                className="flex min-h-14 w-full items-center gap-3 px-5 text-left transition-colors hover:bg-surface-subtle cursor-pointer"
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
                <span className="min-w-0 flex-1 text-sm font-bold text-ink">
                  {labels[item.code] ?? item.label}
                </span>
                <span className="rounded-full bg-surface-subtle px-2.5 py-1 text-xs font-extrabold tabular-nums text-ink">
                  {item.count}
                </span>
                <ArrowRight size={16} aria-hidden="true" className="text-ink-subtle" />
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
