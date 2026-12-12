import { useRef } from "react";
import { Search, X } from "lucide-react";
import { useLanguage } from "../../i18n";
import IconButton from "./IconButton";

export function matchesSection(label: string, query: string) {
  const text = label.normalize().toLowerCase();
  return query
    .normalize()
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

export function NavigationSearch({
  value,
  onChange,
  count,
  onSingleMatch,
}: {
  value: string;
  onChange: (query: string) => void;
  count: number;
  onSingleMatch: () => void;
}) {
  const { t, formatNumber } = useLanguage();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="mb-2 min-w-0 shrink-0">
      <div className="relative">
        <Search
          size={16}
          aria-hidden="true"
          className="pointer-events-none absolute left-3 top-3.5 text-slate-500"
        />
        <input
          ref={input}
          type="search"
          autoComplete="off"
          enterKeyHint="go"
          placeholder={t("navFindSection")}
          aria-label={t("navFindSection")}
          className="h-11 w-full min-w-0 rounded-xl border border-border bg-surface-muted pl-9 pr-11 text-base text-ink placeholder:text-slate-600 focus-visible:bg-white focus-visible:outline-2 focus-visible:outline-brand md:text-sm [&::-webkit-search-cancel-button]:hidden"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape" && value) {
              event.preventDefault();
              event.stopPropagation();
              onChange("");
            } else if (event.key === "Enter" && value.trim() && count === 1) {
              event.preventDefault();
              onSingleMatch();
            }
          }}
        />
        {value && (
          <span className="absolute right-0 top-0">
            <IconButton
              label={t("clearSearch")}
              icon={<X size={16} />}
              className="size-11 border-0 text-slate-600"
              onClick={() => {
                onChange("");
                input.current?.focus();
              }}
            />
          </span>
        )}
      </div>
      {value.trim() && (
        <p role="status" className={count ? "sr-only" : "px-2 py-4 text-sm text-ink-muted"}>
          {count ? t("navMatchCount", { count: formatNumber(count) }) : t("navNoMatches")}
        </p>
      )}
    </div>
  );
}
