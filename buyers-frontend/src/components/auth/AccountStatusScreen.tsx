import { useAuth } from "@alphatrade/shared/auth";
import {
  AsyncButton,
  BrandLogo,
  LanguageSwitcher,
  useLanguage,
} from "@alphatrade/shared";
import { useState } from "react";

export default function AccountStatusScreen({ status }: { status: string }) {
  const { t } = useLanguage();
  const { logout } = useAuth();
  const [loggingOut, setLoggingOut] = useState(false);
  const pending = status === "pending_approval" || status === "pending";
  return (
    <main className="min-h-dvh flex items-center justify-center p-4 sm:p-6 bg-surface-subtle">
      <section className="w-full max-w-[460px] rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-xl">
        <div>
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
          <h2 className="font-display font-extrabold text-2xl text-ink tracking-tight my-1">
            {pending ? t("approvalPendingTitle") : t("accessUnavailableTitle")}
          </h2>
          <p className="text-sm text-slate-600 mb-6 leading-relaxed">
            {pending
              ? t("buyerApprovalPendingDesc")
              : t("accessUnavailableDesc")}
          </p>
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
        </div>
      </section>
    </main>
  );
}
