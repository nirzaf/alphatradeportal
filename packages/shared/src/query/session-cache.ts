import type { QueryClient } from "@tanstack/react-query";

let registeredQueryClient: QueryClient | null = null;
let resetPromise: Promise<void> | null = null;

/**
 * Registers the application's single QueryClient so non-React API failure
 * paths can enforce the same session boundary as AuthProvider.
 */
export function registerSessionQueryClient(queryClient: QueryClient): () => void {
  registeredQueryClient = queryClient;
  return () => {
    if (registeredQueryClient === queryClient) registeredQueryClient = null;
  };
}

/**
 * Cancels active queries before clearing their cache. Query functions that
 * consume TanStack's AbortSignal therefore stop before a different identity
 * can observe or overwrite the previous identity's server state.
 */
export async function resetSessionQueryCache(queryClient = registeredQueryClient): Promise<void> {
  if (!queryClient) return;
  if (resetPromise) return resetPromise;

  resetPromise = (async () => {
    try {
      await queryClient.cancelQueries();
    } finally {
      queryClient.clear();
    }
  })().finally(() => {
    resetPromise = null;
  });

  return resetPromise;
}
