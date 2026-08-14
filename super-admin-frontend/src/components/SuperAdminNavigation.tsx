import type { RefObject } from "react";
import type { LucideIcon } from "lucide-react";
import { ArrowUpRight, Menu, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import { IconButton, useLanguage } from "@alphatrade/shared";

export type SuperAdminNavigationItem = [string, LucideIcon, string];

type Props = {
  section: string;
  navigation: SuperAdminNavigationItem[];
  baseDomain: string;
  mobileNavOpen: boolean;
  onClose: () => void;
  onNavigate: (section: string) => void;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
};

type TriggerProps = {
  mobileNavOpen: boolean;
  triggerRef: RefObject<HTMLButtonElement | null>;
  onToggle: () => void;
};

export function SuperAdminNavTrigger({ mobileNavOpen, triggerRef, onToggle }: TriggerProps) {
  const { t } = useLanguage();
  return <IconButton ref={triggerRef} className="superAdminNavTrigger" label={mobileNavOpen ? t("close") : t("openMenu")} aria-controls="super-admin-navigation" aria-expanded={mobileNavOpen} icon={mobileNavOpen ? <X size={19} /> : <Menu size={19} />} onClick={onToggle} />;
}

export default function SuperAdminNavigation({ section, navigation, baseDomain, mobileNavOpen, onClose, onNavigate, collapsed = false, onToggleCollapsed = () => undefined }: Props) {
  const { t } = useLanguage();

  return (
    <>
      {mobileNavOpen && <button className="superAdminNavScrim" type="button" aria-label={t("close")} onClick={onClose} />}
      <aside id="super-admin-navigation" className={`superAdminSidebar${mobileNavOpen ? " show" : ""}${collapsed ? " collapsed" : ""}`}>
        <div className="superAdminSidebarHeader"><span className="superAdminNavLabel">{t("controlCentre")}</span><IconButton className="superAdminSidebarToggle" label={collapsed ? t("expandSidebar") : t("collapseSidebar")} aria-controls="super-admin-navigation" aria-expanded={!collapsed} icon={collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />} onClick={onToggleCollapsed} /></div>
        <nav className="superAdminNav" aria-label={t("superAdminMenu")}>
          {navigation.map(([key, Icon, label]) => (
            <button type="button" key={key} className={section === key ? "active" : ""} aria-current={section === key ? "page" : undefined} onClick={() => onNavigate(key)}>
              <Icon size={18} aria-hidden="true" /><span>{label}</span>
            </button>
          ))}
        </nav>
        <a className="adminConsoleLink" href={`https://admin.${baseDomain}`} aria-label={t("adminConsole")} onClick={onClose}><span>{t("adminConsole")}</span><ArrowUpRight size={16} aria-hidden="true" /></a>
      </aside>
    </>
  );
}
