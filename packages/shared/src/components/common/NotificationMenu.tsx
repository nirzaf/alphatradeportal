import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Bell,
  BellOff,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  RefreshCw,
  X,
} from "lucide-react";
import type { NotificationItem, NotificationListResponse, User } from "../../types";
import { isTranslationKey, useLanguage } from "../../i18n";
import { RequestError } from "../../api/client";
import { markNotificationsRead } from "../../api/notifications";
import { setActiveNotificationIntent } from "../../auth/notification-intent";
import { notificationMenuId } from "../../api/notification-menu";
import { queryKeys } from "../../query/keys";
import {
  notificationDestinationHref,
  resolveNotificationAction,
  type NotificationSurface,
} from "../../api/notification-destinations";
import { useNotifications } from "../../hooks/useNotifications";
import { useNotificationText } from "../../i18n/notification-translations";

export type NotificationDestination =
  import("../../api/notification-destinations").NotificationDestination;

type Props = {
  user: User;
  onClose: () => void;
  onNavigate: (destination: NotificationDestination) => void;
  triggerRef?: RefObject<HTMLButtonElement | null>;
  surface?: NotificationSurface;
};

type InboxTab = "all" | "unread";

export default function NotificationMenu(props: Props) {
  return <NotificationMenuForOwner key={props.user.id} {...props} />;
}

function NotificationMenuForOwner({
  user,
  onClose,
  onNavigate,
  triggerRef,
  surface = user.role === "buyer" ? "buyer" : user.role === "super_admin" ? "super_admin" : "admin",
}: Props) {
  const { t, formatDateTime } = useLanguage();
  const notificationText = useNotificationText();
  const queryClient = useQueryClient();
  const menuRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const pendingRef = useRef<Set<string>>(new Set());
  const receiptFocusId = useRef<number | null>(null);
  const [tab, setTab] = useState<InboxTab>("all");
  const [cursor, setCursor] = useState<string | null>(null);
  const [cursorHistory, setCursorHistory] = useState<Array<string | null>>([]);
  const [pendingIds, setPendingIds] = useState<Set<number>>(() => new Set());
  const receiptRetryKey = queryKeys.notificationReceiptRetries(user.id);
  const receiptRetries = useQuery<number[]>({
    queryKey: receiptRetryKey,
    queryFn: async () => [],
    enabled: false,
    initialData: () => queryClient.getQueryData<number[]>(receiptRetryKey) ?? [],
  });
  const failedIds = useMemo(() => new Set(receiptRetries.data), [receiptRetries.data]);
  const [targetMessage, setTargetMessage] = useState<string | null>(null);
  const menuId = notificationMenuId(user.id);
  const headingId = `${menuId}-heading`;
  const unreadOnly = tab === "unread";
  const query = useNotifications(user.id, 20, { unreadOnly, cursor });
  const notifications = useMemo(() => query.data?.notifications ?? [], [query.data?.notifications]);
  const unreadCount = query.data?.unreadCount;
  const readFailureReference =
    query.error instanceof RequestError && query.error.requestId
      ? t("readFailureReference", { requestId: query.error.requestId })
      : null;

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  const closeAndRestoreFocus = useCallback(() => {
    triggerRef?.current?.focus();
    onCloseRef.current();
  }, [triggerRef]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      if (!menuRef.current?.contains(document.activeElement)) {
        menuRef.current?.querySelector<HTMLElement>("[data-notification-first-action]")?.focus();
      }
    });
    const outside = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (target && (menuRef.current?.contains(target) || triggerRef?.current?.contains(target)))
        return;
      onCloseRef.current();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeAndRestoreFocus();
      }
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("touchstart", outside);
    window.addEventListener("keydown", escape);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("touchstart", outside);
      window.removeEventListener("keydown", escape);
    };
  }, [closeAndRestoreFocus, triggerRef]);

  const setInboxTab = (next: InboxTab) => {
    setTab(next);
    setCursor(null);
    setCursorHistory([]);
    setTargetMessage(null);
  };

  function saveFailedIds(ids: number[]) {
    const boundedIds = [...new Set(ids)].slice(-100);
    queryClient.setQueryData(receiptRetryKey, boundedIds);
  }

  const localizedText = (notification: NotificationItem, field: "title" | "body") => {
    const key = field === "title" ? notification.title_key : notification.body_key;
    const fallback = field === "title" ? notification.title : (notification.body ?? "");
    if (!key || !isTranslationKey(key)) return fallback;
    const vars = notification.variables
      ? Object.fromEntries(
          Object.entries(notification.variables).map(([name, value]) => [name, value ?? ""]),
        )
      : undefined;
    const translated = t(key, vars);
    return translated && translated !== key ? translated : fallback;
  };

  const safeDate = (value: string) => {
    if (!value || !Number.isFinite(Date.parse(value))) return notificationText("dateUnavailable");
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "local time";
      return `${formatDateTime(value)} (${timezone})`;
    } catch {
      return notificationText("dateUnavailable");
    }
  };

  async function acknowledge(ids: number[], focusNotificationId?: number) {
    const uniqueIds = [...new Set(ids)].filter((id) => Number.isSafeInteger(id) && id > 0);
    const ownerId = user.id;
    const eligible = uniqueIds.filter((id) => !pendingRef.current.has(`${ownerId}:${id}`));
    if (!eligible.length) return;
    const focusedRow = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(
      "[data-notification-id]",
    );
    const focusedId = focusNotificationId ?? Number(focusedRow?.dataset.notificationId);
    if (Number.isSafeInteger(focusedId) && eligible.includes(focusedId))
      receiptFocusId.current = focusedId;
    eligible.forEach((id) => pendingRef.current.add(`${ownerId}:${id}`));
    setPendingIds((current) => new Set([...current, ...eligible]));
    try {
      const receipt = await markNotificationsRead(eligible);
      await queryClient.cancelQueries({ queryKey: ["notifications", ownerId] });
      const acknowledged = new Set(receipt.acknowledged.filter((id) => eligible.includes(id)));
      const unresolved = eligible.filter((id) => !acknowledged.has(id));
      const previousFailures = queryClient.getQueryData<number[]>(receiptRetryKey) ?? [];
      saveFailedIds([...previousFailures.filter((id) => !eligible.includes(id)), ...unresolved]);
      for (const [queryKey, current] of queryClient.getQueriesData<NotificationListResponse>({
        queryKey: ["notifications", ownerId],
      })) {
        if (!current) continue;
        const unreadOnly =
          (queryKey[2] as { unreadOnly?: boolean } | undefined)?.unreadOnly === true;
        const newlyReadOnPage = current.notifications.filter(
          (item) => acknowledged.has(item.id) && !item.read,
        ).length;
        const notifications = unreadOnly
          ? current.notifications.filter((item) => !acknowledged.has(item.id))
          : current.notifications.map((item) =>
              acknowledged.has(item.id)
                ? { ...item, read: true, readAt: new Date().toISOString() }
                : item,
            );
        queryClient.setQueryData(queryKey, {
          ...current,
          notifications,
          unreadCount: receipt.unreadCount,
          ...(unreadOnly && current.totalCount !== null
            ? { totalCount: Math.max(0, current.totalCount - newlyReadOnPage) }
            : {}),
        });
      }
      await queryClient.invalidateQueries({
        queryKey: ["notifications", ownerId],
        refetchType: "active",
      });
    } catch (cause) {
      if (cause instanceof RequestError && cause.status === 401) return;
      const previousFailures = queryClient.getQueryData<number[]>(receiptRetryKey) ?? [];
      if (cause instanceof RequestError && cause.status === 403) {
        saveFailedIds(previousFailures.filter((id) => !eligible.includes(id)));
        setTargetMessage(notificationText("targetUnavailable"));
        return;
      }
      saveFailedIds([...previousFailures, ...eligible]);
    } finally {
      eligible.forEach((id) => pendingRef.current.delete(`${ownerId}:${id}`));
      setPendingIds((current) => new Set([...current].filter((id) => !eligible.includes(id))));
    }
  }

  useEffect(() => {
    const focusedId = receiptFocusId.current;
    const focusedNotification = notifications.find((item) => item.id === focusedId);
    if (focusedId === null || (focusedNotification && !focusedNotification.read)) return;
    receiptFocusId.current = null;
    window.requestAnimationFrame(() => {
      const nextAction = menuRef.current?.querySelector<HTMLElement>(
        "[data-notification-first-action]",
      );
      (nextAction ?? document.getElementById(`${menuId}-tab-${tab}`) ?? menuRef.current)?.focus();
    });
  }, [menuId, notifications, tab]);

  function activate(notification: NotificationItem) {
    const result = resolveNotificationAction(notification, {
      surface,
      role: user.role,
      userId: user.id,
    });
    if (result.kind === "action") {
      setActiveNotificationIntent(result.destination, surface, user);
      onNavigate(result.destination);
      void acknowledge([notification.id]);
      onCloseRef.current();
      return;
    }
    setTargetMessage(
      result.kind === "informational"
        ? notificationText("informational")
        : notificationText("targetUnavailable"),
    );
  }

  function showOlder() {
    if (!query.data?.nextCursor) return;
    setCursorHistory((history) => [...history, cursor]);
    setCursor(query.data.nextCursor);
  }

  function showPrevious() {
    setCursorHistory((history) => {
      if (!history.length) return history;
      setCursor(history[history.length - 1]);
      return history.slice(0, -1);
    });
  }

  const displayedIds = useMemo(
    () => notifications.filter((item) => !item.read).map((item) => item.id),
    [notifications],
  );
  const canManageBusiness = user.role === "admin" || user.role === "super_admin";

  function renderNotification(notification: NotificationItem, index: number) {
    const action = resolveNotificationAction(notification, {
      surface,
      role: user.role,
      userId: user.id,
    });
    const title = localizedText(notification, "title") || t("notifications");
    const body = localizedText(notification, "body");
    const pending = pendingIds.has(notification.id);
    const failed = failedIds.has(notification.id);
    const date = safeDate(notification.created_at);
    return (
      <article
        key={notification.id}
        data-notification-id={notification.id}
        className={`mx-2 my-1 rounded-xl border p-3 ${notification.read ? "border-transparent bg-white" : "border-brand/15 bg-brand/5"}`}
      >
        <div className="flex items-start gap-3">
          <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600">
            <Bell size={16} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <button
              type="button"
              aria-disabled={notification.read || pending || undefined}
              aria-label={`${notificationText("viewNotification")}: ${title}`}
              data-notification-first-action={
                !notification.read && index === 0 ? "true" : undefined
              }
              onClick={() => {
                if (!notification.read && !pending)
                  void acknowledge([notification.id], notification.id);
              }}
              className="block min-h-11 w-full rounded-lg py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand aria-disabled:cursor-default"
            >
              <span className="flex items-start justify-between gap-2">
                <span
                  role="heading"
                  aria-level={4}
                  className="break-words text-sm font-bold text-slate-900"
                >
                  {title}
                </span>
                {!notification.read && <span className="sr-only">{t("unreadNotifications")}</span>}
                {!notification.read && (
                  <span className="mt-1 size-2 shrink-0 rounded-full bg-brand" aria-hidden="true" />
                )}
              </span>
              {body && (
                <span className="mt-1 block whitespace-pre-wrap break-words text-sm leading-5 text-slate-600">
                  {body}
                </span>
              )}
              {notification.bodyTruncated && (
                <span className="mt-1 block text-xs text-slate-600">
                  {notificationText("bodyTruncated")}
                </span>
              )}
              <span className="mt-2 flex items-center gap-1 text-xs text-slate-500">
                <Clock size={12} aria-hidden="true" />
                {date}
              </span>
              {!notification.read && (
                <span className="mt-1 inline-flex items-center gap-1 rounded-lg px-2 text-xs font-bold text-brand">
                  {pending
                    ? notificationText("receiptPending")
                    : notificationText("viewNotification")}
                  <ChevronRight size={14} aria-hidden="true" />
                </span>
              )}
            </button>
            {action.kind === "action" ? (
              <a
                href={notificationDestinationHref(action.destination, surface)}
                target={
                  surface === "super_admin" && action.destination.kind !== "feedback"
                    ? "_blank"
                    : undefined
                }
                rel={
                  surface === "super_admin" && action.destination.kind !== "feedback"
                    ? "noopener noreferrer"
                    : undefined
                }
                data-notification-first-action={
                  index === 0 && notification.read ? "true" : undefined
                }
                onClick={(event) => {
                  if (
                    event.button !== 0 ||
                    event.metaKey ||
                    event.ctrlKey ||
                    event.shiftKey ||
                    event.altKey
                  )
                    return;
                  event.preventDefault();
                  activate(notification);
                }}
                className="mt-2 inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm font-bold text-brand hover:bg-brand/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                {surface === "super_admin" && action.destination.kind !== "feedback"
                  ? notificationText("openAdmin")
                  : notificationText("openTarget")}{" "}
                <ChevronRight size={14} aria-hidden="true" />
              </a>
            ) : (
              <p className="mt-2 text-xs text-slate-600">
                {action.kind === "informational"
                  ? notificationText("informational")
                  : notificationText("targetUnavailable")}
              </p>
            )}
            {!notification.read && (
              <div className="mt-1 flex items-center gap-2">
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => void acknowledge([notification.id], notification.id)}
                  className="min-h-11 rounded-lg px-2 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  {pending ? notificationText("receiptPending") : t("markAsRead")}
                </button>
                {failed && (
                  <button
                    type="button"
                    onClick={() => void acknowledge([notification.id])}
                    className="min-h-11 rounded-lg px-2 text-xs font-bold text-red-700 underline"
                  >
                    {notificationText("receiptFailed")}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </article>
    );
  }

  return (
    <div
      ref={menuRef}
      id={menuId}
      role="region"
      aria-labelledby={headingId}
      tabIndex={-1}
      className="absolute right-2 top-[62px] z-50 flex max-h-[min(680px,calc(100dvh-76px))] w-[min(430px,calc(100vw-16px))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_25px_60px_-15px_rgba(15,23,42,0.22)] text-ink sm:right-6 sm:top-[68px]"
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null;
        if (next && !menuRef.current?.contains(next) && !triggerRef?.current?.contains(next))
          onCloseRef.current();
      }}
    >
      <header className="shrink-0 border-b border-slate-100 bg-slate-50/80 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand">
              <Bell size={17} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h3 id={headingId} className="font-display text-sm font-extrabold text-slate-900">
                {t("notifications")}
              </h3>
              <p className="text-xs text-slate-600" aria-live="polite">
                {unreadCount !== undefined && t("notificationsWithCount", { count: unreadCount })}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {displayedIds.length > 0 && (
              <button
                type="button"
                disabled={pendingIds.size > 0}
                onClick={() => void acknowledge(displayedIds)}
                className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                aria-label={notificationText("markDisplayedRead")}
              >
                <CheckCheck size={15} aria-hidden="true" />
                <span className="hidden sm:inline">{notificationText("markDisplayedRead")}</span>
              </button>
            )}
            <button
              type="button"
              className="grid size-11 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              aria-label={t("close")}
              onClick={closeAndRestoreFocus}
            >
              <X size={17} aria-hidden="true" />
            </button>
          </div>
        </div>
        <div
          role="tablist"
          aria-label={t("notifications")}
          className="mt-3 grid grid-cols-2 rounded-xl border border-slate-200 bg-slate-100 p-0.5"
        >
          {(["all", "unread"] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              id={`${menuId}-tab-${value}`}
              aria-selected={tab === value}
              aria-controls={`${menuId}-panel`}
              tabIndex={tab === value ? 0 : -1}
              onClick={() => setInboxTab(value)}
              onKeyDown={(event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                const next = value === "all" ? "unread" : "all";
                setInboxTab(next);
                window.requestAnimationFrame(() =>
                  document.getElementById(`${menuId}-tab-${next}`)?.focus(),
                );
              }}
              className={`min-h-11 rounded-lg px-3 text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${tab === value ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"}`}
            >
              {value === "all" ? t("allNotifications") : t("unreadNotifications")}
              {value === "unread" && unreadCount !== undefined && unreadCount > 0
                ? ` (${unreadCount})`
                : ""}
            </button>
          ))}
        </div>
      </header>

      <div
        id={`${menuId}-panel`}
        role="tabpanel"
        aria-labelledby={`${menuId}-tab-${tab}`}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1"
      >
        {targetMessage && (
          <p
            className="m-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
            role="status"
          >
            {targetMessage}
          </p>
        )}
        {query.data?.partialData && (
          <p
            className="mx-3 my-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900"
            role="status"
          >
            {notificationText("partialData")}
          </p>
        )}
        {query.isPending ? (
          <div className="p-5 text-sm text-slate-600" role="status">
            {t("loadingPortal")}
          </div>
        ) : query.isError && !query.data ? (
          <div
            className="m-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
            role="alert"
          >
            <p className="flex items-center gap-2">
              <AlertCircle size={16} />
              {notificationText("loadFailed")}
            </p>
            {readFailureReference && <p className="mt-1">{readFailureReference}</p>}
            <button
              type="button"
              onClick={() => void query.refetch()}
              className="mt-2 inline-flex min-h-11 items-center gap-2 rounded-lg px-3 font-bold underline"
            >
              <RefreshCw size={14} />
              {t("retry")}
            </button>
          </div>
        ) : (
          <>
            {query.isError && (
              <p
                className="mx-3 my-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900"
                role="status"
              >
                {notificationText("staleLoadFailed")}{" "}
                {readFailureReference && <span>{readFailureReference} </span>}
                <button
                  type="button"
                  onClick={() => void query.refetch()}
                  className="min-h-11 px-2 font-bold underline"
                >
                  {t("retry")}
                </button>
              </p>
            )}
            {query.isFetching && !query.isPending && (
              <p className="px-4 py-1 text-xs text-slate-500" role="status">
                {notificationText("refreshing")}
              </p>
            )}
            {notifications.length ? (
              notifications.map(renderNotification)
            ) : (
              <div className="flex min-h-40 flex-col items-center justify-center px-6 py-8 text-center">
                <span className="mb-3 grid size-12 place-items-center rounded-2xl bg-slate-100 text-slate-500">
                  <BellOff size={22} aria-hidden="true" />
                </span>
                <p className="text-sm font-bold text-slate-800">
                  {unreadOnly && unreadCount !== undefined && unreadCount > 0
                    ? notificationText("unreadElsewhere")
                    : tab === "unread"
                      ? t("noUnreadNotifications")
                      : t("allCaughtUp")}
                </p>
                <p className="mt-1 text-xs text-slate-600">
                  {notificationText("noItemsDescription")}
                </p>
                {unreadOnly && unreadCount !== undefined && unreadCount > 0 && (
                  <button
                    type="button"
                    disabled={query.isFetching}
                    onClick={() => void query.refetch()}
                    className="mt-2 min-h-11 rounded-lg px-3 text-sm font-bold text-brand underline disabled:opacity-60"
                  >
                    {t("retry")}
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>

      <footer className="shrink-0 border-t border-slate-100 bg-slate-50/80 p-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex gap-1">
            {cursorHistory.length > 0 && (
              <button
                type="button"
                onClick={showPrevious}
                className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-xs font-bold text-slate-700 hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              >
                <ChevronLeft size={14} />
                {notificationText("previous")}
              </button>
            )}
            {cursor && (
              <button
                type="button"
                onClick={() => {
                  setCursor(null);
                  setCursorHistory([]);
                }}
                className="min-h-11 rounded-lg px-2 text-xs font-bold text-slate-700 hover:bg-white"
              >
                {notificationText("backToLatest")}
              </button>
            )}
          </div>
          {query.data?.nextCursor && (
            <button
              type="button"
              onClick={showOlder}
              className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-xs font-bold text-brand hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
            >
              {notificationText("older")}
              <ChevronRight size={14} />
            </button>
          )}
        </div>
        {(user.role === "buyer" || canManageBusiness) && (
          <div className="mt-1 flex gap-2 border-t border-slate-200 pt-2">
            {user.role === "buyer" ? (
              <button
                type="button"
                onClick={() => {
                  onNavigate({ kind: "orders" });
                  onCloseRef.current();
                }}
                className="min-h-11 flex-1 rounded-lg bg-white px-3 text-xs font-bold text-slate-800"
              >
                {notificationText("ordersCollection")}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onNavigate({ kind: "buyers" });
                    onCloseRef.current();
                  }}
                  className="min-h-11 flex-1 rounded-lg bg-white px-3 text-xs font-bold text-slate-800"
                >
                  {notificationText("manageBuyers")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onNavigate({ kind: "orders" });
                    onCloseRef.current();
                  }}
                  className="min-h-11 flex-1 rounded-lg bg-white px-3 text-xs font-bold text-slate-800"
                >
                  {notificationText("ordersCollection")}
                </button>
              </>
            )}
          </div>
        )}
      </footer>
    </div>
  );
}
