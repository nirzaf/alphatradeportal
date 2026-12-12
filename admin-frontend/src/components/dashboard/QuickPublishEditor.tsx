import { useEffect, useRef, useState, type ReactNode } from "react";
import { facebookPostLink } from "./facebookPostLink";
import { Globe2, Search, Sparkles, X } from "lucide-react";
import PublicOfferCaption from "./PublicOfferCaption";
import { useLanguage, type Language } from "@alphatrade/shared";
import {
  listPromotionProducts,
  type PromotionProductOption,
  type PromotionRevision,
} from "@/api/promotions";
import {
  MARKETING_CAPTION_TEMPLATE_IDS,
  marketingCaptionTemplateNameKey,
  type MarketingCaptionTemplateId,
} from "./marketingCaptionTemplates";

const captionFields = {
  en: ["english", "promotionCaptionEnglish"],
  ta: ["tamil", "promotionCaptionTamil"],
  si: ["sinhala", "promotionCaptionSinhala"],
} as const;

function ProductPicker({
  products,
  value,
  disabled,
  onSelect,
}: {
  products: PromotionProductOption[];
  value: string;
  disabled: boolean;
  onSelect: (product: PromotionProductOption) => void;
}) {
  const { t } = useLanguage();
  const [search, setSearch] = useState("");
  const [matches, setMatches] = useState<PromotionProductOption[] | null>();
  const [retry, setRetry] = useState(0);
  const term = search.trim();
  const selected = products.find((item) => String(item.id) === value);

  useEffect(() => {
    if (!term || disabled) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void listPromotionProducts(controller.signal, term).then(
        (rows) => {
          if (!controller.signal.aborted) setMatches(rows);
        },
        () => {
          if (!controller.signal.aborted) setMatches(null);
        },
      );
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [term, disabled, retry]);

  function changeSearch(next: string) {
    if (next.trim() !== term) setMatches(undefined);
    setSearch(next);
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 rounded-xl border border-slate-300 bg-white pl-3 focus-within:ring-2 focus-within:ring-brand">
        <Search size={17} className="shrink-0 text-slate-500" aria-hidden="true" />
        <input
          type="search"
          maxLength={80}
          disabled={disabled}
          value={search}
          aria-label={t("quickPostSearch")}
          placeholder={t("quickPostSearch")}
          onChange={(event) => changeSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") changeSearch("");
          }}
          className="min-h-11 min-w-0 flex-1 bg-transparent pr-2 text-base outline-none sm:text-sm"
        />
        {search && (
          <button
            type="button"
            disabled={disabled}
            aria-label={t("clearSearch")}
            onClick={() => changeSearch("")}
            className="grid size-11 shrink-0 place-items-center text-slate-600"
          >
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </div>
      {term &&
        !disabled &&
        (matches === undefined ? (
          <p role="status">{t("loading")}</p>
        ) : matches === null ? (
          <div role="alert" className="text-sm text-red-800">
            {t("promotionReadFailed")}{" "}
            <button
              type="button"
              className="min-h-11 font-semibold underline"
              onClick={() => {
                setMatches(undefined);
                setRetry((value) => value + 1);
              }}
            >
              {t("retry")}
            </button>
          </div>
        ) : matches.length === 0 ? (
          <p role="status" className="text-sm text-slate-600">
            {t("noProducts")}
          </p>
        ) : (
          <ul
            aria-label={t("quickPostSearch")}
            className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200"
          >
            {matches.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
                  onClick={() => {
                    onSelect(item);
                    changeSearch("");
                  }}
                >
                  <img
                    loading="lazy"
                    src={item.assetUrl}
                    alt=""
                    className="size-10 shrink-0 rounded-lg bg-slate-50 object-contain"
                  />
                  <span className="min-w-0 flex-1 break-words font-semibold">{item.name}</span>
                  <span className="text-xs text-slate-500">#{item.id}</span>
                </button>
              </li>
            ))}
          </ul>
        ))}
      <div className="flex min-w-0 items-center gap-2">
        {selected && (
          <img
            src={selected.assetUrl}
            alt=""
            className="size-12 shrink-0 rounded-lg border border-slate-100 bg-slate-50 object-contain"
          />
        )}
        <select
          aria-label={t("promotionProduct")}
          value={value}
          disabled={disabled}
          onChange={(event) => {
            const item = products.find((row) => String(row.id) === event.target.value);
            if (item) {
              onSelect(item);
              changeSearch("");
            }
          }}
          className="min-h-11 w-full min-w-0 truncate rounded-xl border border-slate-200 bg-white px-3 text-base font-semibold sm:text-sm"
        >
          <option value="" disabled>
            {t("quickPostChoose")}
          </option>
          {products.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name} · #{item.id}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

type EditorProps = {
  products: PromotionProductOption[];
  productId: string;
  onSelect: (item: PromotionProductOption) => void;
  onNew: () => void;
  disabled: boolean;
  busy: boolean;
  language: Language;
  onLanguage: (language: Language) => void;
  captions: Record<Language, string>;
  onChange: (language: Language, value: string) => void;
  template: MarketingCaptionTemplateId | "";
  onTemplate: (id: MarketingCaptionTemplateId) => void;
  invalidField: string | null;
  errorId: string;
  children: ReactNode;
};

export function QuickPublishEditor({
  products,
  productId,
  onSelect,
  onNew,
  disabled,
  busy,
  language,
  onLanguage,
  captions,
  onChange,
  template,
  onTemplate,
  invalidField,
  errorId,
  children,
}: EditorProps) {
  const { t } = useLanguage();
  const languages = ["en", "ta", "si"] as const;
  const secondaryError = languages.some(
    (key) => key !== language && invalidField === captionFields[key][1],
  );
  const secondaryCaptions = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (secondaryError && secondaryCaptions.current) secondaryCaptions.current.open = true;
  }, [secondaryError, invalidField]);
  function captionField(key: Language) {
    const label = captionFields[key][1];
    const value = captions[key];
    const invalid = invalidField === label;
    return (
      <label key={key} className="block text-sm font-semibold text-ink">
        {t(label)}
        <textarea
          aria-label={t(label)}
          value={value}
          onChange={(event) => onChange(key, event.target.value)}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
          disabled={disabled}
          lang={key}
          rows={key === language ? 4 : 3}
          className="mt-1 block max-h-72 min-h-24 w-full resize-y rounded-xl [field-sizing:content] border border-slate-300 px-3 py-2.5 text-base font-normal aria-invalid:border-red-600 sm:text-sm"
        />
        <span className="mt-1 block text-right text-xs font-normal text-slate-600">
          {t("marketingTemplateCharacterCount", { count: [...value.trim()].length })}
        </span>
      </label>
    );
  }
  return (
    <div className="min-w-0 space-y-4">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-bold text-ink">{t("promotionProduct")}</h3>
          {productId && (
            <button
              type="button"
              disabled={busy}
              onClick={onNew}
              className="min-h-11 px-2 text-sm font-bold text-brand underline-offset-4 hover:underline disabled:opacity-50"
            >
              {t("promotionNewDraft")}
            </button>
          )}
        </div>
        <ProductPicker
          products={products}
          value={productId}
          onSelect={onSelect}
          disabled={disabled}
        />
      </div>
      {productId && (
        <>
          <div className="grid items-end gap-3 sm:grid-cols-2">
            {!disabled && (
              <label className="block min-w-0 space-y-2 text-sm font-bold text-ink">
                <span className="flex items-center gap-1.5">
                  <Sparkles aria-hidden="true" size={16} className="text-brand" />
                  {t("marketingCaptionTemplate")}
                </span>
                <select
                  className="min-h-12 w-full min-w-0 truncate rounded-xl border border-slate-300 bg-white px-3 text-base font-semibold sm:text-sm"
                  value={template}
                  onChange={(event) => {
                    const id = MARKETING_CAPTION_TEMPLATE_IDS.find(
                      (item) => item === event.target.value,
                    );
                    if (id) onTemplate(id);
                  }}
                >
                  <option value="" disabled>
                    {t("marketingTemplateSelectPrompt")}
                  </option>
                  {MARKETING_CAPTION_TEMPLATE_IDS.map((id) => (
                    <option key={id} value={id}>
                      {t(marketingCaptionTemplateNameKey(id))}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="min-w-0 space-y-2">
              <h3 className="text-sm font-bold text-ink">{t("quickPostLanguage")}</h3>
              <div
                className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1"
                role="group"
                aria-label={t("quickPostLanguage")}
              >
                {languages.map((key) => (
                  <button
                    type="button"
                    key={key}
                    disabled={busy}
                    aria-pressed={language === key}
                    onClick={() => onLanguage(key)}
                    className="min-h-11 flex-1 rounded-lg px-2 text-sm font-bold text-slate-600 aria-pressed:bg-white aria-pressed:text-brand aria-pressed:shadow-sm"
                  >
                    {t(captionFields[key][0])}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="space-y-2">
            {captionField(language)}
            {!disabled && (
              <PublicOfferCaption
                key={productId}
                language={language}
                caption={captions[language]}
                onChange={(value) => onChange(language, value)}
              />
            )}
            <details ref={secondaryCaptions} className="space-y-2">
              <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-slate-700">
                {t("quickPostOtherCaptions")}
              </summary>
              {languages.filter((key) => key !== language).map(captionField)}
            </details>
            {!disabled && (
              <p className="text-xs leading-5 text-slate-600">
                {t("marketingTemplateContentSafety")}
              </p>
            )}
          </div>
          {children}
        </>
      )}
    </div>
  );
}

export function QuickPostPreview({
  pageName,
  product,
  caption,
  saved,
  historical = false,
}: {
  pageName?: string;
  product: PromotionProductOption;
  caption: string;
  saved: PromotionRevision | null;
  historical?: boolean;
}) {
  const { t } = useLanguage();
  const [failed, setFailed] = useState("");
  const url = saved?.assetUrl ?? product.assetUrl;
  return (
    <section className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="space-y-2 p-3">
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-soft text-lg font-bold text-brand"
          >
            {Array.from(pageName ?? "")[0] || <Globe2 size={18} />}
          </span>
          <div className="min-w-0">
            {pageName && <p className="break-words text-sm font-bold text-ink">{pageName}</p>}
            <h3 className="flex items-center gap-1 text-xs font-semibold text-slate-600">
              <Globe2 aria-hidden="true" size={13} />
              {saved
                ? t("facebookHistoryRevision", { version: saved.version })
                : t("quickPostDraftPreview")}
            </h3>
          </div>
        </div>
        <p className="whitespace-pre-wrap break-words text-sm leading-6 text-ink">
          {caption.trim() || t("quickPostEmptyCaption")}
        </p>
        {saved && (
          <p className="break-all text-sm text-slate-600">
            {historical ? saved.destinationUrl : facebookPostLink(saved)}
          </p>
        )}
      </div>
      {failed === url ? (
        <p role="status" className="p-3 text-sm text-amber-900">
          {t("facebookImagePreviewFailed")}
        </p>
      ) : (
        <img
          key={url}
          src={url}
          alt={saved?.productName ?? product.name}
          onError={() => setFailed(url)}
          className="max-h-64 w-full bg-slate-50 object-contain"
        />
      )}
      <p className="break-words border-t border-slate-100 p-3 text-sm font-semibold text-ink">
        {saved?.productName ?? product.name}
      </p>
    </section>
  );
}
