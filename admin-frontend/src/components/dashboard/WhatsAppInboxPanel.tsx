import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Dialog, useLanguage } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import {
  changeWhatsAppMode,
  getWhatsAppConversations,
  getWhatsAppMessages,
  queueWhatsAppReply,
  type WhatsAppStaffReply,
} from "@/api/whatsapp";

export default function WhatsAppInboxPanel({
  scope,
  selection,
  destination,
  actorId,
  canManage,
}: {
  scope: string;
  selection: string | null;
  destination: (id?: string) => string;
  actorId?: number;
  canManage: boolean;
}) {
  const { t, formatDateTime } = useLanguage();
  const cache = useQueryClient();
  const key = ["admin", "whatsapp", scope, "inbox"];
  const list = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getWhatsAppConversations(signal),
    retry: false,
    gcTime: 0,
  });
  const messages = useQuery({
    queryKey: [...key, selection, "messages"],
    queryFn: ({ signal }) => getWhatsAppMessages(selection ?? "", signal),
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
  const busy = useRef(false);
  const row = list.data?.find((item) => item.id === selection);
  const denied = [list.error, messages.error].some(
    (error) => error instanceof RequestError && [401, 403].includes(error.status),
  );
  const action = t(row?.human_mode ? "whatsappInboxRelease" : "whatsappInboxTakeover");
  const eligible = Boolean(
    row &&
    !list.isError &&
    !messages.isError &&
    canManage &&
    (!row.assignee_id || row.assignee_id === actorId),
  );

  async function changeMode() {
    if (!row || !eligible || busy.current) return;
    busy.current = true;
    setPending(true);
    setStatusError(false);
    try {
      await changeWhatsAppMode(row.id, !row.human_mode, row.version);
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
          {(list.isFetching || messages.isFetching) && <p role="status">{t("loading")}</p>}
          {(list.isError || messages.isError || statusError) && (
            <p role="alert">{t("whatsappInboxRefresh")}</p>
          )}
          {!list.isError && list.data && !list.data.length && <p>{t("whatsappInboxEmpty")}</p>}
          {!list.isError && list.data && (
            <ul className="grid gap-2">
              {list.data.map((item) => (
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
          {!messages.isError && messages.data && (
            <ol className="grid gap-2">
              {messages.data.map((message) => (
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
          {eligible && row?.human_mode && (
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
      {review && eligible && (
        <Dialog title={action} closeLabel={t("close")} onClose={() => !pending && setReview(false)}>
          <p>{t(row?.human_mode ? "whatsappInboxReleaseReview" : "whatsappInboxTakeoverReview")}</p>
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
      {reviewedReply && eligible && row?.human_mode && (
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
