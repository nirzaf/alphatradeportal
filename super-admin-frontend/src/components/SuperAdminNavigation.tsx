import { useEffect, useRef, useState, type RefObject } from "react";
import type { LucideIcon } from "lucide-react";
import { ArrowUpRight, Headphones, Menu, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import {
  NavigationSearch,
  matchesSection,
  Dialog,
  IconButton,
  resolvePortalUrl,
  Tooltip,
  useLanguage,
  useModalFocus,
} from "@alphatrade/shared";
import { useLocation } from "react-router-dom";

export type SuperAdminNavigationItem = [string, LucideIcon, string];

type Props = {
  section: string;
  navigation: SuperAdminNavigationItem[];
  baseDomain: string;
  mobileNavOpen: boolean;
  onClose: () => void;
  onNavigate: (section: string) => void;
  onPrefetch?: (section: string) => void;
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  onOpenAs?: (targetRole: "admin" | "buyer" | "catalog_staff") => void;
  triggerRef?: RefObject<HTMLButtonElement | null>;
};

type TriggerProps = {
  mobileNavOpen: boolean;
  triggerRef: RefObject<HTMLButtonElement | null>;
  onToggle: () => void;
};

const MOBILE_VIEWPORT_QUERY = "(max-width: 767px)";

function isMobileViewport(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(MOBILE_VIEWPORT_QUERY).matches
    : false;
}

export function SuperAdminNavTrigger({ mobileNavOpen, triggerRef, onToggle }: TriggerProps) {
  const { t } = useLanguage();
  return (
    <IconButton
      ref={triggerRef}
      className="md:hidden grid place-items-center size-11 rounded-lg border border-border bg-white text-ink"
      label={mobileNavOpen ? t("close") : t("openMenu")}
      aria-controls="super-admin-navigation"
      aria-expanded={mobileNavOpen}
      icon={mobileNavOpen ? <X size={19} /> : <Menu size={19} />}
      onClick={onToggle}
    />
  );
}

export default function SuperAdminNavigation({
  section,
  navigation,
  baseDomain,
  mobileNavOpen,
  onClose,
  onNavigate,
  onPrefetch = () => undefined,
  collapsed = false,
  onToggleCollapsed = () => undefined,
  onOpenAs,
  triggerRef,
}: Props) {
  const { t } = useLanguage();
  const asideRef = useRef<HTMLElement>(null);
  const location = useLocation();
  function sectionHref(key: string) {
    const params = new URLSearchParams(location.search);
    if (key === "overview") params.delete("section");
    else params.set("section", key);
    return `${location.pathname}${params.size ? `?${params}` : ""}`;
  }
  const [mobileViewport, setMobileViewport] = useState(isMobileViewport);
  const [query, setQuery] = useState("");
  const searchable = (!collapsed || mobileViewport) && navigation.length > 5;
  useEffect(() => setQuery(""), [section, mobileNavOpen, mobileViewport, collapsed]);
  const [supportOpen, setSupportOpen] = useState(false);
  const supportTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mediaQuery = window.matchMedia(MOBILE_VIEWPORT_QUERY);
    const updateViewport = () => setMobileViewport(mediaQuery.matches);
    updateViewport();
    mediaQuery.addEventListener("change", updateViewport);
    return () => mediaQuery.removeEventListener("change", updateViewport);
  }, []);

  const handleDismiss = () => {
    triggerRef?.current?.focus();
    onClose();
  };
  const mobileDrawerClosed = mobileViewport && !mobileNavOpen;
  const mobileDrawerOpen = mobileViewport && mobileNavOpen;
  useModalFocus(asideRef, mobileDrawerOpen, handleDismiss);
  const groups: Array<{ label: string; keys: string[] }> = [
    { label: "Workspace", keys: ["overview", "users", "orders", "feedback"] },
    {
      label: "Operations",
      keys: ["health", "logs", "enhancement", "communications"],
    },
    {
      label: "Administration",
      keys: [
        "access-roles",
        "account-security",
        "mcp-access",
        "audit",
        "database",
        "settings",
        "recovery",
      ],
    },
  ];

  const sections = groups
    .map((group) => ({
      label: group.label,
      items: navigation.filter(
        ([key, , label]) =>
          group.keys.includes(key) && (!searchable || matchesSection(label, query)),
      ),
    }))
    .filter((group) => group.items.length);
  const matches = sections.flatMap((group) => group.items);

  function openSupport() {
    if (mobileViewport) triggerRef?.current?.focus();
    else supportTriggerRef.current?.focus();
    setSupportOpen(true);
    if (mobileViewport) onClose();
  }

  function openAs(targetRole: "admin" | "buyer" | "catalog_staff") {
    if (mobileViewport) triggerRef?.current?.focus();
    else supportTriggerRef.current?.focus();
    setSupportOpen(false);
    onOpenAs?.(targetRole);
  }

  return (
    <>
      {mobileNavOpen && (
        <button
          className="md:hidden fixed inset-0 border-0 bg-black/40 z-[59]"
          type="button"
          tabIndex={-1}
          aria-label={t("closeMenu")}
          onClick={handleDismiss}
        />
      )}
      <aside
        ref={asideRef}
        id="super-admin-navigation"
        aria-label={t("superAdminMenu")}
        tabIndex={-1}
        aria-hidden={mobileDrawerClosed ? "true" : undefined}
        aria-modal={mobileDrawerOpen ? true : undefined}
        role={mobileDrawerOpen ? "dialog" : undefined}
        inert={mobileDrawerClosed ? true : undefined}
        className={`flex min-h-0 min-w-0 flex-col overflow-x-hidden overscroll-contain bg-white border-r border-border px-[18px] py-4 md:sticky md:top-[76px] md:self-start md:h-[calc(100dvh-76px)] md:max-h-[calc(100dvh-76px)] md:overflow-hidden fixed inset-y-0 left-0 w-[min(320px,88vw)] md:w-full z-[60] transition-transform duration-300 ease-out shadow-2xl md:shadow-none ${mobileNavOpen ? "translate-x-0" : "-translate-x-[105%] md:translate-x-0"} ${collapsed ? "md:px-2" : "md:px-[18px]"} overflow-y-auto`}
      >
        <div
          className={`flex items-center justify-between min-h-[45px] mb-2.5 ${collapsed ? "md:justify-center" : ""}`}
        >
          <span
            className={`min-w-0 overflow-hidden whitespace-nowrap px-3 pb-3 text-ink-muted text-[9px] font-black tracking-[0.16em] uppercase transition-opacity duration-200 ${collapsed ? "md:hidden" : "md:opacity-100"}`}
          >
            {t("controlCentre")}
          </span>
          <IconButton
            className={`hidden md:inline-grid ${collapsed ? "md:ml-0" : "md:ml-auto"}`}
            label={collapsed ? t("expandSidebar") : t("collapseSidebar")}
            aria-controls="super-admin-navigation"
            aria-expanded={!collapsed}
            icon={
              collapsed ? (
                <PanelLeftOpen size={20} strokeWidth={2.25} />
              ) : (
                <PanelLeftClose size={20} strokeWidth={2.25} />
              )
            }
            onClick={onToggleCollapsed}
          />
          <IconButton
            className="ml-auto md:hidden"
            label={t("closeMenu")}
            aria-controls="super-admin-navigation"
            icon={<X size={18} />}
            onClick={handleDismiss}
          />
        </div>
        {searchable && (
          <NavigationSearch
            value={query}
            onChange={setQuery}
            count={matches.length}
            onSingleMatch={() => onNavigate(matches[0]![0])}
          />
        )}
        <nav
          className="grid min-h-0 min-w-0 flex-1 content-start gap-3 overflow-y-auto overscroll-contain pb-3"
          aria-label={t("superAdminMenu")}
        >
          {sections.map((group, groupIndex) => (
            <section
              key={group.label}
              className={`grid min-w-0 gap-1 ${groupIndex > 0 ? "border-t border-border-subtle pt-2" : ""}`}
            >
              <h2
                className={`m-0 px-3 pt-1 text-[10px] font-extrabold uppercase tracking-[0.12em] text-ink-muted ${collapsed ? "md:sr-only" : ""}`}
              >
                {group.label}
              </h2>
              {group.items.map(([key, Icon, label]) => (
                <div key={key} className="min-w-0 [&>span]:w-full">
                  <Tooltip label={label} disabled={!collapsed || mobileViewport}>
                    <a
                      href={sectionHref(key)}
                      className={`flex min-h-12 w-full min-w-0 items-center gap-[11px] overflow-hidden rounded-lg border-0 bg-transparent px-3 text-left text-[13px] font-bold transition-[color,background-color,box-shadow] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 md:min-h-[45px] ${collapsed ? "md:justify-center md:gap-0 md:px-0" : ""} ${section === key ? "bg-brand-soft text-brand-dark shadow-[inset_3px_0_0_var(--color-brand)]" : "text-ink-muted hover:bg-surface-muted hover:text-ink"}`}
                      aria-label={collapsed ? label : undefined}
                      aria-current={section === key ? "page" : undefined}
                      onClick={(event) => {
                        if (
                          event.defaultPrevented ||
                          (typeof event.button === "number" && event.button !== 0) ||
                          event.metaKey ||
                          event.ctrlKey ||
                          event.shiftKey ||
                          event.altKey
                        )
                          return;
                        event.preventDefault();
                        onNavigate(key);
                      }}
                      onMouseEnter={() => onPrefetch(key)}
                      onFocus={() => onPrefetch(key)}
                    >
                      <Icon size={20} strokeWidth={2.25} aria-hidden="true" className="flex-none" />
                      <span
                        className={`min-w-0 [overflow-wrap:anywhere] transition-opacity duration-200 ${collapsed ? "md:hidden" : "md:opacity-100"}`}
                      >
                        {label}
                      </span>
                    </a>
                  </Tooltip>
                </div>
              ))}
            </section>
          ))}
        </nav>
        <div className="mt-auto grid min-w-0 shrink-0 gap-2 border-t border-border-subtle bg-white pt-3">
          <Tooltip label="Support access" disabled={mobileViewport || !collapsed}>
            <button
              ref={supportTriggerRef}
              type="button"
              aria-label="Support access"
              className={`flex min-h-11 w-full min-w-0 items-center gap-3 rounded-lg px-3 text-left text-xs font-extrabold text-brand-dark transition-colors hover:bg-brand-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 ${collapsed ? "md:justify-center md:px-0" : ""}`}
              onClick={openSupport}
            >
              <Headphones size={20} strokeWidth={2.25} aria-hidden="true" className="shrink-0" />
              <span className={collapsed ? "md:hidden" : ""}>Support access</span>
            </button>
          </Tooltip>
        </div>
      </aside>
      {supportOpen && (
        <Dialog
          title="Support access"
          kicker="Super Admin tools"
          closeLabel={t("close")}
          onClose={() => setSupportOpen(false)}
          className="z-[71]"
          overlayClassName="z-[70]"
        >
          <div className="grid gap-5">
            <section className="grid gap-2" aria-labelledby="support-direct-links">
              <h3 id="support-direct-links" className="m-0 text-sm font-extrabold text-ink">
                Open portal using your current account
              </h3>
              <p className="m-0 text-sm text-ink-muted">
                These links open the portal directly in a new tab.
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {(
                  [
                    ["buyer", t("buyerPortal")],
                    ["admin", t("adminConsole")],
                  ] as const
                ).map(([portal, label]) => (
                  <a
                    key={portal}
                    href={resolvePortalUrl(portal, baseDomain)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border px-3 text-sm font-bold text-ink no-underline hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    {label}
                    <ArrowUpRight size={16} aria-hidden="true" />
                  </a>
                ))}
              </div>
            </section>
            <section
              className="grid gap-2 border-t border-border pt-4"
              aria-labelledby="support-session-actions"
            >
              <h3 id="support-session-actions" className="m-0 text-sm font-extrabold text-ink">
                Start an audited support session
              </h3>
              <p className="m-0 text-sm text-ink-muted">
                Choose a role, then select an existing account. The real account is affected and
                your Super Admin session remains open.
              </p>
              {onOpenAs && (
                <div className="grid gap-2 sm:grid-cols-3">
                  {(
                    [
                      ["buyer", "Open as Buyer"],
                      ["admin", "Open as Admin"],
                      ["catalog_staff", "Open as Catalog Staff"],
                    ] as const
                  ).map(([role, label]) => (
                    <button
                      key={role}
                      type="button"
                      className="min-h-11 rounded-lg border border-border bg-white px-3 text-sm font-bold text-ink hover:border-brand hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                      onClick={() => openAs(role)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </section>
          </div>
        </Dialog>
      )}
    </>
  );
}
