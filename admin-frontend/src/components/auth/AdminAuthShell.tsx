import type { ReactNode } from "react";
import { LockKeyhole, ShieldCheck } from "lucide-react";
import { BrandLogo, LanguageSwitcher, useLanguage } from "@alphatrade/shared";

type Props = {
  eyebrow: string;
  title: string;
  description: string;
  children: ReactNode;
  footer?: ReactNode;
  headerActions?: ReactNode;
};

export default function AdminAuthShell({
  eyebrow,
  title,
  description,
  children,
  footer,
  headerActions,
}: Props) {
  const { t } = useLanguage();
  const titleId = "admin-auth-title";

  return (
    <main className="min-h-dvh flex items-center justify-center p-4 sm:p-6 bg-slate-100">
      <section
        className="min-w-0 w-full max-w-[460px] rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden"
        aria-labelledby={titleId}
      >
        <header className="flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6 border-b border-slate-100 bg-slate-50/50">
          <a
            className="flex min-w-0 flex-1 items-center gap-3 no-underline text-ink"
            href="/"
            aria-label={t("secureTradePortal")}
          >
            <span className="size-10 rounded-xl bg-white border border-slate-200 shadow-xs flex items-center justify-center p-1.5">
              <BrandLogo />
            </span>
            <span className="min-w-0 flex flex-col text-left">
              <strong className="font-display font-extrabold text-sm text-ink leading-none">
                {t("brandName")}
              </strong>
              <small className="text-[11px] text-ink-muted mt-1 leading-none">
                {t("adminConsole")}
              </small>
            </span>
          </a>
          <div className="flex items-center gap-2">
            {headerActions}
            <LanguageSwitcher />
          </div>
        </header>

        <div className="p-6 sm:p-8">
          <div
            className="size-12 rounded-2xl bg-brand-soft text-brand-dark flex items-center justify-center mb-5"
            aria-hidden="true"
          >
            <ShieldCheck size={22} />
          </div>
          <span className="block text-xs font-extrabold tracking-[0.14em] uppercase text-brand-dark mb-2">
            {eyebrow}
          </span>
          <h1
            id={titleId}
            className="font-display font-extrabold text-2xl text-ink tracking-tight mb-2"
          >
            {title}
          </h1>
          <p className="text-sm text-slate-600 mb-6 leading-relaxed">{description}</p>
          {children}
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-t border-slate-100 bg-slate-50 text-xs text-slate-500">
          <span className="min-w-0 flex flex-1 items-center gap-1.5 break-words">
            <LockKeyhole size={14} aria-hidden="true" /> {t("adminSecurityNotice")}
          </span>
          {footer}
        </footer>
      </section>
    </main>
  );
}
