import { useEffect, useId, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  AccessState,
  Dialog,
  Pagination,
  ResponsiveTable,
  useLanguage,
  localizeStatus,
} from "@alphatrade/shared";
import { exportSales, getSales, getSalesOptions, getSalesOrders } from "@/api/sales";
import {
  salesReportErrorKey,
  useSalesAccess,
  useSalesCommand,
  useSalesQuery,
} from "@/hooks/useSalesData";
import { updateAdminQuery, type AdminQueryUpdate } from "../adminDashboardQuery";
import {
  colomboToday,
  exactNumber,
  readSalesQuery,
  salesFilterIssue,
  salesStatuses,
  type SalesFilters,
} from "./salesState";
import {
  buttonClass,
  cardClass,
  controlClass,
  Field,
  SalesError,
  StaffPicker,
} from "./SalesControls";
import TargetsTab from "./TargetsTab";

type Update = (updates: Record<string, AdminQueryUpdate>) => void;
const exportErrorKey = (error: unknown) =>
  error instanceof Error && error.message === "SALES_EXPORT_START_FAILED"
    ? "salesExportStartFailed"
    : salesReportErrorKey(error, true);
export default function SalesSection({
  onOpenOrder,
  onDirtyChange,
}: {
  onOpenOrder: (id: number) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const access = useSalesAccess();
  if (!access.can("reports.read"))
    return (
      <AccessState
        state={
          access.state === "loading"
            ? "loading"
            : access.state === "unavailable"
              ? "unavailable"
              : "denied"
        }
      />
    );
  return (
    <SalesContent key={access.context} onOpenOrder={onOpenOrder} onDirtyChange={onDirtyChange} />
  );
}
function SalesContent({
  onOpenOrder,
  onDirtyChange,
}: {
  onOpenOrder: (id: number) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t } = useLanguage();
  const location = useLocation();
  const navigate = useNavigate();
  const state = readSalesQuery(new URLSearchParams(location.search));
  const update: Update = (updates) => {
    const query = updateAdminQuery(location.search, updates);
    navigate({ pathname: location.pathname, search: query ? `?${query}` : "" });
  };
  return (
    <div className="space-y-5">
      <header>
        <h1 className="font-display text-2xl font-extrabold text-ink">{t("salesTitle")}</h1>
        <p className="mt-1 text-sm text-slate-600">{t("salesTimezone")}</p>
      </header>
      <nav aria-label={t("salesTitle")} className="flex flex-wrap gap-2">
        {(["reports", "targets"] as const).map((tab) => (
          <button
            key={tab}
            className={buttonClass}
            type="button"
            aria-current={state.tab === tab ? "page" : undefined}
            onClick={() => update({ salesTab: tab })}
          >
            {t(tab === "reports" ? "salesReports" : "salesTargets")}
          </button>
        ))}
      </nav>
      {state.tab === "reports" ? (
        <ReportsTab filters={state.filters} update={update} onOpenOrder={onOpenOrder} />
      ) : (
        <TargetsTab state={state} update={update} onDirtyChange={onDirtyChange} />
      )}
    </div>
  );
}
function ReportsTab({
  filters: f,
  update,
  onOpenOrder,
}: {
  filters: SalesFilters;
  update: Update;
  onOpenOrder: (id: number) => void;
}) {
  const { t, language } = useLanguage();
  const access = useSalesAccess();
  const issue = salesFilterIssue(f);
  const query = useSalesQuery(
    "report",
    f,
    (signal) => getSales(f, signal),
    ["reports.read"],
    !issue,
  );
  const [segmentSearch, setSegmentSearch] = useState("");
  const [segmentPage, setSegmentPage] = useState(1);
  const options = useSalesQuery(
    "segment-options",
    {
      segmentSearch,
      segmentPage,
      filters: { ...f, segment_mode: "all", segment: undefined, page: segmentPage },
    },
    (signal) => getSalesOptions(segmentSearch, segmentPage, signal, f),
    ["reports.read"],
    !issue,
  );
  const [projection, setProjection] = useState<"staff_summary" | "orders">("staff_summary");
  const download = useSalesCommand(exportErrorKey, JSON.stringify([f, projection]));
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const drillOwner = params.get("salesDrillOwner");
  const drill = drillOwner !== null && access.can("orders.read");
  const urls = useRef(new Set<string>());
  useEffect(() => {
    const active = urls.current;
    return () => {
      active.forEach((url) => URL.revokeObjectURL(url));
      active.clear();
    };
  }, []);
  const filter = (updates: Record<string, AdminQueryUpdate>) =>
    update({ ...updates, salesPage: 1, salesDrillOwner: undefined, salesOrderPage: undefined });
  const readError = query.error ? salesReportErrorKey(query.error) : null;
  const data = !readError || readError === "salesUnavailable" ? query.data : undefined;
  const invalidPeriod =
    issue === "salesInvalidPeriod" ||
    readError === "salesInvalidPeriod" ||
    download.error === "salesInvalidPeriod";
  const dateErrorId = useId();
  const value = (n: string | null | undefined, money = false) =>
    `${money ? `${f.currency} ` : ""}${exactNumber(n, language, money ? 2 : undefined)}`;
  const exportFile = () => {
    void download.run(
      "reports.export",
      (signal) => exportSales(f, projection, signal),
      (file) => {
        let url: string | undefined;
        try {
          const createdUrl = URL.createObjectURL(file.blob);
          url = createdUrl;
          urls.current.add(createdUrl);
          const a = document.createElement("a");
          a.href = createdUrl;
          a.download =
            (file.filename
              ? Array.from(file.filename, (char) =>
                  char.charCodeAt(0) < 32 || char === "/" || char === "\\" ? "_" : char,
                ).join("")
              : null) || `sales-${colomboToday()}.csv`;
          try {
            document.body.append(a);
            a.click();
          } finally {
            a.remove();
          }
          window.setTimeout(() => {
            URL.revokeObjectURL(createdUrl);
            urls.current.delete(createdUrl);
          }, 0);
        } catch {
          if (url) {
            URL.revokeObjectURL(url);
            urls.current.delete(url);
          }
          throw new Error("SALES_EXPORT_START_FAILED");
        }
      },
      false,
    );
  };
  return (
    <>
      <section className={cardClass} aria-label={t("salesReports")}>
        <p className="text-sm text-slate-600">{t("salesBasisHelp")}</p>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <Field label={t("salesBasis")}>
            <select
              className={controlClass}
              value={f.basis}
              onChange={(e) => filter({ salesBasis: e.target.value })}
            >
              <option value="delivered_sales">{t("salesDelivered")}</option>
              <option value="order_activity">{t("salesActivity")}</option>
            </select>
          </Field>
          <Field label={t("salesFrom")}>
            <input
              className={controlClass}
              type="date"
              value={f.date_from}
              aria-invalid={invalidPeriod || undefined}
              aria-describedby={invalidPeriod ? dateErrorId : undefined}
              onChange={(e) => filter({ salesFrom: e.target.value })}
            />
          </Field>
          <Field label={t("salesTo")}>
            <input
              className={controlClass}
              type="date"
              value={f.date_to}
              aria-invalid={invalidPeriod || undefined}
              aria-describedby={invalidPeriod ? dateErrorId : undefined}
              onChange={(e) => filter({ salesTo: e.target.value })}
            />
          </Field>
          <StaffPicker
            value={f.unassigned_only ? "" : String(f.sales_owner_id ?? "")}
            onChange={(owner) => filter({ salesOwner: owner, salesUnassigned: false })}
          />
          <div className="space-y-2">
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={f.unassigned_only}
                onChange={(e) =>
                  filter({ salesUnassigned: e.target.checked, salesOwner: undefined })
                }
              />
              {t("salesUnassigned")}
            </label>
            <Field label={t("salesCurrency")}>
              <input
                className={controlClass}
                maxLength={3}
                value={f.currency}
                onChange={(e) => filter({ salesCurrency: e.target.value.toUpperCase() })}
              />
            </Field>
          </div>
          <div className="space-y-2">
            <Field label={t("salesSegment")}>
              <select
                className={controlClass}
                value={f.segment_mode === "value" ? `value:${f.segment}` : f.segment_mode}
                onChange={(e) =>
                  filter({
                    salesSegmentMode: ["all", "unclassified"].includes(e.target.value)
                      ? e.target.value
                      : "value",
                    salesSegment: e.target.value.startsWith("value:")
                      ? e.target.value.slice(6)
                      : undefined,
                  })
                }
              >
                <option value="all">{t("salesAllSegments")}</option>
                <option value="unclassified">{t("salesUnclassified")}</option>
                {f.segment_mode === "value" &&
                  !options.data?.segments.some((s) => s.key === f.segment) && (
                    <option value={`value:${f.segment}`}>{f.segment}</option>
                  )}
                {options.data?.segments.map((s) => (
                  <option key={s.key} value={`value:${s.key}`}>
                    {s.label}
                  </option>
                ))}
              </select>
            </Field>
            <input
              aria-label={t("salesSegment")}
              className={controlClass}
              type="search"
              value={segmentSearch}
              maxLength={80}
              onChange={(e) => {
                setSegmentSearch(e.target.value);
                setSegmentPage(1);
              }}
            />
            {!issue && options.isError && (
              <SalesError message={salesReportErrorKey(options.error)} />
            )}
            {options.data && options.data.segment_total_count > 25 && (
              <Pagination
                page={segmentPage}
                pageSize={25}
                totalCount={options.data.segment_total_count}
                onPageChange={setSegmentPage}
              />
            )}
          </div>
          <Field label={t("filterByStatus")}>
            <select
              className={controlClass}
              value={f.status.join(",")}
              onChange={(e) => filter({ salesStatus: e.target.value })}
            >
              <option value="">{t("allStatuses")}</option>
              {f.status.length > 1 && (
                <option value={f.status.join(",")}>
                  {f.status.map((s) => localizeStatus(s, language)).join(", ")}
                </option>
              )}
              {salesStatuses.map((s) => (
                <option
                  key={s}
                  value={s}
                  disabled={f.basis === "delivered_sales" && s !== "delivered"}
                >
                  {localizeStatus(s, language)}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("salesSort")}>
            <select
              className={controlClass}
              value={f.sort}
              onChange={(e) => filter({ salesSort: e.target.value })}
            >
              <option value="staff_name">{t("salesOwner")}</option>
              <option value="net_sales_value">{t("salesDelivered")}</option>
              <option value="order_count">{t("salesCount")}</option>
            </select>
          </Field>
        </div>
        <SalesError id={dateErrorId} message={invalidPeriod ? "salesInvalidPeriod" : issue} />
        <div className="flex flex-wrap items-end gap-3">
          <button
            className={buttonClass}
            disabled={!!issue || query.isFetching}
            onClick={() => void query.refetch()}
          >
            {t("refresh")}
          </button>
          {access.exportable && (
            <>
              <Field label={t("salesProjection")}>
                <select
                  className={controlClass}
                  value={projection}
                  onChange={(e) => setProjection(e.target.value as typeof projection)}
                >
                  <option value="staff_summary">{t("salesStaffSummary")}</option>
                  {access.can("orders.read") && <option value="orders">{t("orders")}</option>}
                </select>
              </Field>
              <button
                className={buttonClass}
                disabled={!!issue || download.pending}
                onClick={exportFile}
              >
                {t(download.pending ? "loading" : "salesExport")}
              </button>
              {download.pending && (
                <button className={buttonClass} onClick={download.cancel}>
                  {t("cancel")}
                </button>
              )}
            </>
          )}
        </div>
        <p className="text-sm text-slate-600">{t("salesExportHelp")}</p>
        <SalesError message={download.error === "salesInvalidPeriod" ? null : download.error} />
      </section>
      {query.isPending && !issue && <p role="status">{t("loading")}</p>}
      {readError && readError !== "salesInvalidPeriod" && (
        <p role="alert" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
          {data ? `${t("salesStale")} ${data.as_of_utc}` : t(readError)}
        </p>
      )}
      {data && (
        <>
          <p className="text-sm text-slate-600">
            {data.period.date_from} – {data.period.date_to} · {data.period.timezone} ·{" "}
            {t("salesAsOf")}: {data.as_of_utc}
          </p>
          <Coverage coverage={data.coverage} />
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              [t("salesCount"), String(data.summary.order_count)],
              [
                t(f.basis === "delivered_sales" ? "salesDelivered" : "salesOrderedValue"),
                value(
                  f.basis === "delivered_sales"
                    ? data.summary.net_sales_value
                    : data.summary.ordered_value,
                  true,
                ),
              ],
              [
                t("salesPieces"),
                value(
                  f.basis === "order_activity"
                    ? data.summary.ordered_base_pieces
                    : data.summary.net_base_pieces,
                ),
              ],
              [
                t(f.basis === "delivered_sales" ? "salesReductions" : "salesCommercialValue"),
                value(
                  f.basis === "delivered_sales"
                    ? data.summary.value_reductions
                    : data.summary.commercial_order_value,
                  true,
                ),
              ],
            ].map(([label, number]) => (
              <div key={label} className={cardClass}>
                <p className="text-sm text-slate-600">{label}</p>
                <strong className="block break-words text-xl tabular-nums text-ink">
                  {number}
                </strong>
              </div>
            ))}
          </div>
          {(!data.coverage.value_complete || !data.coverage.quantity_complete) && (
            <p className="text-sm">
              {t("salesKnown")}:{" "}
              {value(
                f.basis === "order_activity"
                  ? data.summary.ordered_value
                  : data.summary.known_net_sales_value,
                true,
              )}{" "}
              ·{" "}
              {value(
                f.basis === "order_activity"
                  ? data.summary.known_ordered_base_pieces
                  : data.summary.known_net_base_pieces,
              )}{" "}
              {t("salesPieces")}
            </p>
          )}
          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <ResponsiveTable
              caption={t("salesStaffSummary")}
              rows={data.rows}
              getRowKey={(r) => r.sales_owner_id ?? "unassigned"}
              empty={<p className="p-5">{t("salesEmpty")}</p>}
              columns={[
                {
                  key: "staff",
                  label: t("salesOwner"),
                  render: (r) => (
                    <span>
                      {r.sales_owner_id === null ? t("salesUnassigned") : r.staff_name}
                      {r.sales_owner_id !== null && r.account_status !== "active" && (
                        <small className="block">{t("salesInactive")}</small>
                      )}
                    </span>
                  ),
                },
                { key: "count", label: t("salesCount"), render: (r) => r.order_count },
                {
                  key: "value",
                  label: t(f.basis === "delivered_sales" ? "salesDelivered" : "salesOrderedValue"),
                  render: (r) => (
                    <span>
                      {value(
                        f.basis === "delivered_sales" ? r.net_sales_value : r.ordered_value,
                        true,
                      )}
                      {!r.coverage.value_complete && (
                        <small className="block">
                          {t("salesKnown")}:{" "}
                          {value(
                            f.basis === "order_activity"
                              ? r.ordered_value
                              : r.known_net_sales_value,
                            true,
                          )}
                        </small>
                      )}
                    </span>
                  ),
                },
                {
                  key: "pieces",
                  label: t("salesPieces"),
                  render: (r) => (
                    <span>
                      {value(
                        f.basis === "order_activity" ? r.ordered_base_pieces : r.net_base_pieces,
                      )}
                      {!r.coverage.quantity_complete && (
                        <small className="block">{t("salesIncomplete")}</small>
                      )}
                    </span>
                  ),
                },
                ...(access.can("orders.read")
                  ? [
                      {
                        key: "orders",
                        label: t("orders"),
                        render: (r: SalesReportRow) => (
                          <button
                            className={buttonClass}
                            onClick={() =>
                              update({
                                salesDrillOwner: r.sales_owner_id ?? "unassigned",
                                salesOrderPage: 1,
                              })
                            }
                          >
                            {t("orders")}
                          </button>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
            <Pagination
              page={data.page}
              pageSize={data.limit}
              totalCount={data.total_count}
              onPageChange={(page) => update({ salesPage: page })}
              disabled={query.isFetching}
            />
          </section>
        </>
      )}
      {drill && (
        <SalesDrill
          filters={{
            ...f,
            sales_owner_id: drillOwner !== "unassigned" ? Number(drillOwner) : undefined,
            unassigned_only: drillOwner === "unassigned",
            page: Math.max(1, Number(params.get("salesOrderPage")) || 1),
          }}
          onPage={(page) => update({ salesOrderPage: page })}
          onClose={() => update({ salesDrillOwner: undefined, salesOrderPage: undefined })}
          onOpenOrder={onOpenOrder}
        />
      )}
    </>
  );
}
type SalesReportRow = import("@/api/sales").SalesReport["rows"][number];
export function Coverage({
  coverage: c,
}: {
  coverage: import("@/api/sales").SalesReport["coverage"];
}) {
  const { t } = useLanguage();
  return (
    <div className="space-y-2">
      {(!c.value_complete || !c.quantity_complete || c.undated_delivered_order_count > 0) && (
        <p
          role="status"
          className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"
        >
          {t("salesIncomplete")}
        </p>
      )}
      <details className="text-sm text-slate-600">
        <summary className="min-h-11 cursor-pointer py-3">{t("salesCoverage")}</summary>
        <dl className="grid gap-2 sm:grid-cols-3">
          {[
            [t("salesUnknownFulfillment"), c.unknown_fulfillment_line_count],
            [t("salesUnknownPieces"), c.unknown_piece_composition_line_count],
            [t("salesUndated"), c.undated_delivered_order_count],
          ].map(([label, count]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{count}</dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  );
}
function SalesDrill({
  filters,
  onPage,
  onClose,
  onOpenOrder,
}: {
  filters: SalesFilters;
  onPage: (page: number) => void;
  onClose: () => void;
  onOpenOrder: (id: number) => void;
}) {
  const { t, language } = useLanguage();
  const query = useSalesQuery(
    "order-report",
    filters,
    (signal) => getSalesOrders(filters, signal),
    ["reports.read", "orders.read"],
  );
  const error = query.error ? salesReportErrorKey(query.error) : null;
  const data = !error || error === "salesUnavailable" ? query.data : undefined;
  return (
    <Dialog
      title={t("orders")}
      kicker={t("salesReports")}
      closeLabel={t("close")}
      onClose={onClose}
    >
      <p className="mb-3 text-sm">
        {filters.date_from} – {filters.date_to} · {t("salesTimezone")}
      </p>
      {query.isPending && <p role="status">{t("loading")}</p>}
      {error && (
        <>
          <SalesError message={error} />
          <button
            type="button"
            className={buttonClass}
            onClick={() => void query.refetch()}
            disabled={query.isFetching}
          >
            {t("refresh")}
          </button>
        </>
      )}
      {data && (
        <>
          <ResponsiveTable
            caption={t("orders")}
            rows={data.rows}
            getRowKey={(r) => r.order_id}
            empty={<p>{t("salesEmpty")}</p>}
            columns={[
              {
                key: "order",
                label: t("orders"),
                render: (r) => (
                  <button className={buttonClass} onClick={() => onOpenOrder(r.order_id)}>
                    #{r.order_number}
                  </button>
                ),
              },
              {
                key: "status",
                label: t("filterByStatus"),
                render: (r) => localizeStatus(r.status, language),
              },
              {
                key: "segment",
                label: t("salesSegment"),
                render: (r) => r.segment_label ?? t("salesUnclassified"),
              },
              {
                key: "value",
                label: t(
                  filters.basis === "delivered_sales" ? "salesDelivered" : "salesOrderedValue",
                ),
                render: (r) =>
                  `${filters.currency} ${exactNumber(filters.basis === "delivered_sales" ? r.net_sales_value : r.ordered_value, language, 2)}`,
              },
              {
                key: "pieces",
                label: t("salesPieces"),
                render: (r) =>
                  exactNumber(
                    filters.basis === "order_activity" ? r.ordered_base_pieces : r.net_base_pieces,
                    language,
                  ),
              },
            ]}
          />
          <Pagination
            page={data.page}
            pageSize={data.limit}
            totalCount={data.total_count}
            onPageChange={onPage}
          />
        </>
      )}
    </Dialog>
  );
}
