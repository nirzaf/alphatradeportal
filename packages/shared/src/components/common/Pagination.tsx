import { useLanguage } from "../../i18n";
import { ChevronLeft, ChevronRight } from "lucide-react";
import IconButton from "./IconButton";

type PaginationProps = {
  page: number;
  pageSize: number;
  totalCount: number;
  onPageChange: (page: number) => void;
  disabled?: boolean;
};

export default function Pagination({
  page,
  pageSize,
  totalCount,
  onPageChange,
  disabled = false,
}: PaginationProps) {
  const { t } = useLanguage();
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const currentPage = Math.min(Math.max(page, 1), totalPages);
  const first = totalCount === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const last = Math.min(currentPage * pageSize, totalCount);
  const pages =
    totalPages <= 7
      ? Array.from({ length: totalPages }, (_, index) => index + 1)
      : Array.from(
          new Set(
            [
              1,
              currentPage - 1,
              currentPage,
              currentPage + 1,
              totalPages,
            ].filter((value) => value > 0 && value <= totalPages),
          ),
        ).sort((a, b) => a - b);
  return (
    <nav
      className="flex flex-wrap items-center justify-between gap-4 px-4.5 py-4 border-t border-border text-[13px] text-ink-muted"
      aria-label={t("pagination")}
    >
      <span className="tabular-nums" aria-live="polite">
        {t("paginationShowing", { start: first, end: last, total: totalCount })}
      </span>
      <div className="flex items-center gap-1.5">
        <IconButton
          className="size-11"
          label={t("paginationPrevious")}
          icon={<ChevronLeft size={18} />}
          disabled={disabled || currentPage === 1}
          onClick={() => onPageChange(currentPage - 1)}
        />
        {pages.map((pageNumber, index) => (
          <span key={pageNumber} className="inline-flex items-center gap-1.5">
            {index > 0 && pageNumber > pages[index - 1] + 1 && (
              <span className="px-1 text-ink-subtle" aria-hidden="true">
                …
              </span>
            )}
            <button
              type="button"
              className="min-w-11 min-h-11 px-3 border border-border rounded-lg bg-white text-ink font-display font-semibold text-xs cursor-pointer aria-[current=page]:bg-brand aria-[current=page]:border-brand aria-[current=page]:text-white hover:not-disabled:border-brand hover:not-disabled:text-brand focus-visible:outline-3 focus-visible:outline-brand/25 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-48 flex-none"
              aria-label={t("paginationPageNumber", { page: pageNumber })}
              aria-current={pageNumber === currentPage ? "page" : undefined}
              disabled={disabled || pageNumber === currentPage}
              onClick={() => onPageChange(pageNumber)}
            >
              {pageNumber}
            </button>
          </span>
        ))}
        <IconButton
          className="size-11"
          label={t("paginationNext")}
          icon={<ChevronRight size={18} />}
          disabled={disabled || !totalCount || currentPage === totalPages}
          onClick={() => onPageChange(currentPage + 1)}
        />
      </div>
    </nav>
  );
}
