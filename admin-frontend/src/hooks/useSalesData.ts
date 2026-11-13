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

export function salesReportErrorKey(error: unknown, exporting = false): TranslationKey {
  if (error instanceof RequestError) {
    if (error.status === 401 || error.status === 403)
      return exporting ? "salesExportDenied" : "accessForbidden";
    if (exporting && error.status === 413) return "salesExportLarge";
    if (error.status === 422) {
      if (
        error.code === "REPORT_PERIOD_INVALID" ||
        error.code === "REPORT_PERIOD_TOO_LARGE" ||
        error.fieldErrors.some(({ field }) => /^(?:query\.)?date_(?:from|to)$/.test(field))
      )
        return "salesInvalidPeriod";
      if (error.code === "REPORT_FILTER_INCOMPATIBLE") return "salesIncompatible";
      return "salesReportFiltersRejected";
    }
  }
  return exporting ? "salesExportFailed" : "salesUnavailable";
}
/** Mutation/download lifetime is fenced against principal, permissions and unmount. */
export function useSalesCommand(errorKey = salesErrorKey, scope = "") {
  const access = useSalesAccess();
  const client = useQueryClient();
  const context = JSON.stringify([access.context, scope]);
  const active = useRef<{ context: string; controller: AbortController } | null>(null);
  const [state, setState] = useState<{
    context: string;
    pending: boolean;
    error?: TranslationKey;
  }>();
  const current = useRef(context);
  current.current = context;
  useEffect(() => {
    setState((previous) => (previous?.context === context ? previous : undefined));
    return () => {
      if (active.current?.context === context) {
        active.current.controller.abort();
        active.current = null;
      }
    };
  }, [context]);
  async function run<T>(
    permission: string,
    action: (signal: AbortSignal) => Promise<T>,
    onSuccess?: (data: T) => void,
    invalidate = true,
  ) {
    if (active.current || !access.writable || !access.canAll("reports.read", permission)) return;
    const controller = new AbortController();
    active.current = { context, controller };
    setState({ context, pending: true });
    try {
      const data = await action(controller.signal);
      if (controller.signal.aborted || current.current !== context) return;
      if (invalidate) await client.invalidateQueries({ queryKey: salesKeys.all });
      if (!controller.signal.aborted && current.current === context) onSuccess?.(data);
    } catch (cause) {
      if (!controller.signal.aborted && current.current === context)
        setState({ context, pending: false, error: errorKey(cause) });
    } finally {
      if (active.current?.controller === controller) {
        active.current = null;
        if (current.current === context)
          setState((previous) => previous && { ...previous, pending: false });
      }
    }
  }
  return {
    run,
    pending: state?.context === context && state.pending,
    error: state?.context === context ? state.error : undefined,
    clearError: () => setState((previous) => previous && { ...previous, error: undefined }),
    cancel: () => {
      active.current?.controller.abort();
      active.current = null;
      setState(undefined);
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
