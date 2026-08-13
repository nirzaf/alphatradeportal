import { useState } from "react";
import { AsyncButton, BrandLogo, LanguageSwitcher, useLanguage } from "@alphatrade/shared";
import { NotificationMenu } from "@alphatrade/shared/api";
import type { PortalData, User } from "@alphatrade/shared";
import { Activity, Bell, LogOut, Menu, ShieldCheck } from "lucide-react";

type Props = {
  user: User;
  portalData: PortalData;
  onLogout: () => void | Promise<void>;
  onProfile: () => void;
  onMenu: () => void;
};

export default function AdminHeader({ user, portalData, onLogout, onProfile, onMenu }: Props) {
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
          <button className="adminNavTrigger" type="button" aria-label={t("openMenu")} onClick={onMenu}><Menu aria-hidden="true" /></button>
          <a className="adminPortalBrand" href="/" aria-label={t("secureTradePortal")}>
            <span className="adminPortalBrandMark"><BrandLogo /></span>
            <span className="adminPortalBrandText"><strong>{t("brandName")}</strong><small>{t("adminConsole")}</small></span>
          </a>
        </div>
        <div className="adminPortalHeaderActions">
          <span className="adminPortalStatus"><i aria-hidden="true" />{t("allSystemsOperational")}</span>
          <LanguageSwitcher />
          <button className="adminPortalIconButton" aria-label={t("notifications")} aria-expanded={notificationsOpen} onClick={() => setNotificationsOpen(v => !v)}>
            <Bell size={20} aria-hidden="true" />{!notificationsOpen && <i />}
          </button>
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
