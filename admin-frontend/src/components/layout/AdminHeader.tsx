import { useState } from "react";
import { BrandLogo, LanguageSwitcher, useLanguage } from "@alphatrade/shared";
import { NotificationMenu } from "@alphatrade/shared/api";
import type { PortalData, User } from "@alphatrade/shared";
import { Activity, Bell, LogOut, Menu, ShieldCheck } from "lucide-react";

type Props = {
  user: User;
  portalData: PortalData;
  onLogout: () => void;
  onProfile: () => void;
  onMenu: () => void;
};

export default function AdminHeader({ user, portalData, onLogout, onProfile, onMenu }: Props) {
  const { t } = useLanguage();
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  return (
    <>
      <div className="announcement">
        <span><ShieldCheck size={14} aria-hidden="true" /> {t("adminConsole")}</span>
        <span className="announcementHelp"><Activity size={14} aria-hidden="true" /> {t("allSystemsOperational")}</span>
      </div>

      <header>
        <button className="adminNavTrigger" type="button" aria-label={t("openMenu")} onClick={onMenu}><Menu aria-hidden="true" /></button>
        <a className="brand" href="/" aria-label="ALPHA TRADE CENTRE"><BrandLogo /></a>
        <nav>
          <button className="iconButton" aria-label={t("notifications")} onClick={() => setNotificationsOpen(v => !v)}>
            <Bell size={21} aria-hidden="true" />{!notificationsOpen && <i />}
          </button>
          <button className="account" onClick={onProfile}>
            <span>SA</span>
            <span>
              <small>{t("administrator")}</small>
              <b>{user.name}</b>
            </span>
          </button>
          <button className="logoutButton" onClick={onLogout} title={t("logout")}>
            <LogOut size={18} aria-hidden="true" /><span>{t("logout")}</span>
          </button>
        </nav>
        <LanguageSwitcher />
        {notificationsOpen && (
          <NotificationMenu user={user} portalData={portalData} onClose={() => setNotificationsOpen(false)} />
        )}
      </header>
    </>
  );
}
