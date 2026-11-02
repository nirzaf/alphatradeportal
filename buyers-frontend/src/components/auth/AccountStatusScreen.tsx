import { AccountSecurityPanel } from "@alphatrade/shared";
import { useAuth } from "@alphatrade/shared/auth";
import {
  AsyncButton,
  BrandLogo,
  LanguageSwitcher,
  localeForLanguage,
  useLanguage,
} from "@alphatrade/shared";
import { useState } from "react";
import type { User } from "@alphatrade/shared";
import type { PromotionAttribution } from "@/analytics/usePromotionAttribution";
import PromotionConsentControl from "@/components/common/PromotionConsentControl";

type AccountStatusProps = {
  status: string;
  reason?: string | null;
  changedAt?: string | null;
  promotionAttribution?: PromotionAttribution;
  promotionUser?: User;
};

export default function AccountStatusScreen({
  status,
  reason,
  changedAt,
  promotionAttribution,
  promotionUser,
}: AccountStatusProps) {
  const { t, language } = useLanguage();
  const { logout } = useAuth();
  const [loggingOut, setLoggingOut] = useState(false);
  const pending = ["email_unverified", "pending_approval", "pending"].includes(status);
  const content = pending
    ? { title: t("approvalPendingTitle"), description: t("buyerApprovalPendingDesc") }
    : status === "rejected"
      ? { title: t("applicationRejectedTitle"), description: t("applicationRejectedDesc") }
      : status === "suspended"
        ? { title: t("accountSuspendedTitle"), description: t("accountSuspendedDesc") }
        : status === "disabled"
          ? { title: t("accountDisabledTitle"), description: t("accountDisabledDesc") }
          : { title: t("accessUnavailableTitle"), description: t("accessUnavailableDesc") };
  const changedAtDate = changedAt ? new Date(changedAt) : null;
  const formattedChangedAt =
    changedAtDate && Number.isFinite(changedAtDate.getTime())
      ? new Intl.DateTimeFormat(localeForLanguage(language), {
          dateStyle: "medium",
          timeStyle: "short",
        }).format(changedAtDate)
      : null;

  return (
    <main className="min-h-dvh flex items-center justify-center p-4 sm:p-6 bg-surface-subtle">
      <section className="w-full max-w-[460px] rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-xl">
        <div className="flex items-center justify-between mb-5">
          <a
            className="flex items-center gap-2.5 no-underline text-ink"
            href="/"
            aria-label="ALPHA TRADE CENTRE"
          >
            <BrandLogo />
          </a>
          <LanguageSwitcher />
        </div>
        <span className="block text-xs font-extrabold tracking-[0.14em] uppercase text-brand-dark mb-1">
          {t("accountStatus")}
        </span>
        <h1 className="font-display font-extrabold text-2xl text-ink tracking-tight my-1">
          {content.title}
        </h1>
        <p className="text-sm text-slate-600 mb-4 leading-relaxed">{content.description}</p>
        {reason && (
          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
            <strong className="block text-xs text-amber-950 mb-1">
              {t("accountStatusReasonLabel")}
            </strong>
            <p className="m-0 text-sm text-amber-950 whitespace-pre-wrap">{reason}</p>
          </div>
        )}
        {formattedChangedAt && (
          <p className="text-xs text-slate-500 mb-4">
            {t("accountStatusChangedLabel")}: {formattedChangedAt}
          </p>
        )}
        {!pending && (
          <p className="text-sm text-slate-600 mb-6 leading-relaxed">
            {t("accountStatusSupportGuidance")}
          </p>
        )}
        {promotionAttribution && promotionUser && (
          <PromotionConsentControl attribution={promotionAttribution} user={promotionUser} />
        )}
        <details className="my-4">
          <summary className="min-h-11 cursor-pointer font-bold">{t("securityTitle")}</summary>
          <AccountSecurityPanel />
        </details>
        <AsyncButton
          className="w-full min-h-[48px] rounded-xl font-bold text-sm cursor-pointer"
          type="button"
          pending={loggingOut}
          pendingLabel={t("submitting")}
          onClick={() => {
            if (loggingOut) return;
            setLoggingOut(true);
            void logout().finally(() => setLoggingOut(false));
          }}
        >
          {t("logout")}
        </AsyncButton>
      </section>
    </main>
  );
}
