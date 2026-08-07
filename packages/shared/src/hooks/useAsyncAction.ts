import { useCallback, useRef, useState } from "react";

export type AsyncActionStatus = "idle" | "pending" | "success" | "error";

export type AsyncActionState = {
  status: AsyncActionStatus;
  error: Error | null;
};

/**
 * A small dependency-free primitive for user-triggered async work.
 * It prevents duplicate runs and ignores completions from stale runs.
 */
export function useAsyncAction() {
  const [state, setState] = useState<AsyncActionState>({ status: "idle", error: null });
  const runningRef = useRef(false);
  const runIdRef = useRef(0);

  const run = useCallback(async <T,>(operation: () => Promise<T>): Promise<T | undefined> => {
    if (runningRef.current) return undefined;
    runningRef.current = true;
    const runId = ++runIdRef.current;
    setState({ status: "pending", error: null });
    try {
      const result = await operation();
      if (runId === runIdRef.current) setState({ status: "success", error: null });
      return result;
    } catch (cause) {
      const error = cause instanceof Error ? cause : new Error("Request failed");
      if (runId === runIdRef.current) setState({ status: "error", error });
      throw error;
    } finally {
      if (runId === runIdRef.current) runningRef.current = false;
    }
  }, []);

  const reset = useCallback(() => {
    runIdRef.current += 1;
    runningRef.current = false;
    setState({ status: "idle", error: null });
  }, []);

  return { ...state, isPending: state.status === "pending", run, reset };
}
