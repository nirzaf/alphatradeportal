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
};

export default function ResponsiveTable<Row>({ columns, rows, getRowKey, empty, loading = false, loadingLabel, caption }: ResponsiveTableProps<Row>) {
  return (
    <div className="responsiveTableWrap">
      <table className="dataTable">
        {caption && <caption className="srOnly">{caption}</caption>}
        <thead>
          <tr>{columns.map(column => <th className={column.className} key={column.key} scope="col">{column.label}</th>)}</tr>
        </thead>
        <tbody>
          {loading ? (
            <>
              <tr><td colSpan={columns.length}><span className="srOnly" role="status" aria-live="polite">{loadingLabel}</span></td></tr>
              {Array.from({ length: 4 }, (_, rowIndex) => <tr className="skeletonTableRow" key={`loading-${rowIndex}`} aria-hidden="true">{columns.map(column => <td key={column.key}><span /></td>)}</tr>)}
            </>
          ) : rows.length ? rows.map((row, index) => (
            <tr key={getRowKey(row, index)}>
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
