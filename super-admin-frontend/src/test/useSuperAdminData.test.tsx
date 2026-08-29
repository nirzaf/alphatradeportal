import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const superAdminApi = vi.hoisted(() => ({
  users: vi.fn(),
  feedback: vi.fn(),
  recoveryJobs: vi.fn(),
}));

vi.mock("@/api/superAdmin", () => superAdminApi);

import {
  useSuperAdminFeedback,
  useSuperAdminRecoveryJobs,
  useSuperAdminUsers,
} from "@/hooks/useSuperAdminData";
import type { FeedbackFilters } from "@/api/superAdmin";
import { createQueryWrapper } from "../../../packages/shared/test/queryTestUtils";

describe("useSuperAdminData", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("normalizes user filters and forwards the query cancellation signal", async () => {
    superAdminApi.users.mockResolvedValue({ items: [], page: 2, limit: 25, totalCount: 0 });
    const filters = { page: 2, search: "buyer", role: "buyer", status: "active" };
    const { result } = renderHook(() => useSuperAdminUsers(filters), {
      wrapper: createQueryWrapper(),
    });

    await waitFor(() => expect(result.current.data?.totalCount).toBe(0));
    expect(superAdminApi.users).toHaveBeenCalledWith(filters, {
      signal: expect.any(AbortSignal),
    });
  });

  it("keeps feedback filters in the query key and supports disabled views", async () => {
    superAdminApi.feedback.mockResolvedValue({
      items: [],
      page: 1,
      limit: 25,
      totalCount: 0,
      nextPage: null,
    });
    const filters: FeedbackFilters & { page: number } = { page: 1, search: "" };
    const { result } = renderHook(() => useSuperAdminFeedback(filters), {
      wrapper: createQueryWrapper(),
    });

    await waitFor(() => expect(result.current.data?.items).toEqual([]));
    expect(superAdminApi.feedback).toHaveBeenCalledWith(filters, {
      signal: expect.any(AbortSignal),
    });

    const disabled = renderHook(() => useSuperAdminFeedback(filters, false), {
      wrapper: createQueryWrapper(),
    });
    expect(disabled.result.current.fetchStatus).toBe("idle");
  });

  it("polls active recovery jobs through the shared query boundary", async () => {
    superAdminApi.recoveryJobs.mockResolvedValue({
      items: [{ jobId: "job-1", operation: "verify_backups", state: "running" }],
      totalCount: 1,
    });
    const { result } = renderHook(() => useSuperAdminRecoveryJobs(), {
      wrapper: createQueryWrapper(),
    });

    await waitFor(() => expect(result.current.data?.items).toHaveLength(1));
    expect(superAdminApi.recoveryJobs).toHaveBeenCalledWith({
      signal: expect.any(AbortSignal),
    });
  });
});
