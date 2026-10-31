import { useEffect } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { getEffectiveAccess } from "../api/access";
import { useOptionalAuth } from "../contexts/AuthContext";
import { getAccessTokenClaims } from "../auth/token-manager";
import { isSupportSession } from "../auth/support-session";

const listeners = new WeakMap<QueryClient, { count: number; invalidate: () => void }>();
const SUPER_ADMIN_BUSINESS_PERMISSIONS = new Set([
  "inventory.read",
  "catalog.read",
  "catalog.write",
  "catalog.prices.write",
  "inventory.adjust",
  "inventory.alerts.manage",
  "inventory.locations.manage",
  "inventory.count",
  "inventory.approve",
  "categories.write",
  "media.read",
  "media.write",
  "banners.write",
  "buyers.read",
  "buyers.manage",
  "customer.categories.manage",
  "tasks.read",
  "tasks.update",
  "tasks.manage",
  "orders.read",
  "orders.manage",
  "reports.read",
  "reports.export",
  "sales.targets.manage",
  "sales.attribution.manage",
  "sales.adjustments.manage",
  "business.settings.manage",
  "staff.read",
  "staff.manage",
  "staff.sessions.read",
  "staff.sessions.revoke",
  "staff.audit.read",
  "feedback.submit",
]);
export function useEffectiveAccess() {
  const auth = useOptionalAuth();
  const client = useQueryClient();
  const claims = auth?.user ? getAccessTokenClaims() : {};
  const principal = [
    auth?.user?.id ?? null,
    claims.sub ?? null,
    claims.session_id ?? null,
    claims.support_session_id ?? null,
    isSupportSession(),
  ];
  const query = useQuery({
    queryKey: ["effective-access", ...principal],
    queryFn: ({ signal }) => getEffectiveAccess(signal),
    enabled: Boolean(auth?.user && auth.user.id > 0 && auth.authReadState === "ready"),
    retry: false,
    staleTime: 15_000,
    refetchOnWindowFocus: "always",
  });
  useEffect(() => {
    let subscription = listeners.get(client);
    if (!subscription) {
      subscription = {
        count: 0,
        invalidate: () => {
          void client.invalidateQueries({ queryKey: ["effective-access"] });
        },
      };
      listeners.set(client, subscription);
      window.addEventListener("atc:access-denied", subscription.invalidate);
    }
    subscription.count += 1;
    return () => {
      subscription.count -= 1;
      if (!subscription.count) {
        window.removeEventListener("atc:access-denied", subscription.invalidate);
        listeners.delete(client);
      }
    };
  }, [client]);
  // Old data must not authorize after a failed revalidation or identity transition.
  const valid = Boolean(
    auth?.user &&
    auth.authReadState === "ready" &&
    !query.isError &&
    query.data?.policy_state === "valid",
  );
  const elevated = Boolean(
    auth?.authReadState === "ready" &&
    auth?.user?.role === "super_admin" &&
    query.data?.portal_role === "super_admin" &&
    query.data.policy_state === "not_applicable" &&
    !query.isError &&
    claims.super_admin_elevated === true &&
    Number(claims.super_admin_elevated_until) > Date.now() / 1000 &&
    !isSupportSession(),
  );
  const permissions = new Set(valid ? query.data?.effective_permissions : []);
  const can = (permission: string) =>
    (valid && permissions.has(permission)) ||
    (elevated && SUPER_ADMIN_BUSINESS_PERMISSIONS.has(permission));
  return {
    ...query,
    principalKey: JSON.stringify(principal),
    can,
    canAll: (...keys: string[]) => keys.every(can),
    state: !auth?.user
      ? ("denied" as const)
      : query.isError
        ? ("unavailable" as const)
        : query.isPending
          ? ("loading" as const)
          : valid || elevated
            ? ("ready" as const)
            : ("denied" as const),
  };
}
