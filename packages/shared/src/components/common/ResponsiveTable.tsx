import type { ReactNode } from "react";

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

export default function ResponsiveTable<Row>({ columns, rows, getRowKey, empty, loading = false, loadingLabel, caption, onRowActivate, getRowLabel }: ResponsiveTableProps<Row>) {
  function isInteractiveTarget(target: EventTarget | null) {
    return target instanceof HTMLElement && Boolean(target.closest("button,a,input,select,textarea"));
  }

  return (
    <div className="overflow-x-auto rounded-xl">
      <table className="dataTable">
        {caption && <caption className="srOnly">{caption}</caption>}
        <thead>
          <tr>{columns.map(column => <th className={column.className} key={column.key} scope="col">{column.label}</th>)}</tr>
        </thead>
        <tbody>
          {loading ? (
            <>
              <tr><td colSpan={columns.length}><span className="srOnly" role="status" aria-live="polite">{loadingLabel}</span></td></tr>
              {Array.from({ length: 4 }, (_, rowIndex) => <tr className="[&>td]:px-4 [&>td]:py-[15px] [&>td]:border-b [&>td]:border-[#edf0f3] [&>td>span]:block [&>td>span]:w-[72%] [&>td>span]:h-3 [&>td>span]:rounded-[5px] [&>td>span]:bg-[linear-gradient(90deg,#edf0f4_25%,#f8f9fa_50%,#edf0f4_75%)] [&>td>span]:bg-[length:200%_100%] [&>td>span]:animate-[skeletonSweep_1.3s_ease-in-out_infinite] odd:[&>td>span]:w-[54%]" key={`loading-${rowIndex}`} aria-hidden="true">{columns.map(column => <td key={column.key}><span /></td>)}</tr>)}
            </>
          ) : rows.length ? rows.map((row, index) => (
            <tr
              key={getRowKey(row, index)}
              className={onRowActivate ? "dataTableRowAction" : undefined}
              role={onRowActivate ? "link" : undefined}
              tabIndex={onRowActivate ? 0 : undefined}
              aria-label={onRowActivate ? getRowLabel?.(row) : undefined}
              onClick={event => {
                if (onRowActivate && !isInteractiveTarget(event.target)) onRowActivate(row);
              }}
              onKeyDown={event => {
                if (onRowActivate && (event.key === "Enter" || event.key === " ") && !isInteractiveTarget(event.target)) {
                  event.preventDefault();
                  onRowActivate(row);
                }
              }}
            >
              {columns.map(column => <td className={column.className} data-label={column.label} key={column.key}>{column.render(row)}</td>)}
            </tr>
          )) : (
            <tr><td colSpan={columns.length}><div className="empty">{empty}</div></td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
