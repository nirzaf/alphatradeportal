import { useLanguage, type User } from "@alphatrade/shared";
import type { PromotionAttribution } from "@/analytics/usePromotionAttribution";

export default function PromotionConsentControl({
  attribution,
  user,
  profile = false,
}: {
  attribution: PromotionAttribution;
  user: User;
  profile?: boolean;
}) {
  const { t } = useLanguage();
  if (!attribution.available) return null;
  return (
    <section
      className="my-4 rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700"
      aria-label={t("promotionPrivacyTitle")}
    >
      {attribution.pending && (
        <div className="space-y-3">
          <h2 className="font-bold text-base text-ink">{t("promotionConfirmTitle")}</h2>
          <p>{t("promotionAccount", { account: user.phone || user.contact_name || user.name })}</p>
          <p>{t("promotionConsentExplanation")}</p>
          {attribution.consented === null &&
            (attribution.consentError ? (
              <div role="alert">
                <p>{t("promotionConsentReadFailed")}</p>
                <button
                  type="button"
                  className="min-h-11 font-bold underline"
                  onClick={attribution.retryConsent}
                >
                  {t("promotionRetry")}
                </button>
              </div>
            ) : (
              <p role="status">{t("promotionLoading")}</p>
            ))}
          <label className="flex min-h-11 items-start gap-3 font-semibold">
            <input
              type="checkbox"
              className="mt-1 size-5"
              checked={attribution.checked}
              disabled={attribution.busy || attribution.attempted || attribution.consented === null}
              onChange={(event) => attribution.setChecked(event.target.checked)}
            />
            <span>{t("promotionConfirmCheckbox")}</span>
          </label>
          {!profile &&
            !attribution.cleanupStarted &&
            !attribution.grantUncertain &&
            !attribution.conflict && (
              <button
                type="button"
                className="min-h-11 rounded-lg bg-brand px-4 font-bold text-white disabled:opacity-50"
                disabled={
                  !attribution.checked || attribution.busy || attribution.consented === null
                }
                onClick={() => void attribution.confirm()}
              >
                {attribution.attempted ? t("promotionRetry") : t("promotionConfirm")}
              </button>
            )}
          {profile &&
            attribution.attempted &&
            !attribution.cleanupStarted &&
            !attribution.grantUncertain &&
            !attribution.conflict && (
              <button
                type="submit"
                className="min-h-11 rounded-lg bg-brand px-4 font-bold text-white disabled:opacity-50"
                disabled={attribution.busy || attribution.consented === null}
              >
                {t("promotionRetry")}
              </button>
            )}
          <button
            type="button"
            className="ml-2 min-h-11 rounded-lg px-3 font-bold text-brand-dark underline disabled:opacity-50"
            disabled={
              attribution.busy || (attribution.needsWithdrawal && attribution.consented === null)
            }
            onClick={() => void attribution.dismiss()}
          >
            {attribution.needsWithdrawal
              ? t("promotionWithdrawAndContinue")
              : t("promotionContinueWithout")}
          </button>
          {attribution.grantUncertain && !attribution.conflict && (
            <p role="alert">{t("promotionGrantUncertainHint")}</p>
          )}
          {attribution.conflict && <p role="alert">{t("promotionIntentChangedHint")}</p>}
          {attribution.grantUncertain && <p>{t("promotionGrantMemoryHint")}</p>}
          {attribution.pending.observationId && <p>{t("promotionRecoveryMemoryHint")}</p>}
          {attribution.needsWithdrawal && !attribution.grantUncertain && !attribution.conflict && (
            <p>{t("promotionRetryOrWithdrawHint")}</p>
          )}
          {attribution.attempted &&
            !attribution.needsWithdrawal &&
            (!attribution.conflict || attribution.cleanupStarted) && (
              <p>
                {t(
                  attribution.cleanupStarted
                    ? "promotionCleanupRetryHint"
                    : "promotionExistingConsentRetryHint",
                )}
              </p>
            )}
        </div>
      )}
      {!attribution.pending && attribution.needsWithdrawal && (
        <div>
          <p>{t("promotionRetryOrWithdrawHint")}</p>
          <button
            type="button"
            className="min-h-11 font-bold text-brand-dark underline disabled:opacity-50"
            disabled={attribution.busy}
            onClick={() => void attribution.withdraw()}
          >
            {t("promotionWithdrawAndContinue")}
          </button>
        </div>
      )}
      {!attribution.pending && attribution.conflict && (
        <p role="alert">{t("promotionPrivacyConflictHint")}</p>
      )}
      <details className="mt-3">
        <summary className="min-h-11 cursor-pointer font-bold">
          {t("promotionPrivacyTitle")}
        </summary>
        <p>{t("promotionConsentExplanation")}</p>
        {attribution.consented === true && (
          <button
            type="button"
            className="min-h-11 font-bold text-brand-dark underline disabled:opacity-50"
            disabled={attribution.busy}
            onClick={() => void attribution.withdraw()}
          >
            {t("promotionWithdraw")}
          </button>
        )}
        {attribution.consented === false && (
          <div>
            <p>{t("promotionNotConsented")}</p>
            {!attribution.pending && (
              <>
                <p>{t("promotionEnsureDisabledHint")}</p>
                <button
                  type="button"
                  className="min-h-11 font-bold text-brand-dark underline disabled:opacity-50"
                  disabled={attribution.busy}
                  onClick={() => void attribution.withdraw()}
                >
                  {t("promotionEnsureDisabled")}
                </button>
              </>
            )}
            {attribution.withdrawalConfirmed && (
              <p role="status">{t("promotionWithdrawalConfirmed")}</p>
            )}
          </div>
        )}
        {attribution.consented === null && !attribution.consentError && (
          <p role="status">{t("promotionLoading")}</p>
        )}
        {attribution.consentError && !attribution.pending && (
          <button
            type="button"
            className="min-h-11 font-bold underline"
            onClick={attribution.retryConsent}
          >
            {t("promotionRetry")}
          </button>
        )}
      </details>
      {attribution.error && !attribution.conflict && !attribution.grantUncertain && (
        <p className="mt-2 text-red-700" role="alert">
          {t("promotionActionFailed")}
        </p>
      )}
    </section>
  );
}
