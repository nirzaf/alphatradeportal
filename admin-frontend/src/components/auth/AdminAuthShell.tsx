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

export default function AdminAuthShell({ eyebrow, title, description, children, footer, headerActions }: Props) {
  const { t } = useLanguage();
  const titleId = "admin-auth-title";

  return (
    <main className="adminAuthPage">
      <section className="adminAuthCard" aria-labelledby={titleId}>
        <header className="adminAuthHeader">
          <a className="adminAuthBrand" href="/" aria-label={t("secureTradePortal")}>
            <span className="adminAuthBrandMark"><BrandLogo /></span>
            <span className="adminAuthBrandText">
              <strong>{t("brandName")}</strong>
              <small>{t("adminConsole")}</small>
            </span>
          </a>
          <div className="adminAuthHeaderActions">
            {headerActions}
            <LanguageSwitcher />
          </div>
        </header>

        <div className="adminAuthBody">
          <div className="adminAuthSecurityMark" aria-hidden="true"><ShieldCheck size={22} /></div>
          <span className="adminAuthEyebrow">{eyebrow}</span>
          <h1 id={titleId}>{title}</h1>
          <p className="adminAuthDescription">{description}</p>
          {children}
        </div>

        <footer className="adminAuthFooter">
          <span><LockKeyhole size={14} aria-hidden="true" /> {t("adminSecurityNotice")}</span>
          {footer}
        </footer>
      </section>
    </main>
  );
}
