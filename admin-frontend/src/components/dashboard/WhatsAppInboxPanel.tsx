import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Dialog, useLanguage } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import {
  assignWhatsAppConversation,
  changeWhatsAppMode,
  getWhatsAppConversations,
  getWhatsAppMessages,
  queueWhatsAppReply,
  type WhatsAppStaffReply,
  type WhatsAppStaffAssignment,
} from "@/api/whatsapp";

export default function WhatsAppInboxPanel({
  scope,
  selection,
  destination,
  actorId,
  canManage,
  canRecoverAssignment = false,
  assignment,
  onAssignmentChange,
  onDirtyChange,
}: {
  scope: string;
  selection: string | null;
  destination: (id?: string) => string;
  actorId?: number;
  canManage: boolean;
  canRecoverAssignment?: boolean;
  assignment?: "mine" | "unassigned";
  onDirtyChange?: (dirty: boolean) => void;
  onAssignmentChange?: (value: "mine" | "unassigned" | undefined) => void;
}) {
  const { t, formatDateTime } = useLanguage();
  const cache = useQueryClient();
  const key = ["admin", "whatsapp", scope, "inbox", assignment];
  const list = useInfiniteQuery({
    queryKey: key,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => getWhatsAppConversations(signal, pageParam, assignment),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    retry: false,
    gcTime: 30_000,
  });
  const messages = useInfiniteQuery({
    queryKey: [...key, selection, "messages"],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => getWhatsAppMessages(selection ?? "", signal, pageParam),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
    enabled: Boolean(selection) && !list.isError,
    retry: false,
    gcTime: 0,
  });
  const [review, setReview] = useState(false);
  const [pending, setPending] = useState(false);
  const [statusError, setStatusError] = useState(false);
  const [reply, setReply] = useState("");
  const [reviewedReply, setReviewedReply] = useState<WhatsAppStaffReply | null>(null);
  const [replyUnknown, setReplyUnknown] = useState(false);
  const [queuedReference, setQueuedReference] = useState<string | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [staffId, setStaffId] = useState("");
  const [transferReason, setTransferReason] = useState("");
  const [transferCommand, setTransferCommand] = useState<WhatsAppStaffAssignment | null>(null);
  const busy = useRef(false);
  const dirty = Boolean(reply.trim() || reviewedReply || pending || transferOpen);
  // Complete the navigation guard update before the closed takeover dialog paints.
  useLayoutEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useLayoutEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  const conversations = list.data?.pages.flatMap((page) => page.items) ?? [];
  const history = messages.data?.pages.flatMap((page) => page.items) ?? [];
  const row = conversations.find((item) => item.id === selection);
  const denied = [list.error, messages.error].some(
    (error) => error instanceof RequestError && [401, 403].includes(error.status),
  );
  const canRelease = Boolean(row?.human_mode && row.assignee_id === actorId && actorId);
  const action = t(canRelease ? "whatsappInboxRelease" : "whatsappInboxTakeover");
  const eligible = Boolean(
    row &&
    !list.isError &&
    !messages.isError &&
    canManage &&
    (!row.assignee_id || row.assignee_id === actorId),
  );

  const canTransfer = Boolean(
    canManage &&
    row?.human_mode &&
    row.assignee_id &&
    !denied &&
    !list.isError &&
    !messages.isError &&
    (canRelease || canRecoverAssignment),
  );

  async function transfer() {
    if (!row || denied || !canManage || (!canTransfer && !transferCommand) || busy.current) return;
    const command = transferCommand ?? {
      operation_id: crypto.randomUUID(),
      expected_version: row.version,
      staff_id: Number(staffId),
      reason: transferReason.trim(),
    };
    busy.current = true;
    setTransferCommand(command);
    setPending(true);
    setStatusError(false);
    try {
      await assignWhatsAppConversation(row.id, command);
      setTransferOpen(false);
      setTransferCommand(null);
      setStaffId("");
      setTransferReason("");
      setReply("");
    } catch (error) {
      if (error instanceof RequestError && [400, 401, 403, 404, 409, 422].includes(error.status)) {
        setTransferCommand(null);
      }
      setStatusError(true);
    } finally {
      busy.current = false;
      setPending(false);
      await cache.invalidateQueries({ queryKey: key });
    }
  }

  async function changeMode() {
    if (!row || !eligible || busy.current) return;
    busy.current = true;
    setPending(true);
    setStatusError(false);
    try {
      await changeWhatsAppMode(row.id, !canRelease, row.version);
    } catch {
      setStatusError(true);
    } finally {
      busy.current = false;
      setPending(false);
      setReview(false);
      await cache.invalidateQueries({ queryKey: key });
    }
  }

  async function submitReply() {
    if (!row?.human_mode || !eligible || busy.current || !reviewedReply) return;
    busy.current = true;
    setPending(true);
    setReplyUnknown(false);
    try {
      const receipt = await queueWhatsAppReply(row.id, reviewedReply);
      setQueuedReference(receipt.reference);
      setReviewedReply(null);
      setReply("");
    } catch (error) {
      if (error instanceof RequestError && [401, 403, 404, 409, 422].includes(error.status)) {
        setReviewedReply(null);
        setStatusError(true);
      } else {
        setReplyUnknown(true);
      }
    } finally {
      busy.current = false;
      setPending(false);
      await cache.invalidateQueries({ queryKey: key });
    }
  }

  return (
    <section aria-label={t("whatsappInboxTitle")} className="grid gap-3">
      <h3 className="font-semibold">{t("whatsappInboxTitle")}</h3>
      {denied ? (
        <p role="alert">{t("whatsappChannelPermission")}</p>
      ) : (
        <>
          {onAssignmentChange && (
            <label className="grid gap-1">
              {t("whatsappInboxAssignment")}
              <select
                className="min-h-11 rounded border p-2"
                value={assignment ?? ""}
                disabled={pending || Boolean(reviewedReply) || Boolean(reply.trim())}
                onChange={(event) => {
                  const value = event.target.value;
                  onAssignmentChange(
                    value === "mine" || value === "unassigned" ? value : undefined,
                  );
                }}
              >
                <option value="">{t("allNotifications")}</option>
                <option value="mine">{t("whatsappInboxAssignedToMe")}</option>
                <option value="unassigned">{t("whatsappInboxUnassigned")}</option>
              </select>
            </label>
          )}
          {(list.isFetching || messages.isFetching) && <p role="status">{t("loading")}</p>}
          {(list.isError || messages.isError || statusError) && (
            <p role="alert">{t("whatsappInboxRefresh")}</p>
          )}
          {!list.isError && list.data && !conversations.length && <p>{t("whatsappInboxEmpty")}</p>}
          {!list.isError && list.data && (
            <ul className="grid gap-2">
              {conversations.map((item) => (
                <li key={item.id}>
                  <Link
                    className="inline-flex min-h-11 items-center underline"
                    aria-current={selection === item.id ? "page" : undefined}
                    to={destination(item.id)}
                  >
                    {item.sender ?? t("whatsappInboxUnknownSender")} ·{" "}
                    {formatDateTime(item.last_activity_at)}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {!list.isError && list.hasNextPage && (
            <button
              type="button"
              className="btn-secondary min-h-11 justify-self-start"
              disabled={list.isFetching}
              onClick={() => void list.fetchNextPage()}
            >
              {t("paginationNext")}
            </button>
          )}
          {!messages.isError && messages.data && (
            <ol className="grid gap-2">
              {history.map((message) => (
                <li key={message.id} className="break-words rounded border border-border p-2">
                  <p>
                    {t(
                      message.direction === "inbound"
                        ? "whatsappInboxIncoming"
                        : "whatsappInboxOutgoing",
                    )}{" "}
                    · {formatDateTime(message.created_at)}
                  </p>
                  <p className="whitespace-pre-wrap">
                    {message.content ?? t("whatsappInboxContentUnavailable")}
                  </p>
                </li>
              ))}
            </ol>
          )}
          {!messages.isError && messages.hasNextPage && (
            <button
              type="button"
              className="btn-secondary min-h-11 justify-self-start"
              disabled={messages.isFetching}
              onClick={() => void messages.fetchNextPage()}
            >
              {t("paginationNext")}
            </button>
          )}
          {eligible && (
            <button
              type="button"
              className="btn-secondary min-h-11 justify-self-start"
              disabled={pending}
              onClick={() => setReview(true)}
            >
              {action}
            </button>
          )}
          {canTransfer && (
            <button
              type="button"
              className="btn-secondary min-h-11 justify-self-start"
              disabled={dirty}
              onClick={() => {
                setStatusError(false);
                setTransferOpen(true);
              }}
            >
              {t("whatsappInboxTransfer")}
            </button>
          )}
          {eligible && canRelease && row && (
            <div className="grid gap-2">
              <label className="grid gap-1">
                {t("whatsappInboxReply")}
                <textarea
                  className="min-h-20 rounded border p-2"
                  value={reply}
                  disabled={pending || Boolean(reviewedReply)}
                  onChange={(event) => setReply(event.target.value)}
                />
              </label>
              <button
                type="button"
                className="btn-secondary min-h-11 justify-self-start"
                disabled={
                  !reply.trim() ||
                  Array.from(reply.trim()).length > 1000 ||
                  pending ||
                  Boolean(reviewedReply)
                }
                onClick={() =>
                  setReviewedReply({
                    operation_id: crypto.randomUUID(),
                    expected_version: row.version,
                    text: reply.trim(),
                  })
                }
              >
                {t("whatsappInboxReviewReply")}
              </button>
              {queuedReference && (
                <p role="status">{t("whatsappInboxQueued", { reference: queuedReference })}</p>
              )}
            </div>
          )}
        </>
      )}
      {transferOpen && !denied && canManage && (canTransfer || transferCommand) && (
        <Dialog
          title={t("whatsappInboxTransfer")}
          closeLabel={t("close")}
          onClose={() => {
            if (!pending && !transferCommand) setTransferOpen(false);
          }}
        >
          <label className="grid gap-1">
            {t("whatsappInboxStaffId")}
            <input
              className="min-h-11 rounded border p-2"
              inputMode="numeric"
              value={staffId}
              disabled={pending || Boolean(transferCommand)}
              onChange={(event) => setStaffId(event.target.value)}
            />
          </label>
          <label className="grid gap-1">
            {t("promotionReason")}
            <textarea
              className="rounded border p-2"
              maxLength={500}
              value={transferReason}
              disabled={pending || Boolean(transferCommand)}
              onChange={(event) => setTransferReason(event.target.value)}
            />
          </label>
          {statusError && (
            <p role="alert">
              {t(transferCommand ? "whatsappInboxTransferUnknown" : "whatsappInboxRefresh")}
            </p>
          )}
          <button
            type="button"
            className="btn-primary min-h-11"
            disabled={
              pending ||
              !/^[1-9][0-9]*$/.test(staffId) ||
              !Number.isSafeInteger(Number(staffId)) ||
              Array.from(transferReason.trim()).length < 10
            }
            onClick={() => void transfer()}
          >
            {t(transferCommand ? "retry" : "confirm")}
          </button>
        </Dialog>
      )}
      {review && eligible && (
        <Dialog title={action} closeLabel={t("close")} onClose={() => !pending && setReview(false)}>
          <p>{t(canRelease ? "whatsappInboxReleaseReview" : "whatsappInboxTakeoverReview")}</p>
          <button
            type="button"
            className="btn-primary min-h-11"
            disabled={pending}
            onClick={() => void changeMode()}
          >
            {action}
          </button>
        </Dialog>
      )}
      {reviewedReply && eligible && canRelease && row && (
        <Dialog
          title={t("whatsappInboxReviewReply")}
          closeLabel={t("close")}
          onClose={() => {
            if (!pending && !replyUnknown) setReviewedReply(null);
          }}
        >
          <p className="whitespace-pre-wrap break-words">{reviewedReply.text}</p>
          {replyUnknown && <p role="alert">{t("whatsappInboxReplyUnknown")}</p>}
          <button
            type="button"
            className="btn-primary min-h-11"
            disabled={pending}
            onClick={() => void submitReply()}
          >
            {t(replyUnknown ? "whatsappInboxRetryReply" : "whatsappInboxQueueReply")}
          </button>
        </Dialog>
      )}
    </section>
  );
}
