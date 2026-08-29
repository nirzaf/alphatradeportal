import { useState } from "react";
import { ArrowUpRight, LockKeyhole, ShieldCheck } from "lucide-react";
import AsyncButton from "./AsyncButton";
import BrandLogo from "./BrandLogo";
import { resolvePortalUrl } from "../../portal-urls";
import { LanguageSwitcher, useLanguage } from "../../i18n";

type Props = {
  portalLabel: string;
  onLogout: () => void | Promise<void>;
};

/**
 * Explains the step-up requirement when a Super Admin opens a support portal
 * directly before completing the shared elevation flow.
 */
export default function PortalSupportAccessGate({ portalLabel, onLogout }: Props) {
  const { t } = useLanguage();
  const [loggingOut, setLoggingOut] = useState(false);

  return (
    <main className="min-h-dvh flex items-center justify-center p-4 sm:p-6 bg-slate-100">
      <section
        className="min-w-0 w-full max-w-[460px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
        aria-labelledby="support-access-title"
      >
        <header className="flex items-center justify-between gap-4 p-5 sm:p-6 border-b border-slate-100 bg-slate-50/50">
          <div className="flex min-w-0 items-center gap-3">
            <span className="size-10 shrink-0 rounded-xl bg-white border border-slate-200 shadow-xs flex items-center justify-center p-1.5">
              <BrandLogo />
            </span>
            <span className="min-w-0 flex flex-col text-left">
              <strong className="font-display font-extrabold text-sm text-ink leading-none">
                {t("brandName")}
              </strong>
              <small className="text-[11px] text-ink-muted mt-1 leading-none truncate">
                {portalLabel}
              </small>
            </span>
          </div>
          <LanguageSwitcher compact />
        </header>

        <div className="p-6 sm:p-8">
          <div
            className="size-12 rounded-2xl bg-brand-soft text-brand-dark flex items-center justify-center mb-5"
            aria-hidden="true"
          >
            <ShieldCheck size={22} />
          </div>
          <span className="block text-xs font-extrabold tracking-[0.14em] uppercase text-brand-dark mb-2">
            {t("superAdminAccess")}
          </span>
          <h1
            id="support-access-title"
            className="font-display font-extrabold text-2xl text-ink tracking-tight mb-2"
          >
            {t("superAdminElevationRequired")}
          </h1>
          <p className="text-sm text-slate-600 mb-6 leading-relaxed">
            {t("superAdminElevationRequiredDesc")}
          </p>
          <div
            className="flex items-start gap-2.5 p-3.5 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-xs leading-relaxed"
            role="alert"
          >
            <LockKeyhole size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{t("superAdminElevationRequiredHint")}</span>
          </div>
          <a
            className="mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-brand px-4 py-3 text-sm font-extrabold text-white no-underline transition-colors hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2"
            href={resolvePortalUrl("superAdmin")}
          >
            {t("openSuperAdminPortal")}
            <ArrowUpRight size={16} aria-hidden="true" />
          </a>
        </div>

        <footer className="flex items-center justify-between gap-3 px-6 py-4 border-t border-slate-100 bg-slate-50 text-xs text-slate-500">
          <span className="flex min-w-0 items-center gap-1.5">
            <LockKeyhole size={14} aria-hidden="true" /> {t("adminSecurityNotice")}
          </span>
          <AsyncButton
            className="min-h-11 shrink-0 border-0 bg-transparent px-3 text-xs font-bold text-slate-500 hover:text-ink cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand rounded-lg"
            type="button"
            pending={loggingOut}
            pendingLabel={t("submitting")}
            onClick={() => {
              if (loggingOut) return;
              setLoggingOut(true);
              void Promise.resolve(onLogout()).finally(() => setLoggingOut(false));
            }}
          >
            {t("logout")}
          </AsyncButton>
        </footer>
      </section>
    </main>
  );
}
