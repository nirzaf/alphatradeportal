import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useEffectiveAccess, type TranslationKey } from "@alphatrade/shared";
import { getAccessTokenClaims } from "@alphatrade/shared/auth";
import { RequestError } from "@alphatrade/shared/api";
import {
  commitCatalogChangePlan,
  getCatalogChangePlan,
  type ChangePlan,
  type CommitBody,
  type CommitReceipt,
} from "@/api/catalogImports";

export type PendingPlan = { planId: string; body: CommitBody };
type Receipt = NonNullable<ChangePlan["commit_result"]> | CommitReceipt;
export type SavedPlan = {
  plan: ChangePlan | null;
  pending: PendingPlan | null;
  receipt: Receipt | null;
  confirmedOwn: boolean;
  checked: boolean;
  stale: boolean;
  message: TranslationKey | null;
};
export const emptyPlan = (): SavedPlan => ({
  plan: null,
  pending: null,
  receipt: null,
  confirmedOwn: false,
  checked: false,
  stale: false,
  message: null,
});

/** Session-scoped recovery for the two reviewed catalog-plan dialogs. */
export function useReviewedPlanRecovery({
  namespace,
  open,
  onClose,
  onComplete,
  onDenied,
}: {
  namespace: "catalog-import" | "catalog-bulk-edit";
  open: boolean;
  onClose: () => void;
  onComplete: () => void;
  onDenied?: () => void;
}) {
  const access = useEffectiveAccess();
  const client = useQueryClient();
  const support = Boolean(getAccessTokenClaims().support_session_id);
  const scope = JSON.stringify([
    access.principalKey,
    access.data?.portal_role ?? null,
    access.data?.access_version ?? null,
    [...(access.data?.effective_permissions ?? [])].sort(),
    support,
  ]);
  const cacheKey = useMemo(() => ["admin", namespace, scope] as const, [namespace, scope]);
  const latestScope = useRef(scope);
  latestScope.current = scope;
  const previousScope = useRef(scope);
  const mounted = useRef(true);
  const activeRequest = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const completeRef = useRef(onComplete);
  completeRef.current = onComplete;
  const deniedRef = useRef(onDenied);
  deniedRef.current = onDenied;
  const [saved, setSaved] = useState<SavedPlan>(() => client.getQueryData(cacheKey) ?? emptyPlan());
  const savedRef = useRef(saved);
  const [busy, setBusy] = useState(false);
  const [loadedScope, setLoadedScope] = useState(scope);
  const canUse =
    access.state === "ready" &&
    !support &&
    access.can("catalog.read") &&
    (access.can("catalog.write") ||
      access.can("catalog.prices.write") ||
      access.can("inventory.adjust") ||
      (namespace === "catalog-bulk-edit" && access.can("inventory.alerts.manage")));

  const persist = useCallback(
    (next: SavedPlan) => {
      if (latestScope.current !== scope || !mounted.current) return;
      savedRef.current = next;
      setSaved(next);
      client.setQueryData(cacheKey, next);
    },
    [cacheKey, client, scope],
  );

  useEffect(() => {
    client.setQueryDefaults(["admin", namespace], { gcTime: Infinity });
  }, [client, namespace]);
  useEffect(() => {
    if (previousScope.current === scope) return;
    const oldKey = ["admin", namespace, previousScope.current] as const;
    activeRequest.current?.abort();
    void client.cancelQueries({ queryKey: oldKey, exact: true });
    client.removeQueries({ queryKey: oldKey, exact: true });
    previousScope.current = scope;
    const next = client.getQueryData<SavedPlan>(cacheKey) ?? emptyPlan();
    savedRef.current = next;
    setSaved(next);
    busyRef.current = false;
    setBusy(false);
    setLoadedScope(scope);
    closeRef.current();
  }, [cacheKey, client, namespace, scope]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      activeRequest.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (loadedScope !== scope || access.state === "unavailable" || access.state === "loading")
      return;
    if (canUse) return;
    activeRequest.current?.abort();
    activeRequest.current = null;
    busyRef.current = false;
    setBusy(false);
    client.removeQueries({ queryKey: cacheKey, exact: true });
    savedRef.current = emptyPlan();
    setSaved(emptyPlan());
    if (open) closeRef.current();
  }, [access.state, cacheKey, canUse, client, loadedScope, open, scope]);

  function beginRequest() {
    const controller = new AbortController();
    busyRef.current = true;
    activeRequest.current = controller;
    setBusy(true);
    return controller;
  }
  function current(controller: AbortController) {
    return mounted.current && latestScope.current === scope && !controller.signal.aborted;
  }
  function finish(controller: AbortController) {
    if (current(controller)) {
      activeRequest.current = null;
      busyRef.current = false;
      setBusy(false);
    }
  }
  function deny() {
    client.removeQueries({ queryKey: cacheKey, exact: true });
    savedRef.current = emptyPlan();
    setSaved(emptyPlan());
    deniedRef.current?.();
    closeRef.current();
  }
  async function runCommit(pending: PendingPlan) {
    if (busyRef.current) return;
    persist({ ...savedRef.current, pending, checked: false, message: "importUncertain" });
    const controller = beginRequest();
    try {
      const receipt = await commitCatalogChangePlan(
        pending.planId,
        pending.body,
        controller.signal,
      );
      if (!current(controller)) return;
      persist({
        ...savedRef.current,
        pending: null,
        receipt,
        confirmedOwn: true,
        checked: false,
        message: "importSuccess",
      });
      void completeRef.current();
    } catch (error) {
      if (!current(controller)) return;
      if (error instanceof RequestError && [401, 403].includes(error.status)) deny();
      else if (
        error instanceof RequestError &&
        error.status === 410 &&
        error.code === "PLAN_EXPIRED"
      )
        persist({ ...savedRef.current, pending: null, stale: true, message: "importExpired" });
      else if (error instanceof RequestError && error.status === 409 && error.code === "PLAN_STALE")
        persist({ ...savedRef.current, pending: null, stale: true, message: "importStale" });
      else if (
        error instanceof RequestError &&
        ((error.status === 409 && error.code === "PLAN_INVALID") || error.status === 422)
      )
        persist({ ...savedRef.current, pending: null, stale: true, message: "importInvalidPlan" });
      else if (
        error instanceof RequestError &&
        error.status === 409 &&
        error.code === "PLAN_ALREADY_COMMITTED"
      )
        persist({
          ...savedRef.current,
          pending: null,
          stale: true,
          message: "importOtherOperation",
        });
      else if (
        error instanceof RequestError &&
        error.status === 409 &&
        error.code === "OPERATION_CONFLICT"
      )
        persist({
          ...savedRef.current,
          pending: null,
          stale: true,
          message: "importOperationConflict",
        });
      else persist({ ...savedRef.current, pending, checked: false, message: "importUncertain" });
    } finally {
      finish(controller);
    }
  }
  async function readPage(page: number, checkPending = false) {
    const state = savedRef.current;
    if (busyRef.current || !state.plan) return;
    const controller = beginRequest();
    try {
      const plan = await getCatalogChangePlan(state.plan.id, page, controller.signal);
      if (!current(controller)) return;
      const pending = state.pending;
      if (plan.status === "committed" && plan.commit_result) {
        const same = Boolean(
          (pending && plan.commit_result.operation_id === pending.body.operation_id) ||
          (state.confirmedOwn && state.receipt?.operation_id === plan.commit_result.operation_id),
        );
        persist({
          ...state,
          plan,
          pending: null,
          receipt: plan.commit_result,
          confirmedOwn: same,
          checked: false,
          message: same ? "importSuccess" : "importOtherOperation",
        });
        if (same && pending) void completeRef.current();
      } else {
        persist({
          ...state,
          plan,
          checked: Boolean(pending && checkPending),
          message: pending && checkPending ? "importStatusPending" : null,
        });
      }
    } catch (error) {
      if (!current(controller)) return;
      if (error instanceof RequestError && [401, 403].includes(error.status)) deny();
      else
        persist({
          ...state,
          checked: false,
          message: state.pending ? "importUncertain" : "importFailed",
        });
    } finally {
      finish(controller);
    }
  }
  return {
    access,
    canUse,
    scope,
    loadedScope,
    saved,
    savedRef,
    busy,
    busyRef,
    persist,
    beginRequest,
    current,
    finish,
    deny,
    runCommit,
    readPage,
  };
}
