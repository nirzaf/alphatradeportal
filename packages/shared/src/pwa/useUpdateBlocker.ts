import { useId, useLayoutEffect } from "react";
import { registerUpdateBlocker, type UpdateBlockerKind } from "./update-registry";

export function useUpdateBlocker(active: boolean, kind: UpdateBlockerKind, owner: string) {
  const id = useId();
  useLayoutEffect(() => {
    if (!active) return;
    return registerUpdateBlocker({ kind, owner }, id);
  }, [active, id, kind, owner]);
}
