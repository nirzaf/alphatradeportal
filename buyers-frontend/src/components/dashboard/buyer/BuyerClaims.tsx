import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { localizeStatus, queryKeys, useLanguage } from "@alphatrade/shared";
import { downloadClaimAttachment, listClaims } from "@/api/buyerFeatures";

export default function BuyerClaims() {
  const { t, language, formatDate, formatNumber } = useLanguage();
  const [attachmentAction, setAttachmentAction] = useState<string | null>(null);
  const query = useQuery({
    queryKey: queryKeys.buyerClaims(),
    queryFn: ({ signal }) => listClaims(signal),
    retry: 0,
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
    try {
      const { blob } = await downloadClaimAttachment(claimId, attachmentId);
      const url = URL.createObjectURL(blob);
      const popup = window.open(url, "_blank", "noopener,noreferrer");
      if (!popup) window.location.assign(url);
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      // The list remains usable when a protected attachment has expired or was removed.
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
  if (!query.data.length) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-2xs">
        <h2 className="font-display text-base font-extrabold text-ink">{t("noClaims")}</h2>
        <p className="mt-1 text-sm text-slate-600">{t("claimsDesc")}</p>
      </section>
    );
  }
  return (
    <section className="space-y-3" aria-label={t("claims")}>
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
