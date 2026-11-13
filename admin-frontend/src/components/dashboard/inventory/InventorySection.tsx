import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { AccessState, useEffectiveAccess, useLanguage } from "@alphatrade/shared";
import { getAccessTokenClaims } from "@alphatrade/shared/auth";
import CountsPanel from "./CountsPanel";
import AdjustmentsPanel from "./AdjustmentsPanel";
import LocationsPanel from "./LocationsPanel";
import BalancesPanel from "./BalancesPanel";
import MovementsPanel from "./MovementsPanel";
import LowStockAlertsPanel from "./LowStockAlertsPanel";
import { readAdminQuery, updateAdminQuery } from "../adminDashboardQuery";
import { button } from "./inventoryUi";

export default function InventorySection({
  onDirtyChange,
}: {
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const access = useEffectiveAccess();
  const { t } = useLanguage();
  const client = useQueryClient();
  const route = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(route.search);
  const state = readAdminQuery(params);
  const support = Boolean(getAccessTokenClaims().support_session_id);
  const readable = access.state === "ready" && access.can("inventory.read");
  const writable = readable && access.can("inventory.locations.manage") && !support;
  const adjustable = readable && access.can("inventory.adjust") && !support;
  const countable = readable && access.can("inventory.count") && !support;
  const approvable = readable && access.can("inventory.approve") && !support;
  const canManageLowStockAlerts = readable && access.can("inventory.alerts.manage") && !support;
  const ordersReadable = readable && access.can("orders.read");
  const context = JSON.stringify([
    access.principalKey,
    access.state,
    access.data?.access_version,
    readable,
    writable,
    support,
    adjustable,
    countable,
    approvable,
    canManageLowStockAlerts,
    ordersReadable,
    [...(access.data?.effective_permissions ?? [])].sort(),
  ]);
  const [deniedContext, setDeniedContext] = useState<string>();
  const dirtySources = useRef(new Set<string>());
  const onDirtyChangeRef = useRef(onDirtyChange);
  useEffect(() => {
    onDirtyChangeRef.current = onDirtyChange;
  }, [onDirtyChange]);
  const reportDirty = useCallback((source: string, dirty: boolean) => {
    if (dirty) dirtySources.current.add(source);
    else dirtySources.current.delete(source);
    onDirtyChangeRef.current?.(dirtySources.current.size > 0);
  }, []);
  const reportLowStockDirty = useCallback(
    (dirty: boolean) => reportDirty("low-stock-alerts", dirty),
    [reportDirty],
  );
  const reportCountsDirty = useCallback(
    (dirty: boolean) => reportDirty("counts", dirty),
    [reportDirty],
  );
  const reportAdjustmentsDirty = useCallback(
    (dirty: boolean) => reportDirty("adjustments", dirty),
    [reportDirty],
  );
  const reportLocationsDirty = useCallback(
    (dirty: boolean) => reportDirty("locations", dirty),
    [reportDirty],
  );
  const reportBalancesDirty = useCallback(
    (dirty: boolean) => reportDirty("balances", dirty),
    [reportDirty],
  );
  useEffect(
    () => () => {
      dirtySources.current.clear();
      onDirtyChangeRef.current?.(false);
    },
    [],
  );
  const onForbidden = useCallback(() => {
    setDeniedContext(context);
    void client.cancelQueries({ queryKey: ["admin", "inventory", context] });
  }, [client, context]);
  useEffect(() => {
    if (deniedContext === context)
      client.removeQueries({ queryKey: ["admin", "inventory", context] });
  }, [client, context, deniedContext]);
  const prior = useRef(context);
  useEffect(() => {
    if (prior.current !== context) {
      void client.cancelQueries({ queryKey: ["admin", "inventory", prior.current] });
      client.removeQueries({ queryKey: ["admin", "inventory", prior.current] });
      prior.current = context;
    }
  }, [client, context]);
  useEffect(() => {
    const normalized = updateAdminQuery(route.search, {
      inventoryTab: state.inventoryTab,
      inventoryProduct: state.inventoryProduct,
      inventoryLocation: state.inventoryLocation,
      inventoryPage: state.inventoryPage,
      inventoryCommand: state.inventoryCommand,
      inventoryCount: state.inventoryCount,
      inventoryCountNew: state.inventoryCountNew || undefined,
      inventoryCountStatus:
        state.inventoryCountStatus === "open" ? undefined : state.inventoryCountStatus,
      inventoryAdjustment: state.inventoryAdjustment,
      inventoryProposal: state.inventoryProposal || undefined,
      inventoryAdjustmentStatus:
        state.inventoryAdjustmentStatus === "submitted"
          ? undefined
          : state.inventoryAdjustmentStatus,
    });
    if (normalized !== new URLSearchParams(route.search).toString())
      navigate(
        { pathname: route.pathname, search: normalized ? `?${normalized}` : "" },
        { replace: true },
      );
  }, [
    route.pathname,
    route.search,
    state.inventoryTab,
    state.inventoryProduct,
    state.inventoryLocation,
    state.inventoryPage,
    state.inventoryCommand,
    state.inventoryCount,
    state.inventoryCountNew,
    state.inventoryCountStatus,
    state.inventoryAdjustment,
    state.inventoryProposal,
    state.inventoryAdjustmentStatus,
    navigate,
  ]);
  const tabSearch = (tab: string) =>
    updateAdminQuery(route.search, { inventoryTab: tab, inventoryPage: 1 });
  const follow = (event: MouseEvent<HTMLAnchorElement>, tab: string) => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate({ pathname: route.pathname, search: `?${tabSearch(tab)}` });
  };
  if (!readable || deniedContext === context)
    return (
      <AccessState
        state={
          access.state === "loading"
            ? "loading"
            : access.state === "unavailable"
              ? "unavailable"
              : "denied"
        }
      />
    );
  return (
    <div className="min-w-0 space-y-4">
      <h1 className="font-display text-2xl font-extrabold text-ink">{t("inventoryTitle")}</h1>
      <p className="text-sm text-slate-600">{t("inventoryScope")}</p>
      <nav className="flex flex-wrap gap-2" aria-label={t("inventoryTitle")}>
        {(
          [
            ["locations", "inventoryLocations"],
            ["balances", "inventoryBalances"],
            ["movements", "inventoryMovements"],
            ["adjustments", "inventoryAdjustments"],
            ["counts", "inventoryCounts"],
          ] as const
        ).map(([tab, key]) => (
          <a
            key={tab}
            className={`${button} inline-flex items-center aria-[current=page]:bg-slate-100`}
            href={`?${tabSearch(tab)}`}
            onClick={(event) => follow(event, tab)}
            aria-current={state.inventoryTab === tab ? "page" : undefined}
          >
            {t(key)}
          </a>
        ))}
      </nav>
      {canManageLowStockAlerts && (
        <LowStockAlertsPanel
          key={`low-stock-alerts:${context}`}
          context={context}
          onForbidden={onForbidden}
          onDirtyChange={reportLowStockDirty}
        />
      )}
      {state.inventoryTab === "counts" && (
        <CountsPanel
          key={context}
          context={context}
          writable={countable}
          approvable={approvable}
          onForbidden={onForbidden}
          onDirtyChange={reportCountsDirty}
        />
      )}
      {state.inventoryTab === "adjustments" && (
        <AdjustmentsPanel
          key={context}
          context={context}
          writable={adjustable}
          approvable={approvable}
          onForbidden={onForbidden}
          onDirtyChange={reportAdjustmentsDirty}
        />
      )}
      {state.inventoryTab === "locations" && (
        <LocationsPanel
          key={context}
          context={context}
          writable={writable}
          onForbidden={onForbidden}
          onDirtyChange={reportLocationsDirty}
        />
      )}
      {state.inventoryTab === "balances" && (
        <BalancesPanel
          key={context}
          context={context}
          writable={adjustable}
          onForbidden={onForbidden}
          onDirtyChange={reportBalancesDirty}
        />
      )}
      {state.inventoryTab === "movements" && (
        <MovementsPanel
          key={context}
          context={context}
          ordersReadable={ordersReadable}
          onForbidden={onForbidden}
        />
      )}
    </div>
  );
}
