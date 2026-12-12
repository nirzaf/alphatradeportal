import { useEffect, useState } from "react";
import {
  BarChart3,
  Boxes,
  ClipboardList,
  Images,
  LayoutDashboard,
  ListChecks,
  Megaphone,
  Store,
  UserRoundCog,
  Users,
  type LucideIcon,
} from "lucide-react";
import { matchesSection, NavigationSearch, Tooltip, useLanguage } from "@alphatrade/shared";
import type { AdminSection } from "./adminDashboardQuery";

type Props = {
  section: AdminSection;
  allowed: Record<AdminSection, boolean>;
  marketingAccess: boolean;
  collapsed: boolean;
  onNavigate: (section: AdminSection) => void;
  onPrefetch: (section: AdminSection) => void;
};

export default function AdminSectionMenu({
  section,
  allowed,
  marketingAccess,
  collapsed,
  onNavigate,
  onPrefetch,
}: Props) {
  const { t } = useLanguage();
  const [query, setQuery] = useState("");
  useEffect(() => setQuery(""), [section]);
  const items: [AdminSection, LucideIcon, string][] = [
    ["overview", LayoutDashboard, t("overview")],
    ["sales", BarChart3, t("salesTitle")],
    ["inventory", Boxes, t("inventoryTitle")],
    ["tasks", ListChecks, t("tasksTitle")],
    ["orders", ClipboardList, t("orderManagement")],
    ["buyers", Users, t("buyerManagement")],
    ["catalog", Store, t("catalog")],
    ["media", Images, t("mediaGallery")],
    ["business-content", Megaphone, t(marketingAccess ? "marketingHub" : "promoBanner")],
    ["staff", UserRoundCog, t("catalogStaff")],
  ];
  const permitted = items.filter(([key]) => allowed[key]);
  const searchable = !collapsed && permitted.length > 5;
  const matches = searchable
    ? permitted.filter(([, , label]) => matchesSection(label, query))
    : permitted;
  return (
    <nav aria-label={t("portalNavigation")} className="grid min-w-0 gap-1">
      {searchable && (
        <NavigationSearch
          value={query}
          onChange={setQuery}
          count={matches.length}
          onSingleMatch={() => onNavigate(matches[0]![0])}
        />
      )}
      {matches.map(([key, Icon, label]) => (
        <Tooltip key={key} label={label} disabled={!collapsed}>
          <button
            type="button"
            aria-label={label}
            aria-current={key === section ? "page" : undefined}
            title={collapsed ? label : undefined}
            onMouseEnter={() => onPrefetch(key)}
            onFocus={() => onPrefetch(key)}
            onClick={() => onNavigate(key)}
            className={`flex min-w-0 items-center rounded-xl text-left text-[13px] font-bold text-slate-700 transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-brand aria-[current=page]:bg-brand-soft aria-[current=page]:text-brand-dark aria-[current=page]:shadow-[inset_3px_0_0_var(--color-brand)] motion-reduce:transition-none ${collapsed ? "size-11 mx-auto justify-center" : "min-h-11 w-full gap-3 px-3 py-2"}`}
          >
            <Icon size={19} aria-hidden="true" className="shrink-0" />
            {!collapsed && <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>}
          </button>
        </Tooltip>
      ))}
    </nav>
  );
}
