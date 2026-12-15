import type { ReferralMilestone } from "@/analytics/useReferralJourney";
import { AccountSecurityPanel } from "@alphatrade/shared";
import { useAuth } from "@alphatrade/shared/auth";
import {
  AsyncButton,
  BrandLogo,
  LanguageSwitcher,
  localeForLanguage,
  useLanguage,
} from "@alphatrade/shared";
import { useEffect, useRef, useState, useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import { getPromotedPreview } from "@/api/buyerFeatures";
import type { User } from "@alphatrade/shared";
import type { PromotionAttribution } from "@/analytics/usePromotionAttribution";
import PromotionConsentControl from "@/components/common/PromotionConsentControl";

type AccountStatusProps = {
  status: string;
  onProfile?: () => void;
  onMilestone?: ReferralMilestone;
  productId?: number | null;
  reason?: string | null;
  changedAt?: string | null;
  promotionAttribution?: PromotionAttribution;
  promotionUser?: User;
};

export default function AccountStatusScreen({
  status,
  onProfile,
  onMilestone,
  productId,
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
        {pending && productId && promotionUser?.role === "buyer" && (
          <PendingProduct
            onMilestone={onMilestone}
            key={productId}
            productId={productId}
            buyerId={promotionUser.id}
          />
        )}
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
        {pending && <ApprovalCheck />}
        {pending && onProfile && (
          <button
            type="button"
            className="min-h-11 font-semibold text-brand underline"
            onClick={onProfile}
          >
            {t("manageProfile")}
          </button>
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

function PendingProduct({
  productId,
  buyerId,
  onMilestone,
}: {
  onMilestone?: ReferralMilestone;
  productId: number;
  buyerId: number;
}) {
  const { t } = useLanguage();
  const query = useQuery({
    queryKey: ["pending-product", buyerId, productId],
    queryFn: ({ signal }) => getPromotedPreview(productId, signal),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  useEffect(() => {
    if (query.isSuccess) onMilestone?.("product_reopened", [productId]);
  }, [onMilestone, productId, query.isSuccess]);
  const [failedImage, setFailedImage] = useState<string>();
  return (
    <section className="mb-4 rounded-2xl border border-border p-3 space-y-3">
      {query.isPending ? (
        <div
          aria-label={t("loadingPortal")}
          role="status"
          className="h-28 rounded-xl bg-surface-muted motion-safe:animate-pulse"
        />
      ) : query.isError ? (
        <div>
          <p role="status" className="text-sm">
            {t("pendingPreviewUnavailable")}
          </p>
          <button
            type="button"
            className="min-h-11 font-bold text-brand-dark"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {t("retry")}
          </button>
        </div>
      ) : (
        <div className="flex items-start gap-3 [overflow-wrap:anywhere]">
          {query.data.image_url && failedImage !== query.data.image_url ? (
            <img
              className="size-24 shrink-0 rounded-xl object-contain"
              alt=""
              referrerPolicy="no-referrer"
              src={query.data.image_url}
              onError={() => setFailedImage(query.data.image_url)}
            />
          ) : (
            <span className="grid min-h-24 w-24 shrink-0 place-items-center rounded-xl bg-surface-subtle p-2 text-center text-xs text-ink-muted">
              {t("imageUnavailable")}
            </span>
          )}
          <div>
            <h2 className="text-base font-bold">{query.data.name}</h2>
          </div>
        </div>
      )}
      <p className="text-sm">{t("pendingPreviewHint")}</p>
    </section>
  );
}

function ApprovalCheck() {
  const { refreshUser } = useAuth();
  const { t } = useLanguage();
  const checking = useRef(false);
  const [busy, setBusy] = useState(false);
  const check = useCallback(async () => {
    if (checking.current || document.hidden) return;
    checking.current = true;
    setBusy(true);
    // ui-feedback-ignore: The session boundary owns read failures.
    try {
      await refreshUser();
    } catch {
      // The next visible session check is still safe.
    } finally {
      checking.current = false;
      setBusy(false);
    }
  }, [refreshUser]);
  useEffect(() => {
    const timer = window.setInterval(check, 30000);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [check]);
  return (
    <button
      type="button"
      className="min-h-11 w-full rounded-xl bg-brand-btn text-white font-bold"
      disabled={busy}
      onClick={() => void check()}
    >
      {t("checkBuyerApproval")}
    </button>
  );
}
