import { useQuery } from "@tanstack/react-query";
import { queryKeys } from "@alphatrade/shared";
import * as api from "@/api/superAdmin";

export function useSuperAdminUsers(filters: api.UserFilters, enabled = true) {
  const queryFilters = {
    page: filters.page ?? 1,
    search: filters.search ?? "",
    role: filters.role ?? "",
    status: filters.status ?? "",
  };
  return useQuery({
    queryKey: queryKeys.superAdminUsers(queryFilters),
    enabled,
    staleTime: 5_000,
    retry: 0,
    queryFn: ({ signal }) => api.users(queryFilters, { signal }),
  });
}

export function useSuperAdminOrders(
  filters: { page?: number; search?: string; decision?: string },
  enabled = true,
) {
  const queryFilters = {
    page: filters.page ?? 1,
    search: filters.search ?? "",
    decision: filters.decision ?? "",
  };
  return useQuery({
    queryKey: queryKeys.superAdminOrders(queryFilters),
    enabled,
    staleTime: 5_000,
    retry: 0,
    queryFn: ({ signal }) => api.orders(queryFilters, { signal }),
  });
}

export function useSuperAdminAudit(filters: api.AuditFilters, enabled = true) {
  const queryFilters = {
    page: filters.page ?? 1,
    source: filters.source ?? "",
    event_type: filters.event_type ?? "",
    actor: filters.actor ?? "",
    target: filters.target ?? "",
    date_from: filters.date_from ?? "",
    date_to: filters.date_to ?? "",
  };
  return useQuery({
    queryKey: queryKeys.superAdminAudit(queryFilters),
    enabled,
    staleTime: 5_000,
    retry: 0,
    queryFn: ({ signal }) => api.audit(queryFilters, { signal }),
  });
}

export function useSuperAdminSettings(enabled = true) {
  return useQuery({
    queryKey: queryKeys.superAdminSettings(),
    enabled,
    staleTime: 10_000,
    retry: 0,
    queryFn: ({ signal }) => api.settings({ signal }),
  });
}

export function useSuperAdminHealth(enabled = true) {
  return useQuery({
    queryKey: queryKeys.superAdminHealth(),
    enabled,
    staleTime: 5_000,
    retry: 0,
    queryFn: ({ signal }) => api.health({ signal }),
  });
}

export function useSuperAdminCockpit(
  filters: { date_from?: string; date_to?: string; month?: string },
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.superAdminCockpit(filters),
    enabled,
    staleTime: 10_000,
    retry: 0,
    queryFn: ({ signal }) => api.cockpitSummary(filters, { signal }),
  });
}

export function useSuperAdminImageUsage(
  filters: { date_from: string; date_to: string },
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.superAdminImageUsage(filters),
    enabled,
    staleTime: 30_000,
    retry: 0,
    queryFn: ({ signal }) => api.imageEnhancementUsage(filters, { signal }),
  });
}

export function useSuperAdminImageAudit(
  filters: { page: number; limit: number; search: string; model: string; status: string },
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.superAdminImageAudit(filters),
    enabled,
    staleTime: 5_000,
    retry: 0,
    queryFn: ({ signal }) => api.imageEnhancementAudit(filters, { signal }),
  });
}

export function useSuperAdminCommunicationUsage(
  filters: { date_from?: string; date_to?: string; month?: string },
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.superAdminCommunicationUsage(filters),
    enabled,
    staleTime: 30_000,
    retry: 0,
    queryFn: ({ signal }) => api.communicationUsage(filters, { signal }),
  });
}

export function useSuperAdminMailTransactions(
  filters: {
    page: number;
    limit: number;
    event_type: string;
    search: string;
    date_from: string;
    date_to: string;
  },
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.superAdminMailTransactions(filters),
    enabled,
    staleTime: 5_000,
    retry: 0,
    queryFn: ({ signal }) => api.mailTransactions(filters, { signal }),
  });
}

export function useSuperAdminDatabaseEntities(enabled = true) {
  return useQuery({
    queryKey: queryKeys.superAdminDatabaseEntities(),
    enabled,
    staleTime: 60_000,
    retry: 0,
    queryFn: ({ signal }) => api.databaseEntities({ signal }),
  });
}

export function useSuperAdminDatabaseRecords(
  entity: string,
  filters: Record<string, string | number>,
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.superAdminDatabaseRecords(entity, filters),
    enabled: enabled && Boolean(entity),
    staleTime: 5_000,
    retry: 0,
    queryFn: ({ signal }) => api.databaseRecords(entity, filters, { signal }),
  });
}

export function useSuperAdminLogSources(enabled = true) {
  return useQuery({
    queryKey: queryKeys.superAdminLogSources(),
    enabled,
    staleTime: 60_000,
    retry: 0,
    queryFn: ({ signal }) => api.logSources({ signal }),
  });
}

export function useSuperAdminLogs(
  filters: Record<string, string | number | undefined>,
  enabled = true,
) {
  return useQuery({
    queryKey: queryKeys.superAdminLogs(filters),
    enabled,
    staleTime: 2_000,
    retry: 0,
    queryFn: ({ signal }) => api.logs(filters, { signal }),
  });
}

export function useSuperAdminLogTrace(correlationId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.superAdminLogTrace(correlationId),
    enabled: enabled && Boolean(correlationId),
    staleTime: 30_000,
    retry: 0,
    queryFn: ({ signal }) => api.logTrace(correlationId, { signal }),
  });
}

export function useSuperAdminRecoverySummary(enabled = true) {
  return useQuery({
    queryKey: queryKeys.superAdminRecoverySummary(),
    enabled,
    staleTime: 5_000,
    retry: 0,
    queryFn: ({ signal }) => api.recoverySummary({ signal }),
  });
}

export function useSuperAdminRecoveryPoints(enabled = true) {
  return useQuery({
    queryKey: queryKeys.superAdminRecoveryPoints(),
    enabled,
    staleTime: 10_000,
    retry: 0,
    queryFn: ({ signal }) => api.recoveryPoints({ signal }),
  });
}

export function useSuperAdminRecoveryJobs(enabled = true) {
  return useQuery<{ items: api.RecoveryJob[]; totalCount: number }, Error>({
    queryKey: queryKeys.superAdminRecoveryJobs(),
    enabled,
    staleTime: 2_000,
    retry: 0,
    refetchInterval: (query) =>
      query.state.data?.items.some((job) =>
        ["requested", "running", "staging", "validating"].includes(job.state),
      )
        ? 10_000
        : false,
    queryFn: ({ signal }) => api.recoveryJobs({ signal }),
  });
}

export function useSuperAdminFeedback(
  filters: api.FeedbackFilters & { page: number },
  enabled = true,
) {
  return useQuery<api.FeedbackPage, Error>({
    queryKey: queryKeys.superAdminFeedback(filters),
    enabled,
    staleTime: 5_000,
    retry: 0,
    placeholderData: (previousData) => previousData,
    queryFn: ({ signal }) => api.feedback(filters, { signal }),
  });
}

export function useSuperAdminFeedbackDetail(feedbackId: number | null, enabled = true) {
  return useQuery({
    queryKey: queryKeys.superAdminFeedbackDetail(feedbackId ?? 0),
    enabled: enabled && feedbackId !== null,
    staleTime: 10_000,
    retry: 0,
    queryFn: ({ signal }) => api.feedbackDetail(feedbackId as number, { signal }),
  });
}
