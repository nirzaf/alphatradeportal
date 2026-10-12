import { useAuth } from "@alphatrade/shared/auth";
import {
  AsyncButton,
  BrandLogo,
  LanguageSwitcher,
  resolvePortalUrl,
  useLanguage,
} from "@alphatrade/shared";
import { useState } from "react";

export default function AdminRedirectScreen() {
  const { t } = useLanguage();
  const { logout, user } = useAuth();
  const catalogStaff = user?.role === "catalog_staff";
  const [loggingOut, setLoggingOut] = useState(false);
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
            {t("adminConsole")}
          </span>
          <h1 className="font-display font-extrabold text-2xl text-ink tracking-tight my-1">
            {t(catalogStaff ? "catalogStaff" : "adminPortalTitle")}
          </h1>
          <p className="text-sm text-slate-600 mb-6 leading-relaxed">
            {t(catalogStaff ? "staffUseAdminConsole" : "adminPortalMessage")}
          </p>
          <a
            className="w-full min-h-[48px] rounded-xl bg-brand text-white font-bold text-sm flex items-center justify-center no-underline hover:bg-brand-dark transition-colors mb-3 cursor-pointer"
            href={resolvePortalUrl("admin")}
          >
            {t("adminConsole")}
          </a>
          <AsyncButton
            className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 text-slate-600 font-bold text-xs hover:bg-slate-100 transition-colors cursor-pointer"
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
