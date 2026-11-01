import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { registerSessionQueryClient } from "./session-cache";

const queryClientDefaults = {
  queries: {
    staleTime: 10_000,
    gcTime: 5 * 60_000,
    retry: 1,
    refetchOnWindowFocus: false,
  },
  mutations: {
    retry: false,
  },
};

export function createAppQueryClient() {
  const queryClient = new QueryClient({ defaultOptions: queryClientDefaults });
  queryClient.setQueryDefaults(["notification-receipt-retries"], { gcTime: Infinity });
  return queryClient;
}

export default function QueryProvider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(createAppQueryClient);

  useEffect(() => registerSessionQueryClient(queryClient), [queryClient]);

  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}
