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

  it("marks a notification read through the shared client", async () => {
    await markNotificationRead(42);

    expect(request).toHaveBeenCalledWith("/notifications/42/read", { method: "PATCH" });
  });
});
