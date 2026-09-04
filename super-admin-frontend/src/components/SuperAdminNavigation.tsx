import { useEffect, useRef, useState, type RefObject } from "react";
import type { LucideIcon } from "lucide-react";
import { ArrowUpRight, Menu, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import { IconButton, resolvePortalUrl, useLanguage } from "@alphatrade/shared";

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
  onOpenAs?: (portal: "admin" | "buyer") => void;
  triggerRef?: RefObject<HTMLButtonElement | null>;
};

type TriggerProps = {
  mobileNavOpen: boolean;
  triggerRef: RefObject<HTMLButtonElement | null>;
  onToggle: () => void;
};

const MOBILE_VIEWPORT_QUERY = "(max-width: 767px)";
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function isMobileViewport(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia(MOBILE_VIEWPORT_QUERY).matches
    : false;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) => {
      if (
        element.tabIndex < 0 ||
        element.matches(":disabled") ||
        element.closest('[hidden], [inert], [aria-hidden="true"]')
      )
        return false;
      const styles = window.getComputedStyle(element);
      return styles.display !== "none" && styles.visibility !== "hidden";
    },
  );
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
  const [mobileViewport, setMobileViewport] = useState(isMobileViewport);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mediaQuery = window.matchMedia(MOBILE_VIEWPORT_QUERY);
    const updateViewport = () => setMobileViewport(mediaQuery.matches);
    updateViewport();
    mediaQuery.addEventListener("change", updateViewport);
    return () => mediaQuery.removeEventListener("change", updateViewport);
  }, []);

  useEffect(() => {
    if (!mobileNavOpen || !mobileViewport) return;
    document.body.classList.add("is-scroll-locked");
    const frame = window.requestAnimationFrame(() => {
      getFocusableElements(asideRef.current ?? document.body)[0]?.focus();
    });
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        triggerRef?.current?.focus();
        onClose();
        return;
      }
      if (event.key !== "Tab") return;
      const aside = asideRef.current;
      if (!aside) return;
      const focusable = getFocusableElements(aside);
      if (!focusable.length) {
        event.preventDefault();
        aside.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (!aside.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.body.classList.remove("is-scroll-locked");
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileNavOpen, mobileViewport, onClose, triggerRef]);

  const handleDismiss = () => {
    triggerRef?.current?.focus();
    onClose();
  };
  const mobileDrawerClosed = mobileViewport && !mobileNavOpen;
  const mobileDrawerOpen = mobileViewport && mobileNavOpen;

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
        className={`flex min-w-0 flex-col overflow-x-hidden overscroll-contain bg-white border-r border-border px-[18px] py-[30px] pb-6 md:static md:transform-none fixed inset-y-0 left-0 w-[min(320px,88vw)] md:w-full z-[60] transition-transform duration-300 ease-out shadow-2xl md:shadow-none ${mobileNavOpen ? "translate-x-0" : "-translate-x-[105%] md:translate-x-0"} ${collapsed ? "md:px-2" : "md:px-[18px]"} md:overflow-y-auto overflow-auto`}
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
            icon={collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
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
        <nav className="grid gap-[5px] min-w-0" aria-label={t("superAdminMenu")}>
          {navigation.map(([key, Icon, label]) => (
            <button
              type="button"
              key={key}
              className={`flex min-w-0 items-center gap-[11px] min-h-12 overflow-hidden px-3 rounded-lg border-0 bg-transparent text-left text-[13px] font-bold md:min-h-[45px] md:text-left cursor-pointer transition-[color,background-color,box-shadow] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 ${collapsed ? "md:justify-center md:gap-0 md:px-0" : ""} ${section === key ? "bg-brand-soft text-brand-dark shadow-[inset_3px_0_0_var(--color-brand)]" : "text-ink-muted hover:bg-surface-muted hover:text-ink"}`}
              aria-label={collapsed ? label : undefined}
              title={collapsed ? label : undefined}
              aria-current={section === key ? "page" : undefined}
              onClick={() => onNavigate(key)}
              onMouseEnter={() => onPrefetch(key)}
              onFocus={() => onPrefetch(key)}
            >
              <Icon size={18} aria-hidden="true" className="flex-none" />
              <span
                className={`min-w-0 overflow-hidden whitespace-nowrap transition-opacity duration-200 ${collapsed ? "md:hidden" : "md:opacity-100"}`}
              >
                {label}
              </span>
            </button>
          ))}
        </nav>
        <a
          className={`mt-auto flex min-w-0 items-center justify-between gap-3 overflow-hidden px-3 py-3.5 border-t border-border-subtle text-brand-dark text-xs font-extrabold no-underline transition-[color,background-color] duration-200 hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 rounded-lg ${collapsed ? "md:justify-center md:gap-0 md:px-0" : ""}`}
          href={resolvePortalUrl("buyer", baseDomain)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("buyerPortal")}
          title={collapsed ? t("buyerPortal") : undefined}
          onClick={(event) => {
            if (onOpenAs) {
              event.preventDefault();
              onOpenAs("buyer");
            }
            onClose();
          }}
        >
          <span
            className={`min-w-0 overflow-hidden whitespace-nowrap transition-opacity duration-200 ${collapsed ? "md:hidden" : "md:opacity-100"}`}
          >
            {t("buyerPortal")}
          </span>
          <ArrowUpRight size={16} aria-hidden="true" />
        </a>
        <a
          className={`mt-auto flex min-w-0 items-center justify-between gap-3 overflow-hidden px-3 py-3.5 border-t border-border-subtle text-brand-dark text-xs font-extrabold no-underline transition-[color,background-color] duration-200 hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 rounded-lg ${collapsed ? "md:justify-center md:gap-0 md:px-0" : ""}`}
          href={resolvePortalUrl("admin", baseDomain)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("adminConsole")}
          title={collapsed ? t("adminConsole") : undefined}
          onClick={(event) => {
            if (onOpenAs) {
              event.preventDefault();
              onOpenAs("admin");
            }
            onClose();
          }}
        >
          <span
            className={`min-w-0 overflow-hidden whitespace-nowrap transition-opacity duration-200 ${collapsed ? "md:hidden" : "md:opacity-100"}`}
          >
            {t("adminConsole")}
          </span>
          <ArrowUpRight size={16} aria-hidden="true" />
        </a>
      </aside>
    </>
  );
}
