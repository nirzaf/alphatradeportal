import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { localizeStatus, queryKeys, useLanguage } from "@alphatrade/shared";
import { downloadClaimAttachment, listClaims } from "@/api/buyerFeatures";

export default function BuyerClaims() {
  const { t, language, formatDate, formatNumber } = useLanguage();
  const [attachmentAction, setAttachmentAction] = useState<string | null>(null);
  const [attachmentError, setAttachmentError] = useState(false);
  const [params, setParams] = useSearchParams();
  const filters = new URLSearchParams();
  for (const key of ["beforeId", "status", "orderNumber"]) {
    const value = params.get(`claim_${key}`);
    if (value) filters.set(key, value);
  }
  const filterQuery = filters.toString();
  function updateFilter(key: string, value: string) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (key !== "beforeId") next.delete("claim_beforeId");
        if (value) next.set(`claim_${key}`, value);
        else next.delete(`claim_${key}`);
        return next;
      },
      { replace: key !== "beforeId" },
    );
  }
  const query = useQuery({
    queryKey: [...queryKeys.buyerClaims(), filterQuery],
    queryFn: ({ signal }) => listClaims(signal, filterQuery),
    retry: 0,
    placeholderData: keepPreviousData,
  });

  function reasonLabel(reason: string) {
    return (
      {
        damaged: t("claimDamaged"),
        missing: t("claimMissing"),
        wrong_item: t("claimWrongItem"),
        quality_issue: t("claimQualityIssue"),
        other: t("claimOther"),
      }[reason] ?? reason
    );
  }

  async function openAttachment(claimId: number, attachmentId: number) {
    const action = `${claimId}:${attachmentId}`;
    if (attachmentAction) return;
    setAttachmentAction(action);
    setAttachmentError(false);
    try {
      const { blob } = await downloadClaimAttachment(claimId, attachmentId);
      const url = URL.createObjectURL(blob);
      const popup = window.open(url, "_blank", "noopener,noreferrer");
      if (!popup) window.location.assign(url);
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setAttachmentError(true);
    } finally {
      setAttachmentAction(null);
    }
  }

  if (query.isPending) {
    return (
      <p className="rounded-2xl border border-slate-200 bg-white p-5 text-sm" role="status">
        {t("loadingPortal")}
      </p>
    );
  }
  if (query.isError) {
    return (
      <div
        className="rounded-2xl border border-red-200 bg-red-50 p-5 text-sm text-red-700"
        role="alert"
      >
        <p>{t("unableLoad")}</p>
        <button
          type="button"
          className="mt-3 min-h-11 rounded-xl border border-red-200 bg-white px-4 font-bold"
          onClick={() => void query.refetch()}
        >
          {t("retry")}
        </button>
      </div>
    );
  }
  return (
    <section className="space-y-3" aria-label={t("claims")}>
      {attachmentError && <p role="alert">{t("unableLoad")}</p>}
      <label>
        {t("claimStatus")}
        <select
          className="min-h-11 px-3"
          value={filters.get("status") ?? ""}
          onChange={(event) => updateFilter("status", event.target.value)}
        >
          <option value="">{t("allStatuses")}</option>
          {["submitted", "under_review", "approved", "rejected", "cancelled"].map((status) => (
            <option key={status} value={status}>
              {localizeStatus(status, language)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t("searchOrders")}
        <input
          className="min-h-11 px-3"
          value={filters.get("orderNumber") ?? ""}
          onChange={(event) => updateFilter("orderNumber", event.target.value)}
        />
      </label>
      <button
        className="min-h-11 px-3"
        disabled={!filters.has("beforeId")}
        onClick={() => updateFilter("beforeId", "")}
      >
        {t("reset")}
      </button>
      <button
        className="min-h-11 px-3"
        disabled={query.isPlaceholderData || query.data.length < 20}
        onClick={() => updateFilter("beforeId", String(query.data.at(-1)?.id))}
      >
        {t("paginationNext")}
      </button>
      {!query.data.length && <p>{t("noClaims")}</p>}
      {query.data.map((claim) => (
        <article
          key={claim.id}
          className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs sm:p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-extrabold text-ink">
                #{claim.order_number}
              </h2>
              <p className="mt-1 text-xs font-semibold text-slate-600">
                {reasonLabel(claim.reason)} · {formatNumber(claim.items.length)} {t("items")}
              </p>
            </div>
            <span className="rounded-full border border-brand/20 bg-brand-soft px-3 py-1 text-xs font-bold text-brand-dark">
              {localizeStatus(claim.status, language)}
            </span>
          </div>
          <p className="mt-3 text-xs text-slate-500">{formatDate(claim.created_at)}</p>
          {claim.notes && (
            <p className="mt-3 rounded-xl bg-slate-50 p-3 text-sm text-slate-700">{claim.notes}</p>
          )}
          {claim.attachments.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
              {claim.attachments.map((attachment) => (
                <button
                  key={attachment.id}
                  type="button"
                  disabled={attachmentAction !== null}
                  onClick={() => void openAttachment(claim.id, attachment.id)}
                  className="inline-flex min-h-11 items-center rounded-xl border border-slate-200 px-3 text-xs font-bold text-slate-700 hover:border-brand/40 hover:bg-brand-soft/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-wait disabled:opacity-60"
                >
                  {attachmentAction === `${claim.id}:${attachment.id}`
                    ? t("loadingPortal")
                    : attachment.filename}
                </button>
              ))}
            </div>
          )}
        </article>
      ))}
    </section>
  );
}
