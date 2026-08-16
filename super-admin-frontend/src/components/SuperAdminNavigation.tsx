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
  return <IconButton ref={triggerRef} className="md:hidden grid place-items-center size-11 rounded-lg border border-[#d8dde5] bg-white text-[#303743]" label={mobileNavOpen ? t("close") : t("openMenu")} aria-controls="super-admin-navigation" aria-expanded={mobileNavOpen} icon={mobileNavOpen ? <X size={19} /> : <Menu size={19} />} onClick={onToggle} />;
}

export default function SuperAdminNavigation({ section, navigation, baseDomain, mobileNavOpen, onClose, onNavigate, collapsed = false, onToggleCollapsed = () => undefined }: Props) {
  const { t } = useLanguage();

  return (
    <>
      {mobileNavOpen && <button className="md:hidden fixed inset-x-0 top-[66px] bottom-0 border-0 bg-[rgba(8,12,18,.42)] z-[59]" type="button" aria-label={t("closeMenu")} onClick={onClose} />}
      <aside
        id="super-admin-navigation"
        className={`flex flex-col bg-white border-r border-[#e2e5ea] px-[18px] py-[30px] pb-6 md:static md:transform-none fixed inset-y-0 left-0 w-[min(320px,88vw)] z-[60] transition-transform duration-220 ease-out shadow-[12px_0_32px_rgba(8,18,36,.18)] md:shadow-none ${mobileNavOpen ? "translate-x-0" : "-translate-x-[105%] md:translate-x-0"} ${collapsed ? "md:px-3" : "md:px-[18px]"} md:overflow-visible overflow-auto`}
      >
        <div className={`flex items-center justify-between min-h-[45px] mb-2.5 ${collapsed ? "md:justify-center" : ""}`}>
          <span className={`px-3 pb-3 text-[#8a919d] text-[9px] font-black tracking-[0.16em] ${collapsed ? "md:hidden" : ""}`}>{t("controlCentre")}</span>
          <IconButton className="ml-auto md:hidden" label={collapsed ? t("expandSidebar") : t("collapseSidebar")} aria-controls="super-admin-navigation" aria-expanded={!collapsed} icon={collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />} onClick={onToggleCollapsed} />
        </div>
        <nav className="grid gap-[5px] min-w-0" aria-label={t("superAdminMenu")}>
          {navigation.map(([key, Icon, label]) => (
            <button
              type="button"
              key={key}
              className={`flex items-center gap-[11px] min-h-12 px-3 rounded-lg border-0 bg-transparent text-left text-[13px] font-bold md:min-h-[45px] md:text-left ${collapsed ? "md:justify-center md:px-0" : ""} ${section === key ? "bg-brand-soft text-[#a90e16] shadow-[inset_3px_0_0_var(--color-brand)]" : "text-[#4e5664] hover:bg-[#f5f6f8] hover:text-[#14171b]"}`}
              aria-current={section === key ? "page" : undefined}
              onClick={() => onNavigate(key)}
            >
              <Icon size={18} aria-hidden="true" className="flex-none" /><span className={collapsed ? "md:hidden" : ""}>{label}</span>
            </button>
          ))}
        </nav>
        <a className={`mt-auto flex items-center justify-between gap-3 px-3 py-3.5 border-t border-[#eceef2] text-[#991018] text-xs font-extrabold no-underline ${collapsed ? "md:justify-center md:px-0" : ""}`} href={`https://admin.${baseDomain}`} aria-label={t("adminConsole")} onClick={onClose}><span className={collapsed ? "md:hidden" : ""}>{t("adminConsole")}</span><ArrowUpRight size={16} aria-hidden="true" /></a>
      </aside>
    </>
  );
}
