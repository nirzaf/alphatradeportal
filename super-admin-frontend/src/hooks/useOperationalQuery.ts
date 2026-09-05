import { useMemo, useState, type SetStateAction } from "react";
import { useLocation, useNavigationType, useSearchParams } from "react-router-dom";

// Each panel owns a namespace; changing it must retain other panels' filters.
export function useOperationalQuery<T extends Record<string, string>>(prefix: string, defaults: T) {
  const [params, setParams] = useSearchParams();
  const serialized = JSON.stringify(
    Object.fromEntries(
      Object.entries(defaults).map(([key, fallback]) => [
        key,
        params.get(`${prefix}${key}`) ?? fallback,
      ]),
    ),
  );
  const values = useMemo(() => JSON.parse(serialized) as T, [serialized]);
  function update(updates: Partial<T>, replace = false) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(updates)) {
          if (value === undefined || value === "" || (key === "Page" && value === "1"))
            next.delete(`${prefix}${key}`);
          else next.set(`${prefix}${key}`, value);
        }
        return next;
      },
      { replace },
    );
  }
  return [values, update] as const;
}

export function queryPage(value: string): number {
  const parsed = Number(value);
  return /^\d+$/.test(value) && Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 1;
}

// Applied-value changes and history traversal reset drafts immediately. Unrelated
// PUSH/REPLACE updates retain edits, but advance the draft's navigation marker.
export function useQueryDraft<T>(applied: T) {
  const { key: locationKey } = useLocation();
  const navigationType = useNavigationType();
  const snapshot = JSON.stringify(applied);
  const [draft, setDraft] = useState<{
    snapshot: string;
    locationKey: string;
    navigationType: typeof navigationType;
    value: T;
  } | null>(null);
  const navigationChanged = Boolean(
    draft && (draft.locationKey !== locationKey || draft.navigationType !== navigationType),
  );
  const resetDraft = Boolean(
    draft && (draft.snapshot !== snapshot || (navigationChanged && navigationType === "POP")),
  );
  if (resetDraft) setDraft(null);
  else if (draft && navigationChanged) setDraft({ ...draft, locationKey, navigationType });
  const value = draft && !resetDraft ? draft.value : applied;
  function update(next: SetStateAction<T>) {
    setDraft((current) => {
      const previous = current?.snapshot === snapshot ? current.value : applied;
      return {
        snapshot,
        locationKey,
        navigationType,
        value: typeof next === "function" ? (next as (value: T) => T)(previous) : next,
      };
    });
  }
  return [value, update] as const;
}
