import type { ReactNode } from "react";
import { cn } from "../../utils/cn";

export type ResponsiveTableColumn<Row> = {
  key: string;
  label: string;
  render: (row: Row) => ReactNode;
  className?: string;
};

type ResponsiveTableProps<Row> = {
  columns: ResponsiveTableColumn<Row>[];
  rows: Row[];
  getRowKey: (row: Row, index?: number) => string | number;
  empty: ReactNode;
  loading?: boolean;
  loadingLabel?: string;
  caption?: string;
  onRowActivate?: (row: Row) => void;
  getRowLabel?: (row: Row) => string;
};

export default function ResponsiveTable<Row>({
  columns,
  rows,
  getRowKey,
  empty,
  loading = false,
  loadingLabel,
  caption,
  onRowActivate,
  getRowLabel,
}: ResponsiveTableProps<Row>) {
  function isInteractiveTarget(target: EventTarget | null) {
    return (
      target instanceof HTMLElement &&
      Boolean(target.closest("button,a,input,select,textarea"))
    );
  }

  return (
    <div className="overflow-x-auto rounded-xl">
      <table className="w-full border-separate border-spacing-0 bg-white max-tablet:block">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead className="max-tablet:sr-only">
          <tr>
            {columns.map((column) => (
              <th
                className={cn(
                  "px-4 py-3 bg-surface-subtle border-b border-border text-ink-muted text-[10px] font-extrabold tracking-wider text-left uppercase whitespace-nowrap",
                  column.className,
                )}
                key={column.key}
                scope="col"
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="max-tablet:grid max-tablet:gap-3 max-tablet:p-3">
          {loading ? (
            <>
              <tr>
                <td colSpan={columns.length}>
                  <span className="sr-only" role="status" aria-live="polite">
                    {loadingLabel}
                  </span>
                </td>
              </tr>
              {Array.from({ length: 4 }, (_, rowIndex) => (
                <tr
                  className="[&>td]:px-4 [&>td]:py-[15px] [&>td]:border-b [&>td]:border-border-subtle [&>td>span]:block [&>td>span]:w-[72%] [&>td>span]:h-3 [&>td>span]:rounded-md [&>td>span]:bg-gradient-to-r [&>td>span]:from-slate-100 [&>td>span]:via-slate-200 [&>td>span]:to-slate-100 [&>td>span]:bg-[length:200%_100%] [&>td>span]:animate-skeleton-sweep odd:[&>td>span]:w-[54%]"
                  key={`loading-${rowIndex}`}
                  aria-hidden="true"
                >
                  {columns.map((column) => (
                    <td key={column.key}>
                      <span />
                    </td>
                  ))}
                </tr>
              ))}
            </>
          ) : (rows || []).length ? (
            (rows || []).map((row, index) => (
              <tr
                key={getRowKey(row, index)}
                className={cn(
                  "hover:bg-brand-soft/50 max-tablet:block max-tablet:w-full max-tablet:border max-tablet:border-border max-tablet:rounded-xl max-tablet:bg-white max-tablet:shadow-sm max-tablet:p-[8px_14px]",
                  onRowActivate &&
                    "cursor-pointer focus-visible:outline focus-visible:outline-3 focus-visible:outline-brand/25 focus-visible:-outline-offset-3 focus-visible:bg-brand-soft/40",
                )}
                role={onRowActivate ? "link" : undefined}
                tabIndex={onRowActivate ? 0 : undefined}
                aria-label={onRowActivate ? getRowLabel?.(row) : undefined}
                onClick={(event) => {
                  if (onRowActivate && !isInteractiveTarget(event.target))
                    onRowActivate(row);
                }}
                onKeyDown={(event) => {
                  if (
                    onRowActivate &&
                    (event.key === "Enter" || event.key === " ") &&
                    !isInteractiveTarget(event.target)
                  ) {
                    event.preventDefault();
                    onRowActivate(row);
                  }
                }}
              >
                {columns.map((column) => (
                  <td
                    className={cn(
                      "p-4 border-b border-border-subtle text-ink text-[13px] align-middle last:border-b-0 max-tablet:grid max-tablet:grid-cols-[minmax(92px,38%)_minmax(0,1fr)] max-tablet:gap-3 max-tablet:py-[9px] max-tablet:px-0 max-tablet:border-b-0 max-tablet:text-[13px] max-tablet:overflow-wrap-anywhere max-tablet:before:content-[attr(data-label)] max-tablet:before:text-ink-muted max-tablet:before:text-[10px] max-tablet:before:font-extrabold max-tablet:before:tracking-wider max-tablet:before:uppercase",
                      column.className,
                    )}
                    data-label={column.label}
                    key={column.key}
                  >
                    {column.render(row)}
                  </td>
                ))}
              </tr>
            ))
          ) : (
            <tr>
              <td
                colSpan={columns.length}
                className="p-0 border-b-0 max-tablet:block max-tablet:before:hidden"
              >
                <div className="min-h-[120px] flex items-center justify-center">
                  {empty}
                </div>
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
