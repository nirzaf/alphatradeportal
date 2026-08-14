import { useLanguage } from "../../i18n";
import { ChevronLeft, ChevronRight } from "lucide-react";
import IconButton from "./IconButton";

type PaginationProps = { page: number; pageSize: number; totalCount: number; onPageChange: (page: number) => void; disabled?: boolean };

export default function Pagination({ page, pageSize, totalCount, onPageChange, disabled = false }: PaginationProps) {
  const { t } = useLanguage();
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const currentPage = Math.min(Math.max(page, 1), totalPages);
  const first = totalCount === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const last = Math.min(currentPage * pageSize, totalCount);
  const pages = totalPages <= 7 ? Array.from({ length: totalPages }, (_, index) => index + 1) : Array.from(new Set([1, currentPage - 1, currentPage, currentPage + 1, totalPages].filter(value => value > 0 && value <= totalPages))).sort((a, b) => a - b);
  return <nav className="paginationBar" aria-label={t("pagination")}>
    <span className="paginationSummary" aria-live="polite">{t("paginationShowing", { start: first, end: last, total: totalCount })}</span>
    <div className="paginationControls">
      <IconButton className="paginationButton" label={t("paginationPrevious")} icon={<ChevronLeft size={18} />} disabled={disabled || currentPage === 1} onClick={() => onPageChange(currentPage - 1)} />
      {pages.map((pageNumber, index) => <span key={pageNumber} className="paginationPageWrap">{index > 0 && pageNumber > pages[index - 1] + 1 && <span className="paginationEllipsis" aria-hidden="true">…</span>}<button type="button" className="paginationButton paginationNumber" aria-label={t("paginationPageNumber", { page: pageNumber })} aria-current={pageNumber === currentPage ? "page" : undefined} disabled={disabled || pageNumber === currentPage} onClick={() => onPageChange(pageNumber)}>{pageNumber}</button></span>)}
      <IconButton className="paginationButton" label={t("paginationNext")} icon={<ChevronRight size={18} />} disabled={disabled || !totalCount || currentPage === totalPages} onClick={() => onPageChange(currentPage + 1)} />
    </div>
  </nav>;
}
