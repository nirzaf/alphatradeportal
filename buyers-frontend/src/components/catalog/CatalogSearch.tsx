import { useRef } from "react";
import { Search, X } from "lucide-react";
import { useLanguage } from "@alphatrade/shared";

export function CatalogSearch({
  value,
  onChange,
  onSubmit,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
}) {
  const { t } = useLanguage();
  const input = useRef<HTMLInputElement>(null);
  return (
    <form
      role="search"
      className="flex min-w-0 items-center overflow-hidden rounded-full border border-brand bg-surface md:rounded-lg md:border-2 md:border-brand-btn focus-within:ring-2 focus-within:ring-brand/25"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit?.();
      }}
    >
      <label className="sr-only" htmlFor="catalog-search">
        {t("searchProducts")}
      </label>
      <Search size={17} aria-hidden="true" className="ml-3 shrink-0 text-slate-500 md:hidden" />
      <input
        ref={input}
        id="catalog-search"
        name="catalog-search"
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={t("searchProducts")}
        autoComplete="off"
        spellCheck={false}
        className="min-h-11 min-w-0 flex-1 px-2 text-base md:px-3 md:text-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brand [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          aria-label={t("clearSearch")}
          className="grid size-11 shrink-0 place-items-center focus-visible:outline-2 focus-visible:outline-brand"
          onClick={() => {
            onChange("");
            input.current?.focus();
          }}
        >
          <X size={16} aria-hidden="true" />
        </button>
      )}
      <button
        type="submit"
        aria-label={t("search")}
        className="grid min-h-11 min-w-11 shrink-0 place-items-center px-1 text-white md:w-14 md:bg-brand-btn md:px-0 md:hover:bg-brand-dark focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-brand-dark md:focus-visible:outline-white"
      >
        <Search size={18} aria-hidden="true" className="hidden md:block" />
        <span className="rounded-full bg-brand-btn px-3 py-2 text-sm font-bold md:hidden">
          {t("search")}
        </span>
      </button>
    </form>
  );
}
