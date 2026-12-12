import { useEffect, useId, useState } from "react";
import { Tag } from "lucide-react";
import { Dialog, useLanguage, type Language } from "@alphatrade/shared";
import { translate } from "@alphatrade/shared/i18n";

type Props = {
  language: Language;
  caption: string;
  onChange: (caption: string) => void;
};

const fieldClass =
  "mt-1 block min-h-11 w-full rounded-xl border border-slate-300 px-3 py-2 text-base font-normal aria-invalid:border-red-600 sm:text-sm";

export default function PublicOfferCaption({ language, caption, onChange }: Props) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [language, caption]);

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-200 px-3 text-sm font-bold text-brand hover:bg-brand-soft"
        onClick={() => setOpen(true)}
      >
        <Tag size={16} aria-hidden="true" />
        {t("publicCaptionAdd")}
      </button>
      {open && (
        <OfferDialog
          language={language}
          caption={caption}
          onChange={onChange}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function OfferDialog({ language, caption, onChange, onClose }: Props & { onClose: () => void }) {
  const { t } = useLanguage();
  const errorId = useId();
  const [price, setPrice] = useState("");
  const [unit, setUnit] = useState("");
  const [offer, setOffer] = useState("");
  const amount = price.trim();
  const basis = unit.trim();
  const terms = offer.trim();
  const invalidPrice =
    Boolean(amount || basis) && (!/^\d{1,12}(?:\.\d{1,2})?$/.test(amount) || !/[1-9]/.test(amount));
  const missingUnit = Boolean(amount && !basis);
  // Only the operator's public copy belongs here. No catalogue or customer prices are read.
  const priceLine =
    amount && basis && !invalidPrice
      ? translate(language, "publicCaptionPriceLine", { price: amount, unit: basis })
      : "";
  const original = caption.trim();
  const addition = [priceLine, terms].filter(Boolean).join("\n");
  const next = [original, addition].filter(Boolean).join("\n\n");
  const count = [...next].length;
  const duplicate = [priceLine, terms].some(
    (line) => line && `\n${original}\n`.includes(`\n${line}\n`),
  );
  const error = invalidPrice
    ? t("publicCaptionInvalidPrice")
    : missingUnit
      ? t("publicCaptionMissingUnit")
      : duplicate
        ? t("publicCaptionDuplicate")
        : count > 500 || next.includes("\0")
          ? t("promotionCaptionInvalid")
          : "";
  const canAdd = Boolean(addition && !error);
  return (
    <Dialog
      kicker={t(
        language === "en"
          ? "promotionCaptionEnglish"
          : language === "ta"
            ? "promotionCaptionTamil"
            : "promotionCaptionSinhala",
      )}
      title={t("publicCaptionAdd")}
      closeLabel={t("close")}
      onClose={onClose}
      contentClassName="space-y-4 p-4 sm:p-6"
    >
      <p className="text-sm leading-5 text-slate-700">{t("publicCaptionHint")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="min-w-0 text-sm font-semibold text-ink">
          {t("publicCaptionPrice")}
          <input
            className={fieldClass}
            inputMode="decimal"
            value={price}
            aria-invalid={invalidPrice || undefined}
            aria-describedby={invalidPrice ? errorId : undefined}
            onChange={(event) => setPrice(event.target.value)}
          />
        </label>
        <label className="min-w-0 text-sm font-semibold text-ink">
          {t("publicCaptionUnit")}
          <input
            className={fieldClass}
            value={unit}
            placeholder={t("publicCaptionUnitHint")}
            aria-invalid={(missingUnit && !invalidPrice) || undefined}
            aria-describedby={missingUnit && !invalidPrice ? errorId : undefined}
            onChange={(event) => setUnit(event.target.value)}
          />
        </label>
      </div>
      <label className="block text-sm font-semibold text-ink">
        {t("publicCaptionOffer")}
        <textarea
          className={fieldClass}
          rows={2}
          lang={language}
          value={offer}
          onChange={(event) => setOffer(event.target.value)}
        />
      </label>
      {addition && (
        <div className="space-y-1 rounded-xl bg-slate-50 p-3">
          <p lang={language} className="whitespace-pre-wrap break-words text-sm text-ink">
            {next}
          </p>
          <p className="text-right text-xs text-slate-600">
            {t("marketingTemplateCharacterCount", { count })}
          </p>
        </div>
      )}
      {error && (
        <p id={errorId} role="status" className="text-sm font-semibold text-red-700">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          className="min-h-11 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-ink"
          onClick={onClose}
        >
          {t("cancel")}
        </button>
        <button
          type="button"
          disabled={!canAdd}
          className="min-h-11 rounded-xl bg-brand-btn px-4 text-sm font-bold text-white disabled:opacity-50"
          onClick={() => {
            onChange(next);
            onClose();
          }}
        >
          {t("publicCaptionApply")}
        </button>
      </div>
    </Dialog>
  );
}
