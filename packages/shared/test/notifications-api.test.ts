import { beforeEach, describe, expect, it, vi } from "vitest";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("../src/api/client", () => ({ request }));

import { getNotifications, markNotificationRead } from "../src/api/notifications";

describe("notifications API", () => {
  beforeEach(() => request.mockReset().mockResolvedValue({ notifications: [], unreadCount: 0 }));

  it("keeps the compatibility request shape when no signal is provided", async () => {
    await getNotifications(20);

    expect(request).toHaveBeenCalledWith("/notifications?limit=20");
  });

  it("forwards cancellation to notification reads", async () => {
    const signal = new AbortController().signal;

    await getNotifications(10, signal);

    expect(request).toHaveBeenCalledWith("/notifications?limit=10", { signal });
  });

  it("normalizes generated notification defaults for UI consumers", async () => {
    request.mockResolvedValue({
      notifications: [
        {
          id: 7,
          type: "image_enhancement_completed",
          title: "Enhancement complete",
          created_at: "2026-08-31T00:00:00Z",
        },
      ],
    });

    await expect(getNotifications()).resolves.toEqual({
      notifications: [
        {
          id: 7,
          type: "image_enhancement_completed",
          title: "Enhancement complete",
          body: null,
          title_key: null,
          body_key: null,
          variables: null,
          entity_type: null,
          entity_id: null,
          read: false,
          created_at: "2026-08-31T00:00:00Z",
        },
      ],
      unreadCount: 0,
      totalCount: null,
      nextPage: null,
    });
  });

  it("marks a notification read through the shared client", async () => {
    await markNotificationRead(42);

    expect(request).toHaveBeenCalledWith("/notifications/42/read", { method: "PATCH" });
  });
});
