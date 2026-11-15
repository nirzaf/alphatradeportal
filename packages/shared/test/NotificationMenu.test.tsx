import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import NotificationMenu from "../src/components/common/NotificationMenu";
import { notificationMenuId } from "../src/api/notification-menu";
import { RequestError } from "../src/api/client";
import QueryProvider, { createAppQueryClient } from "../src/query/QueryProvider";
import { queryKeys } from "../src/query/keys";
import { LanguageProvider as BaseLanguageProvider } from "../src/i18n";
import type { NotificationItem, NotificationListResponse, User } from "../src/types";

const api = vi.hoisted(() => ({ getNotificationPage: vi.fn(), markNotificationsRead: vi.fn() }));
vi.mock("../src/api/notifications", () => api);

function TestProvider({ children, client }: { children: ReactNode; client?: QueryClient }) {
  return (
    <BaseLanguageProvider fixedLanguage="en">
      {client ? (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ) : (
        <QueryProvider>{children}</QueryProvider>
      )}
    </BaseLanguageProvider>
  );
}

const user: User = {
  id: 21,
  email: "buyer@example.test",
  name: "Trade Buyer",
  business_name: "Buyer Co",
  contact_name: "Buyer",
  phone: "+94770000000",
  phone_verified: true,
  email_verified: true,
  district: "Colombo",
  business_type: "Wholesale",
  role: "buyer",
  status: "active",
  language_preference: "en",
};

function notification(overrides: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id: 501,
    type: "order_status",
    title: "Order AT-0000000007 updated",
    body: "Order status changed.",
    title_key: null,
    body_key: null,
    variables: null,
    entity_type: "order",
    entity_id: "AT-0000000007",
    read: false,
    readAt: null,
    target: null,
    created_at: "2026-10-21T07:00:00Z",
    ...overrides,
  };
}
function page(
  items: NotificationItem[],
  overrides: Partial<NotificationListResponse> = {},
): NotificationListResponse {
  return {
    notifications: items,
    unreadCount: items.filter((item) => !item.read).length,
    totalCount: items.length,
    nextPage: null,
    nextCursor: null,
    asOfUtc: "2026-10-21T07:01:00Z",
    ...overrides,
  };
}
function renderMenu(onNavigate = vi.fn(), onClose = vi.fn(), client?: QueryClient) {
  render(
    <TestProvider client={client}>
      <NotificationMenu user={user} onClose={onClose} onNavigate={onNavigate} />
    </TestProvider>,
  );
  return { onNavigate, onClose };
}

describe("NotificationMenu", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    api.getNotificationPage.mockReset().mockResolvedValue(page([]));
    api.markNotificationsRead
      .mockReset()
      .mockResolvedValue({ acknowledged: [], unavailable: [], unreadCount: 0 });
  });

  it("uses a stable user-scoped region id", () => {
    expect(notificationMenuId(42)).toBe("notification-menu-42");
  });

  it("navigates to the exact target immediately while receipt persistence is pending", async () => {
    api.getNotificationPage.mockResolvedValue(page([notification()]));
    let finishReceipt!: (value: {
      acknowledged: number[];
      unavailable: number[];
      unreadCount: number;
    }) => void;
    api.markNotificationsRead.mockReturnValue(
      new Promise((resolve) => {
        finishReceipt = resolve;
      }),
    );
    const { onNavigate } = renderMenu();

    fireEvent.click(await screen.findByRole("link", { name: /open target/i }));
    expect(onNavigate).toHaveBeenCalledWith({ kind: "order", orderNumber: "AT-0000000007" });
    expect(api.markNotificationsRead).toHaveBeenCalledWith([501]);
    await act(async () => finishReceipt({ acknowledged: [501], unavailable: [], unreadCount: 0 }));
  });

  it("marks only the deliberately viewed notification and leaves passive opening alone", async () => {
    const serverItems = [notification(), notification({ id: 502, title: "Another update" })];
    api.getNotificationPage.mockImplementation(() =>
      Promise.resolve(
        page(serverItems, { unreadCount: serverItems.filter((item) => !item.read).length }),
      ),
    );
    api.markNotificationsRead.mockImplementation(async () => {
      serverItems[0].read = true;
      serverItems[0].readAt = "2026-11-01T00:00:00Z";
      return { acknowledged: [501], unavailable: [], unreadCount: 1 };
    });
    renderMenu();

    await screen.findByText("Another update");
    expect(api.markNotificationsRead).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /view notification: order/i }));
    await waitFor(() => expect(api.markNotificationsRead).toHaveBeenCalledWith([501]));
    expect(await screen.findByText("Notifications (1)")).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: /view notification: order/i })
        .getAttribute("aria-disabled"),
    ).toBe("true");
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getAllByRole("link", { name: /open target/i })[0]);
    });
  });

  it("restores focus after viewing when the initial focus frame has not run", async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    const serverItem = notification();
    api.getNotificationPage.mockImplementation(() =>
      Promise.resolve(page([serverItem], { unreadCount: serverItem.read ? 0 : 1 })),
    );
    api.markNotificationsRead.mockImplementation(async (ids: number[]) => {
      serverItem.read = true;
      serverItem.readAt = "2026-11-01T00:00:00Z";
      return { acknowledged: ids, unavailable: [], unreadCount: 0 };
    });
    renderMenu();

    await screen.findByText("Order AT-0000000007 updated");
    expect(frames).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /view notification: order/i }));

    await waitFor(() => expect(api.markNotificationsRead).toHaveBeenCalledWith([501]));
    expect(await screen.findByText("Notifications (0)")).toBeTruthy();
    await waitFor(() => expect(frames.length).toBeGreaterThan(1));
    act(() => frames.at(-1)?.(0));
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole("link", { name: /open target/i }));
    });
  });

  it("reconciles a successful receipt with a fresh server read", async () => {
    const serverItem = notification();
    api.getNotificationPage.mockImplementation((_limit, _options) =>
      Promise.resolve(page([serverItem], { unreadCount: serverItem.read ? 0 : 1 })),
    );
    api.markNotificationsRead.mockImplementation(async (ids: number[]) => {
      serverItem.read = true;
      return { acknowledged: ids, unavailable: [], unreadCount: 0 };
    });
    renderMenu();

    await screen.findByText("Order AT-0000000007 updated");
    fireEvent.click(screen.getByRole("button", { name: /view notification: order/i }));

    await waitFor(() => expect(api.getNotificationPage).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Notifications (0)")).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: /view notification: order/i })
        .getAttribute("aria-disabled"),
    ).toBe("true");
  });

  it("loads the remaining unread item when a full page is marked read", async () => {
    const firstPage = Array.from({ length: 20 }, (_, index) =>
      notification({ id: 600 + index, title: `Update ${index + 1}` }),
    );
    const olderItem = notification({ id: 700, title: "Older unread update" });
    const serverItems = [...firstPage, olderItem];
    api.getNotificationPage.mockImplementation((_limit, options) => {
      const visible = options?.unreadOnly ? serverItems.filter((item) => !item.read) : serverItems;
      return Promise.resolve(
        page(visible.slice(0, 20), {
          unreadCount: serverItems.filter((item) => !item.read).length,
          totalCount: visible.length,
          nextCursor: visible.length > 20 ? "older" : null,
        }),
      );
    });
    api.markNotificationsRead.mockImplementation(async (ids: number[]) => {
      for (const item of serverItems) if (ids.includes(item.id)) item.read = true;
      return { acknowledged: ids, unavailable: [], unreadCount: 1 };
    });
    renderMenu();

    fireEvent.click(await screen.findByRole("tab", { name: /unread/i }));
    await screen.findByText("Update 20");
    fireEvent.click(screen.getByRole("button", { name: /mark displayed as read/i }));

    expect(await screen.findByText("Older unread update")).toBeTruthy();
    expect(await screen.findByText("Notifications (1)")).toBeTruthy();
    expect(api.markNotificationsRead).toHaveBeenCalledWith(firstPage.map((item) => item.id));
  });

  it("offers an accurate refresh when unread count exceeds the loaded page", async () => {
    api.getNotificationPage.mockResolvedValue(page([], { unreadCount: 1 }));
    renderMenu();

    fireEvent.click(await screen.findByRole("tab", { name: /unread/i }));
    expect(await screen.findByText("More unread notifications may be available.")).toBeTruthy();
    const refresh = await screen.findByRole("button", { name: "Try again" });
    await waitFor(() => expect(refresh.disabled).toBe(false));
    fireEvent.click(refresh);

    await waitFor(() => expect(api.getNotificationPage).toHaveBeenCalledTimes(3));
  });

  it("keeps partial or unavailable receipts unread and retryable", async () => {
    const serverItems = [notification(), notification({ id: 502, title: "Another update" })];
    api.getNotificationPage.mockImplementation(() =>
      Promise.resolve(
        page(serverItems, { unreadCount: serverItems.filter((item) => !item.read).length }),
      ),
    );
    api.markNotificationsRead.mockImplementation(async () => {
      serverItems[0].read = true;
      serverItems[0].readAt = "2026-11-01T00:00:00Z";
      return { acknowledged: [501], unavailable: [502], unreadCount: 1 };
    });
    renderMenu();

    await screen.findByText("Another update");
    fireEvent.click(screen.getByRole("button", { name: /mark displayed as read/i }));
    await waitFor(() => expect(api.markNotificationsRead).toHaveBeenCalledWith([501, 502]));
    expect(
      screen
        .getByRole("button", { name: "View notification: Order AT-0000000007 updated" })
        .getAttribute("aria-disabled"),
    ).toBe("true");
    expect(screen.getByRole("button", { name: "Could not save read status. Retry." })).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "View notification: Another update" })
        .getAttribute("aria-disabled"),
    ).toBeNull();
    expect(await screen.findByText("Notifications (1)")).toBeTruthy();
  });

  it.each([401, 403])(
    "does not offer repeated retries after HTTP %i receipt denial",
    async (status) => {
      api.getNotificationPage.mockResolvedValue(page([notification()]));
      api.markNotificationsRead.mockRejectedValueOnce(new RequestError("denied", status));
      renderMenu();

      await screen.findByText("Order AT-0000000007 updated");
      fireEvent.click(screen.getByRole("button", { name: /mark as read/i }));
      await waitFor(() => expect(api.markNotificationsRead).toHaveBeenCalledTimes(1));
      expect(
        screen.queryByRole("button", { name: "Could not save read status. Retry." }),
      ).toBeNull();
      if (status === 403)
        expect(await screen.findByText("Target unavailable or access denied.")).toBeTruthy();
    },
  );

  it("[NAV-NOTIFY-003 NAV-NOTIFY-004] preserves failed receipts across real close/remount, isolates owners, and retries", async () => {
    const serverItem = notification();
    api.getNotificationPage.mockImplementation(() =>
      Promise.resolve(page([serverItem], { unreadCount: serverItem.read ? 0 : 1 })),
    );
    let failReceipt!: (cause: Error) => void;
    api.markNotificationsRead
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            failReceipt = reject;
          }),
      )
      .mockImplementationOnce(async (ids: number[]) => {
        serverItem.read = true;
        serverItem.readAt = "2026-11-01T00:00:00Z";
        return { acknowledged: ids, unavailable: [], unreadCount: 0 };
      });
    const onNavigate = vi.fn();
    const nextUser = { ...user, id: user.id + 1, email: "next@example.test" };
    function RemountingMenu() {
      const [activeUser, setActiveUser] = useState(user);
      const [open, setOpen] = useState(true);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open notifications
          </button>
          <button
            type="button"
            onClick={() => setActiveUser((current) => (current.id === user.id ? nextUser : user))}
          >
            Switch account
          </button>
          {open && (
            <NotificationMenu
              user={activeUser}
              onClose={() => setOpen(false)}
              onNavigate={onNavigate}
            />
          )}
        </>
      );
    }
    render(
      <TestProvider>
        <RemountingMenu />
      </TestProvider>,
    );

    fireEvent.click(await screen.findByRole("link", { name: /open target/i }));
    expect(onNavigate).toHaveBeenCalledWith({ kind: "order", orderNumber: "AT-0000000007" });
    await waitFor(() => expect(screen.queryByRole("region")).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Open notifications" }));
    await screen.findByText("Order AT-0000000007 updated");
    expect(screen.queryByRole("button", { name: "Could not save read status. Retry." })).toBeNull();
    await act(async () => failReceipt(new Error("offline")));
    expect(
      await screen.findByRole("button", { name: "Could not save read status. Retry." }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Switch account" }));
    fireEvent.click(screen.getByRole("button", { name: "Open notifications" }));
    await screen.findByText("Order AT-0000000007 updated");
    expect(screen.queryByRole("button", { name: "Could not save read status. Retry." })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Switch account" }));
    fireEvent.click(screen.getByRole("button", { name: "Open notifications" }));
    expect(
      await screen.findByRole("button", { name: "Could not save read status. Retry." }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Could not save read status. Retry." }));
    await waitFor(() => expect(api.markNotificationsRead).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Notifications (0)")).toBeTruthy();
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it("keeps informational notifications safe and does not close the panel", async () => {
    api.getNotificationPage.mockResolvedValue(
      page([notification({ entity_type: null, entity_id: null, target: null })]),
    );
    const { onNavigate, onClose } = renderMenu();
    expect(await screen.findByText("This notification is informational.")).toBeTruthy();
    expect(onNavigate).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("requests Unread from the server and batches only displayed unread ids", async () => {
    api.getNotificationPage.mockImplementation((_limit, _options) =>
      Promise.resolve(
        page(
          [
            notification({ id: 1 }),
            notification({ id: 2, read: true, readAt: "2026-10-20T07:00:00Z" }),
            notification({ id: 3 }),
          ],
          { unreadCount: 8, totalCount: 20, nextCursor: "cursor-1" },
        ),
      ),
    );
    const { onNavigate } = renderMenu();
    await screen.findAllByText("Order AT-0000000007 updated");

    fireEvent.click(screen.getAllByRole("tab")[1]);
    await waitFor(() =>
      expect(api.getNotificationPage).toHaveBeenLastCalledWith(
        20,
        { unreadOnly: true },
        expect.any(AbortSignal),
      ),
    );
    expect(await screen.findByText("Notifications (8)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /mark displayed as read/i }));
    expect(api.markNotificationsRead).toHaveBeenCalledWith([1, 3]);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("keeps an initial load failure actionable and retries it", async () => {
    api.getNotificationPage
      .mockRejectedValueOnce(new RequestError("offline", 503, null, null, "notif-451"))
      .mockResolvedValueOnce(page([]));
    renderMenu();
    expect(await screen.findByText("Reference: notif-451")).toBeTruthy();
    expect(screen.queryByText("Notifications (0)")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /try again/i }));
    expect(await screen.findByText("Notifications (0)")).toBeTruthy();
    expect(await screen.findByText("All caught up")).toBeTruthy();
  });

  it("labels stale notifications and shows a failed refresh reference", async () => {
    const client = createAppQueryClient();
    client.setQueryData(queryKeys.notifications(user.id, 20), page([notification()]), {
      updatedAt: Date.now() - 6_000,
    });
    api.getNotificationPage.mockRejectedValue(
      new RequestError("offline", 503, null, null, "notif-452"),
    );

    renderMenu(vi.fn(), vi.fn(), client);

    expect(await screen.findByText(/Showing the last loaded results/)).toBeTruthy();
    expect(screen.getByText("Reference: notif-452")).toBeTruthy();
    expect(screen.getByText("Order AT-0000000007 updated")).toBeTruthy();
  });

  it("opens older cursor pages and returns to the latest page", async () => {
    api.getNotificationPage
      .mockResolvedValueOnce(page([notification()], { nextCursor: "cursor-1" }))
      .mockResolvedValueOnce(page([notification({ id: 500, title: "Older notification" })]));
    renderMenu();
    await screen.findByText("Order AT-0000000007 updated");
    fireEvent.click(screen.getByRole("button", { name: /older notifications/i }));
    expect(await screen.findByText("Older notification")).toBeTruthy();
    expect(api.getNotificationPage).toHaveBeenLastCalledWith(
      20,
      { cursor: "cursor-1" },
      expect.any(AbortSignal),
    );
    fireEvent.click(screen.getByRole("button", { name: /back to latest/i }));
    expect((await screen.findAllByText("Order AT-0000000007 updated")).length).toBeGreaterThan(0);
  });

  it("resets owner-local navigation when the mounted principal changes", async () => {
    let finishReceipt!: (value: {
      acknowledged: number[];
      unavailable: number[];
      unreadCount: number;
    }) => void;
    api.getNotificationPage.mockImplementation((_limit, options) =>
      Promise.resolve(
        page([notification({ id: options?.cursor ? 500 : 501 })], {
          nextCursor: options?.cursor ? null : "cursor-1",
        }),
      ),
    );
    api.markNotificationsRead.mockReturnValue(
      new Promise((resolve) => {
        finishReceipt = resolve;
      }),
    );
    const nextUser = { ...user, id: user.id + 1, email: "next@example.test" };
    function OwnerSwitch() {
      const [activeUser, setActiveUser] = useState(user);
      return (
        <>
          <button type="button" onClick={() => setActiveUser(nextUser)}>
            Switch account
          </button>
          <NotificationMenu user={activeUser} onClose={vi.fn()} onNavigate={vi.fn()} />
        </>
      );
    }
    render(
      <TestProvider>
        <OwnerSwitch />
      </TestProvider>,
    );

    await screen.findByText("Order AT-0000000007 updated");
    fireEvent.click(screen.getByRole("tab", { name: /unread/i }));
    await waitFor(() =>
      expect(api.getNotificationPage).toHaveBeenLastCalledWith(
        20,
        { unreadOnly: true },
        expect.any(AbortSignal),
      ),
    );
    await screen.findByRole("button", { name: /older notifications/i });
    fireEvent.click(screen.getByRole("button", { name: /older notifications/i }));
    await waitFor(() =>
      expect(api.getNotificationPage).toHaveBeenLastCalledWith(
        20,
        { unreadOnly: true, cursor: "cursor-1" },
        expect.any(AbortSignal),
      ),
    );
    await screen.findByRole("button", { name: /mark displayed as read/i });
    fireEvent.click(screen.getByRole("button", { name: /mark displayed as read/i }));
    fireEvent.click(screen.getByRole("button", { name: "Switch account" }));

    await waitFor(() =>
      expect(api.getNotificationPage).toHaveBeenLastCalledWith(20, {}, expect.any(AbortSignal)),
    );
    expect(screen.getByRole("tab", { name: /all/i }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: /unread/i }).getAttribute("aria-selected")).toBe(
      "false",
    );
    await act(async () => finishReceipt({ acknowledged: [500], unavailable: [], unreadCount: 0 }));
    expect(screen.queryByText("Could not save read status. Retry.")).toBeNull();
  });
});
