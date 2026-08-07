import type { RefObject } from "react";
import type { LucideIcon } from "lucide-react";
import { ArrowUpRight, Menu, X } from "lucide-react";
import { useLanguage } from "@alphatrade/shared";

export type SuperAdminNavigationItem = [string, LucideIcon, string];

type Props = {
  section: string;
  navigation: SuperAdminNavigationItem[];
  baseDomain: string;
  mobileNavOpen: boolean;
  onClose: () => void;
  onNavigate: (section: string) => void;
};

type TriggerProps = {
  mobileNavOpen: boolean;
  triggerRef: RefObject<HTMLButtonElement | null>;
  onToggle: () => void;
};

export function SuperAdminNavTrigger({ mobileNavOpen, triggerRef, onToggle }: TriggerProps) {
  const { t } = useLanguage();
  return <button ref={triggerRef} className="superAdminNavTrigger" type="button" aria-label={mobileNavOpen ? t("close") : t("openMenu")} aria-controls="super-admin-navigation" aria-expanded={mobileNavOpen} onClick={onToggle}>
    {mobileNavOpen ? <X size={19} aria-hidden="true" /> : <Menu size={19} aria-hidden="true" />}
  </button>;
}

export default function SuperAdminNavigation({ section, navigation, baseDomain, mobileNavOpen, onClose, onNavigate }: Props) {
  const { t } = useLanguage();

  return (
    <>
      {mobileNavOpen && <button className="superAdminNavScrim" type="button" aria-label={t("close")} onClick={onClose} />}
      <aside id="super-admin-navigation" className={`superAdminSidebar${mobileNavOpen ? " show" : ""}`}>
        <span className="superAdminNavLabel">{t("controlCentre")}</span>
        <nav className="superAdminNav" aria-label={t("superAdminMenu")}>
          {navigation.map(([key, Icon, label]) => (
            <button type="button" key={key} className={section === key ? "active" : ""} aria-current={section === key ? "page" : undefined} onClick={() => onNavigate(key)}>
              <Icon size={18} aria-hidden="true" /><span>{label}</span>
            </button>
          ))}
        </nav>
        <a className="adminConsoleLink" href={`https://admin.${baseDomain}`} onClick={onClose}>{t("adminConsole")}<ArrowUpRight size={16} aria-hidden="true" /></a>
      </aside>
    </>
  );
}
