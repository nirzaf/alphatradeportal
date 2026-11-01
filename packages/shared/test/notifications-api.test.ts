import { beforeEach, describe, expect, it, vi } from "vitest";

const { request } = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("../src/api/client", () => ({ request }));

import {
  getNotificationPage,
  getNotifications,
  markNotificationRead,
  markNotificationsRead,
} from "../src/api/notifications";

describe("notifications API", () => {
  beforeEach(() =>
    request.mockReset().mockResolvedValue({
      notifications: [],
      unreadCount: 0,
      totalCount: 0,
      nextPage: null,
      nextCursor: null,
      asOfUtc: "2026-10-21T00:00:00Z",
    }),
  );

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
          bodyTruncated: false,
          title_key: null,
          body_key: null,
          variables: null,
          entity_type: null,
          entity_id: null,
          read: false,
          readAt: null,
          target: null,
          created_at: "2026-08-31T00:00:00Z",
        },
      ],
      unreadCount: 0,
      totalCount: null,
      nextPage: null,
      nextCursor: null,
      asOfUtc: undefined,
      partialData: false,
    });
  });

  it("skips malformed row identities while preserving valid rows and the global unread count", async () => {
    request.mockResolvedValue({
      notifications: [
        { id: "bad", title: "Broken" },
        {
          id: 9,
          type: "update",
          title: null,
          body: null,
          entity_type: "future",
          entity_id: "x",
          read: false,
          created_at: "",
        },
      ],
      unreadCount: 11,
      totalCount: 20,
      nextCursor: null,
      asOfUtc: "2026-10-21T00:00:00Z",
    });
    const result = await getNotificationPage(20);
    expect(result.notifications).toHaveLength(1);
    expect(result.notifications[0]).toMatchObject({
      id: 9,
      title: "Notification",
      entity_type: "future",
    });
    expect(result.unreadCount).toBe(11);
    expect(result.partialData).toBe(true);
  });

  it("marks a notification read through the shared client", async () => {
    await markNotificationRead(42);

    expect(request).toHaveBeenCalledWith("/notifications/42/read", { method: "PATCH" });
  });

  it("sends one bounded, deduplicated batch acknowledgement", async () => {
    request.mockResolvedValue({ acknowledged: [7, 8], unavailable: [], unreadCount: 0 });
    await markNotificationsRead([7, 7, -2, 8, 1.5]);
    expect(request).toHaveBeenCalledWith("/notifications/read", {
      method: "PATCH",
      body: JSON.stringify({ ids: [7, 8] }),
    });
  });

  it("rejects malformed batch read receipts instead of updating local state", async () => {
    request.mockResolvedValue({ acknowledged: ["7"], unavailable: [], unreadCount: 0 });

    await expect(markNotificationsRead([7])).rejects.toThrow("Invalid notification read receipt");
  });
});
