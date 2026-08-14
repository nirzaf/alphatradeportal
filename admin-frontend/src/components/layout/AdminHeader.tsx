import { useState } from "react";
import { AsyncButton, BrandLogo, IconButton, LanguageSwitcher, Tooltip, useLanguage } from "@alphatrade/shared";
import { NotificationMenu } from "@alphatrade/shared/api";
import type { PortalData, User } from "@alphatrade/shared";
import { Activity, Bell, LogOut, Menu, ShieldCheck, X } from "lucide-react";

type Props = {
  user: User;
  portalData: PortalData;
  onLogout: () => void | Promise<void>;
  onProfile: () => void;
  onMenu: () => void;
  navOpen: boolean;
};

export default function AdminHeader({ user, portalData, onLogout, onProfile, onMenu, navOpen }: Props) {
  const { t } = useLanguage();
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  async function handleLogout() { if (loggingOut) return; setLoggingOut(true); try { await onLogout(); } finally { setLoggingOut(false); } }
  const initials = user.name.trim().split(/\s+/).map(part => part[0]).join("").slice(0, 2).toUpperCase() || "AD";

  return (
    <>
      <div className="adminPortalAnnouncement" role="status">
        <span><ShieldCheck size={14} aria-hidden="true" /> {t("adminConsole")}</span>
        <span className="adminPortalAnnouncementHelp"><Activity size={14} aria-hidden="true" /> {t("allSystemsOperational")}</span>
      </div>

      <header className="adminPortalHeader">
        <div className="adminPortalHeaderBrand">
          <IconButton className="adminNavTrigger" label={navOpen ? t("close") : t("openMenu")} aria-controls="admin-dashboard-navigation" aria-expanded={navOpen} icon={navOpen ? <X /> : <Menu />} onClick={onMenu} />
          <a className="adminPortalBrand" href="/" aria-label={t("secureTradePortal")}>
            <span className="adminPortalBrandMark"><BrandLogo /></span>
            <span className="adminPortalBrandText"><strong>{t("brandName")}</strong><small>{t("adminConsole")}</small></span>
          </a>
        </div>
        <div className="adminPortalHeaderActions">
          <span className="adminPortalStatus"><i aria-hidden="true" />{t("allSystemsOperational")}</span>
          <LanguageSwitcher />
          <Tooltip label={t("notifications")}>
            <button className="adminPortalIconButton" type="button" aria-label={t("notifications")} aria-expanded={notificationsOpen} onClick={() => setNotificationsOpen(v => !v)}>
              <Bell size={20} aria-hidden="true" />{!notificationsOpen && <i aria-hidden="true" />}
            </button>
          </Tooltip>
          <button className="adminPortalAccount" onClick={onProfile} aria-label={t("openProfile")}>
            <span className="adminPortalAvatar">{initials}</span>
            <span>
              <small>{t("administrator")}</small>
              <b>{user.name}</b>
            </span>
          </button>
          <AsyncButton className="adminPortalLogout" type="button" pending={loggingOut} pendingLabel={t("submitting")} onClick={() => void handleLogout()} title={t("logout")}>
            <LogOut size={18} aria-hidden="true" /><span>{t("logout")}</span>
          </AsyncButton>
        </div>
        {notificationsOpen && (
          <NotificationMenu user={user} portalData={portalData} onClose={() => setNotificationsOpen(false)} />
        )}
      </header>
    </>
  );
}
