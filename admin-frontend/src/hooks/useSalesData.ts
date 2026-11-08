import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffectiveAccess, type TranslationKey } from "@alphatrade/shared";
import { getAccessTokenClaims } from "@alphatrade/shared/auth";
import { RequestError } from "@alphatrade/shared/api";

export function useSalesAccess() {
  const access = useEffectiveAccess();
  const claims = getAccessTokenClaims();
  const support = Boolean(claims.support_session_id);
  // as_of changes on routine access refresh; it must not erase an authorized draft.
  const context = JSON.stringify([
    access.principalKey,
    access.state,
    support,
    access.data?.access_version,
    [...(access.data?.effective_permissions ?? [])].sort(),
    [
      "reports.read",
      "orders.read",
      "buyers.read",
      "reports.export",
      "sales.targets.manage",
      "sales.attribution.manage",
      "sales.adjustments.manage",
    ].map((key) => access.can(key)),
  ]);
  return {
    ...access,
    context,
    writable: !support,
    exportable: !support && access.canAll("reports.read", "reports.export"),
  };
}
export const salesKeys = {
  all: ["admin", "sales"] as const,
  read: (context: string, area: string, filters: unknown) =>
    ["admin", "sales", context, area, filters] as const,
};
export function useSalesQuery<T>(
  area: string,
  filters: unknown,
  read: (signal: AbortSignal) => Promise<T>,
  permissions = ["reports.read"],
  enabled = true,
) {
  const access = useSalesAccess();
  const allowed = enabled && access.canAll(...permissions);
  const key = salesKeys.read(access.context, area, filters);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => read(signal),
    enabled: allowed,
    retry: false,
    staleTime: 15_000,
    gcTime: 0,
  });
  const denied = query.error instanceof RequestError && [401, 403].includes(query.error.status);
  return { ...query, data: allowed && !denied ? query.data : undefined, allowed, denied };
}
export function salesErrorKey(error: unknown): TranslationKey {
  if (error instanceof RequestError) {
    if (error.status === 409) return "salesConflict";
    if (error.status === 413) return "salesExportLarge";
    if (error.status === 401 || error.status === 403) return "accessForbidden";
    if (error.status === 422) return "salesActionRejected";
  }
  return "salesUnknownOutcome";
}
/** Mutation/download lifetime is fenced against principal, permissions and unmount. */
export function useSalesCommand() {
  const access = useSalesAccess();
  const client = useQueryClient();
  const controllers = useRef(new Set<AbortController>());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);
  const current = useRef(access.context);
  current.current = access.context;
  useEffect(() => {
    const active = controllers.current;
    return () => {
      active.forEach((c) => c.abort());
      active.clear();
    };
  }, [access.context]);
  const busy = useRef(false);
  async function run<T>(
    permission: string,
    action: (signal: AbortSignal) => Promise<T>,
    onSuccess?: (data: T) => void,
    invalidate = true,
  ) {
    if (busy.current || !access.writable || !access.canAll("reports.read", permission)) return;
    busy.current = true;
    setPending(true);
    setError(null);
    const controller = new AbortController();
    controllers.current.add(controller);
    const start = access.context;
    try {
      const data = await action(controller.signal);
      if (controller.signal.aborted || current.current !== start) return;
      if (invalidate) await client.invalidateQueries({ queryKey: salesKeys.all });
      if (!controller.signal.aborted && current.current === start) onSuccess?.(data);
    } catch (cause) {
      if (!controller.signal.aborted && current.current === start) setError(salesErrorKey(cause));
    } finally {
      controllers.current.delete(controller);
      busy.current = false;
      if (current.current === start) setPending(false);
    }
  }
  return {
    run,
    pending,
    error,
    clearError: () => setError(null),
    cancel: () => {
      controllers.current.forEach((c) => c.abort());
      setPending(false);
    },
  };
}

export function useSalesDirty(dirty: boolean, onDirtyChange?: (dirty: boolean) => void) {
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
}
