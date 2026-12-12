import { Dialog, useLanguage } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { listPromotions } from "@/api/promotions";
import {
  cancelWhatsAppCampaign,
  commitWhatsAppCampaign,
  getWhatsAppCampaign,
  getWhatsAppCampaigns,
  previewWhatsAppCampaign,
  type WhatsAppCampaignCommit,
} from "@/api/whatsapp";

const statusLabels = {
  queued: "whatsappAnalyticsQueued",
  processing: "processingBadge",
  completed: "completedBadge",
  enqueued: "whatsappAnalyticsQueued",
  accepted: "whatsappAnalyticsAccepted",
  delivered: "whatsappAnalyticsDelivered",
  read: "whatsappAnalyticsRead",
  failed: "whatsappAnalyticsFailed",
  unknown: "whatsappAnalyticsUnknown",
  cancelled: "whatsappAnalyticsCancelled",
} as const;

export default function WhatsAppCampaignPanel({
  scope,
  page = 1,
  selected = "",
  onPageChange,
  onSelectionChange,
}: {
  scope: string;
  page?: number;
  selected?: string;
  onPageChange?: (page: number) => void;
  onSelectionChange?: (id: string) => void;
}) {
  const { t, formatDateTime } = useLanguage();
  const cache = useQueryClient();
  function statusLabel(status: string) {
    return t(statusLabels[status as keyof typeof statusLabels] ?? "unknown");
  }
  const [revision, setRevision] = useState("");
  const [reason, setReason] = useState("");
  const offset = (page - 1) * 25;
  const [cancelId, setCancelId] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [uncertain, setUncertain] = useState<WhatsAppCampaignCommit | null>(null);
  const busy = useRef(false);
  const promotions = useQuery({
    queryKey: ["whatsapp-campaign-revisions", scope],
    queryFn: ({ signal }) => listPromotions(signal),
  });
  const history = useQuery({
    queryKey: ["whatsapp-campaigns", scope, offset],
    queryFn: ({ signal }) => getWhatsAppCampaigns(offset, signal),
    retry: false,
  });
  const detail = useQuery({
    queryKey: ["whatsapp-campaign", scope, selected],
    queryFn: ({ signal }) => getWhatsAppCampaign(selected, signal),
    enabled: Boolean(selected),
    retry: false,
    refetchInterval: (query) =>
      ["queued", "processing"].includes(query.state.data?.status ?? "") ? 15000 : false,
    refetchIntervalInBackground: false,
  });
  const [reviewed, setReviewed] = useState<{
    data: Awaited<ReturnType<typeof previewWhatsAppCampaign>>;
    operationId: string;
  } | null>(null);

  async function review() {
    if (busy.current || !revision) return;
    busy.current = true;
    setPending(true);
    setError(false);
    const operationId = crypto.randomUUID();
    try {
      const data = await previewWhatsAppCampaign(
        { revision_id: revision, operation_id: operationId },
        AbortSignal.timeout(20000),
      );
      setReviewed({ data, operationId });
    } catch {
      setError(true);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  async function write(command: WhatsAppCampaignCommit | null) {
    if (busy.current) return;
    if (command && !uncertain && reviewed && Date.parse(reviewed.data.expires_at) <= Date.now()) {
      setReviewed(null);
      setError(true);
      return;
    }
    busy.current = true;
    setPending(true);
    setError(false);
    try {
      const result = command
        ? await commitWhatsAppCampaign(command)
        : await cancelWhatsAppCampaign(cancelId);
      cache.setQueryData(["whatsapp-campaign", scope, result.id], result);
      onSelectionChange?.(result.id);
      setUncertain(null);
      setReviewed(null);
      setCancelId("");
      void cache.invalidateQueries({ queryKey: ["whatsapp-campaigns", scope] });
      void cache.invalidateQueries({ queryKey: ["whatsapp-campaign", scope, result.id] });
    } catch (failure) {
      const rejected =
        failure instanceof RequestError && [400, 401, 403, 404, 409, 422].includes(failure.status);
      if (command && !rejected) setUncertain(command);
      if (command && rejected && !uncertain) setReviewed(null);
      setError(true);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const approved = (promotions.isSuccess ? promotions.data.revisions : []).filter(
    (item) => item.status === "approved",
  );
  return (
    <section className="space-y-3 rounded-lg border border-slate-200 p-4">
      <h3 className="font-bold">{t("whatsappCampaigns")}</h3>
      {(error || history.isError || detail.isError || promotions.isError) && (
        <p role="alert">{t(uncertain ? "campaignBroadcastRetryDesc" : "promotionActionFailed")}</p>
      )}
      <label className="block">
        {t("promotionApprovedHandoff")}
        <select
          className="input min-h-11 w-full"
          value={revision}
          disabled={pending || Boolean(reviewed)}
          onChange={(event) => setRevision(event.target.value)}
        >
          <option value="">{t("promotionRevisions")}</option>
          {approved.map((item) => (
            <option value={item.revisionId} key={item.revisionId}>
              {item.productName} · {item.version}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="btn-secondary min-h-11"
        disabled={
          !approved.some((item) => item.revisionId === revision) || pending || Boolean(reviewed)
        }
        onClick={() => void review()}
      >
        {t("promotionReviewBroadcast")}
      </button>
      <button
        type="button"
        className="btn-secondary min-h-11"
        onClick={() => {
          void history.refetch();
          if (selected) void detail.refetch();
        }}
      >
        {t("refresh")}
      </button>
      {history.isSuccess && (
        <ul className="space-y-2">
          {history.data.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className="btn-secondary min-h-11 break-all"
                onClick={() => onSelectionChange?.(item.id)}
              >
                {item.id} · {statusLabel(item.status)}
              </button>
            </li>
          ))}
        </ul>
      )}
      {offset > 0 && (
        <button
          type="button"
          className="btn-secondary min-h-11"
          onClick={() => onPageChange?.(page - 1)}
        >
          {t("paginationPrevious")}
        </button>
      )}
      {history.isSuccess && history.data.length === 25 && offset < 5000 && (
        <button
          type="button"
          className="btn-secondary min-h-11"
          onClick={() => onPageChange?.(page + 1)}
        >
          {t("paginationNext")}
        </button>
      )}
      {detail.isSuccess && (
        <div className="space-y-2">
          <p>
            {detail.data.id} · {statusLabel(detail.data.status)}
          </p>
          <dl>
            {Object.entries(detail.data.recipient_counts).map(([status, count]) => (
              <div key={status} className="flex gap-2">
                <dt>{statusLabel(status)}</dt>
                <dd>{count}</dd>
              </div>
            ))}
          </dl>
          {["queued", "processing"].includes(detail.data.status) && (
            <button
              type="button"
              className="btn-secondary min-h-11"
              disabled={pending || Boolean(reviewed)}
              onClick={() => setCancelId(detail.data.id)}
            >
              {t("cancel")}
            </button>
          )}
        </div>
      )}
      {reviewed && (
        <Dialog
          title={t("promotionConfirmBroadcastTitle")}
          closeLabel={t("close")}
          onClose={() => {
            if (!pending && !uncertain) setReviewed(null);
          }}
        >
          <p>
            {t("whatsappAnalyticsRecipients")}: {reviewed.data.recipient_count}
          </p>
          {reviewed.data.excluded_eligibility != null &&
            reviewed.data.excluded_template != null && (
              <p>
                {t("whatsappCampaignExclusions", {
                  eligibility: reviewed.data.excluded_eligibility,
                  template: reviewed.data.excluded_template,
                })}
              </p>
            )}
          {reviewed.data.asset_url && (
            <figure className="my-3">
              <img
                className="h-28 max-w-full rounded-lg object-contain"
                src={reviewed.data.asset_url}
                alt={t("whatsappCampaignImage")}
                referrerPolicy="no-referrer"
              />
              <figcaption>{t("whatsappCampaignImageHint")}</figcaption>
            </figure>
          )}
          {Object.entries(reviewed.data.captions).map(([locale, caption]) => (
            <div key={locale}>
              <p>
                {locale} · {reviewed.data.templates[locale]}
              </p>
              <p className="whitespace-pre-wrap break-words">{caption}</p>
            </div>
          ))}
          <p className="break-all">{reviewed.data.destination_url}</p>
          <p>{t("whatsappCampaignExpiry", { time: formatDateTime(reviewed.data.expires_at) })}</p>
          <label className="block">
            {t("promotionReason")}
            <textarea
              className="input w-full"
              value={reason}
              maxLength={500}
              disabled={pending || Boolean(uncertain)}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          {error && (
            <p role="alert">
              {t(uncertain ? "campaignBroadcastRetryDesc" : "promotionActionFailed")}
            </p>
          )}
          <button
            type="button"
            className="btn-primary min-h-11"
            disabled={pending || Array.from(reason.trim()).length < 10}
            onClick={() =>
              void write(
                uncertain ?? {
                  revision_id: reviewed.data.revision_id,
                  operation_id: reviewed.operationId,
                  preview: reviewed.data.preview,
                  reason: reason.trim(),
                },
              )
            }
          >
            {t(uncertain ? "retryCampaignBroadcast" : "confirm")}
          </button>
        </Dialog>
      )}
      {cancelId && (
        <Dialog
          title={t("whatsappCampaignCancel")}
          closeLabel={t("close")}
          onClose={() => {
            if (!pending) setCancelId("");
          }}
        >
          <p>{t("whatsappCampaignCancelHint")}</p>
          {error && <p role="alert">{t("promotionActionFailed")}</p>}
          <button
            type="button"
            className="btn-primary min-h-11"
            disabled={pending}
            onClick={() => void write(null)}
          >
            {t("confirm")}
          </button>
        </Dialog>
      )}
    </section>
  );
}
