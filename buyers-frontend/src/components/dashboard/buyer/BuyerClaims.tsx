import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { localizeStatus, queryKeys, useLanguage } from "@alphatrade/shared";
import { downloadClaimAttachment, getClaim, listClaims } from "@/api/buyerFeatures";

export default function BuyerClaims() {
  const { t, language, formatDate, formatNumber } = useLanguage();
  const [attachmentAction, setAttachmentAction] = useState<string | null>(null);
  const [attachmentError, setAttachmentError] = useState<
    "claimAttachmentUnavailable" | "claimAttachmentOpenFailed" | null
  >(null);
  const [params, setParams] = useSearchParams();
  const filters = new URLSearchParams();
  for (const key of ["beforeId", "status", "orderNumber"]) {
    const value = params.get(`claim_${key}`);
    if (value) filters.set(key, value);
  }
  const filterQuery = filters.toString();
  const rawFocusedClaimId = params.get("claimId");
  const focusedClaimId =
    rawFocusedClaimId &&
    /^\d+$/.test(rawFocusedClaimId) &&
    Number.isSafeInteger(Number(rawFocusedClaimId)) &&
    Number(rawFocusedClaimId) > 0
      ? Number(rawFocusedClaimId)
      : null;
  const focusedClaimQuery = useQuery({
    queryKey: [...queryKeys.buyerClaims(), "detail", focusedClaimId],
    enabled: focusedClaimId !== null,
    queryFn: ({ signal }) => getClaim(focusedClaimId!, signal),
    retry: 0,
  });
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
    setAttachmentError(null);
    // Open the tab while the click still counts as user activation, and keep
    // its handle: with "noopener" window.open always returns null.
    let preview: Window | null;
    try {
      preview = window.open("about:blank", "_blank");
    } catch {
      setAttachmentError("claimAttachmentOpenFailed");
      setAttachmentAction(null);
      return;
    }
    let blob: Blob;
    try {
      ({ blob } = await downloadClaimAttachment(claimId, attachmentId));
    } catch {
      preview?.close();
      setAttachmentError("claimAttachmentUnavailable");
      setAttachmentAction(null);
      return;
    }
    let url: string | undefined;
    try {
      const createdUrl = URL.createObjectURL(blob);
      url = createdUrl;
      if (preview) {
        preview.opener = null;
        preview.location.href = createdUrl;
      } else {
        window.location.assign(createdUrl);
      }
      window.setTimeout(() => URL.revokeObjectURL(createdUrl), 60_000);
    } catch {
      if (url) URL.revokeObjectURL(url);
      preview?.close();
      setAttachmentError("claimAttachmentOpenFailed");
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
      {attachmentError && <p role="alert">{t(attachmentError)}</p>}
      {focusedClaimId !== null && (
        <section
          className="rounded-xl border border-brand/30 bg-brand/5 p-4"
          aria-labelledby="focused-claim-heading"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="focused-claim-heading" tabIndex={-1} className="font-bold text-ink">
                {t("claims")} #{focusedClaimId}
              </h2>
              {focusedClaimQuery.isPending && (
                <p role="status" className="mt-2 text-sm text-slate-600">
                  {t("loadingPortal")}
                </p>
              )}
              {focusedClaimQuery.isError && (
                <div className="mt-2" role="alert">
                  <p className="text-sm text-red-700">{t("unableLoad")}</p>
                  <button
                    type="button"
                    onClick={() => void focusedClaimQuery.refetch()}
                    className="mt-2 min-h-11 rounded-lg px-3 font-bold underline"
                  >
                    {t("retry")}
                  </button>
                </div>
              )}
              {focusedClaimQuery.data && (
                <div className="mt-2 space-y-1 text-sm text-slate-700">
                  <p>
                    {t("order")} #{focusedClaimQuery.data.order_number}
                  </p>
                  <p>
                    {t("claimStatus")}: {localizeStatus(focusedClaimQuery.data.status, language)}
                  </p>
                  <p>
                    {t("claimReason")}: {reasonLabel(focusedClaimQuery.data.reason)}
                  </p>
                  {focusedClaimQuery.data.notes && (
                    <p className="whitespace-pre-wrap">{focusedClaimQuery.data.notes}</p>
                  )}
                </div>
              )}
            </div>
            <button
              type="button"
              className="min-h-11 rounded-lg px-3 text-sm font-bold text-slate-700 hover:bg-white"
              onClick={() =>
                setParams(
                  (current) => {
                    const next = new URLSearchParams(current);
                    next.delete("claimId");
                    return next;
                  },
                  { replace: false },
                )
              }
            >
              {t("close")}
            </button>
          </div>
        </section>
      )}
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
