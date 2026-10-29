export type SalesBasis = "delivered_sales" | "order_activity";
export const salesStatuses = [
  "submitted",
  "approved",
  "processing",
  "dispatched",
  "delivered",
  "rejected",
  "cancelled",
] as const;
export type SalesStatus = (typeof salesStatuses)[number];
export type SalesFilters = {
  basis: SalesBasis;
  date_from: string;
  date_to: string;
  currency: string;
  sales_owner_id?: number;
  unassigned_only: boolean;
  segment_mode: "all" | "value" | "unclassified";
  segment?: string;
  status: SalesStatus[];
  page: number;
  limit: number;
  sort: string;
};
export function colomboToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  return ["year", "month", "day"].map((key) => parts.find((p) => p.type === key)?.value).join("-");
}
export function validDate(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
  );
}
export function periodStart(kind: "weekly" | "monthly", date = colomboToday()) {
  if (!validDate(date)) return "";
  if (kind === "monthly") return `${date.slice(0, 7)}-01`;
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}
export function periodEnd(kind: "weekly" | "monthly", start: string) {
  if (!validDate(start)) return "";
  const day = new Date(`${start}T00:00:00Z`);
  if (kind === "weekly") day.setUTCDate(day.getUTCDate() + 7);
  else day.setUTCMonth(day.getUTCMonth() + 1);
  return day.toISOString().slice(0, 10);
}
function positive(value: string | null, fallback = 1) {
  const n = Number(value);
  return value && /^\d+$/.test(value) && Number.isSafeInteger(n) && n > 0 ? n : fallback;
}
export function readSalesQuery(params: URLSearchParams, today = colomboToday()) {
  const kind = params.get("targetKind") === "weekly" ? "weekly" : "monthly";
  const from = `${today.slice(0, 7)}-01`;
  const end = new Date(`${from}T00:00:00Z`);
  end.setUTCMonth(end.getUTCMonth() + 1);
  end.setUTCDate(0);
  const basis: SalesBasis =
    params.get("salesBasis") === "order_activity" ? "order_activity" : "delivered_sales";
  const owner = positive(params.get("salesOwner"), 0);
  const mode = params.get("salesSegmentMode");
  const segmentMode = mode === "value" || mode === "unclassified" ? mode : "all";
  const filters: SalesFilters = {
    basis,
    date_from: params.get("salesFrom") ?? from,
    date_to: params.get("salesTo") ?? end.toISOString().slice(0, 10),
    currency: (params.get("salesCurrency") ?? "LKR").toUpperCase(),
    ...(owner ? { sales_owner_id: owner } : {}),
    unassigned_only: params.get("salesUnassigned") === "true",
    segment_mode: segmentMode,
    ...(segmentMode === "value" ? { segment: params.get("salesSegment") ?? "" } : {}),
    status: [
      ...new Set(
        params
          .getAll("salesStatus")
          .flatMap((v) => v.split(","))
          .filter((v): v is SalesStatus => salesStatuses.includes(v as SalesStatus)),
      ),
    ].sort(),
    page: positive(params.get("salesPage")),
    limit: 25,
    sort: [
      "staff_name",
      "net_sales_value",
      "order_count",
      "-staff_name",
      "-net_sales_value",
      "-order_count",
    ].includes(params.get("salesSort") ?? "")
      ? params.get("salesSort")!
      : "staff_name",
  };
  const requested = params.get("targetPeriod") ?? periodStart(kind, today);
  return {
    tab: params.get("salesTab") === "targets" ? ("targets" as const) : ("reports" as const),
    filters,
    targetKind: kind as "weekly" | "monthly",
    targetPeriod: requested,
    targetPage: positive(params.get("targetPage")),
    targetOwner: positive(params.get("targetOwner"), 0),
    targetStatus:
      params.get("targetStatus") === "active" || params.get("targetStatus") === "cancelled"
        ? params.get("targetStatus")!
        : "",
  };
}
export function salesFilterIssue(f: SalesFilters) {
  if (
    !validDate(f.date_from) ||
    !validDate(f.date_to) ||
    f.date_from > f.date_to ||
    (Date.parse(f.date_to) - Date.parse(f.date_from)) / 86400000 >= 366
  )
    return "salesInvalidPeriod" as const;
  if (
    (f.sales_owner_id && f.unassigned_only) ||
    (f.basis === "delivered_sales" && f.status.some((s) => s !== "delivered"))
  )
    return "salesIncompatible" as const;
  if (!/^[A-Z]{3}$/.test(f.currency) || (f.segment_mode === "value" && !f.segment?.trim()))
    return "salesInvalidFilter" as const;
  return null;
}
/** Formatting uses integer strings throughout, including totals above Number.MAX_SAFE_INTEGER. */
export function exactNumber(value: string | null | undefined, language = "en", places?: number) {
  if (value == null || !/^-?\d+(\.\d+)?$/.test(value)) return "—";
  const [integer, fraction = ""] = value.split(".");
  const sign = integer.startsWith("-") ? "-" : "";
  const digits = integer.replace("-", "");
  const locale = language === "en" ? "en-LK" : `${language}-LK`;
  const grouped = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(
    BigInt(digits),
  );
  const decimal =
    new Intl.NumberFormat(locale).formatToParts(1.1).find((p) => p.type === "decimal")?.value ??
    ".";
  const tail = places === undefined ? fraction : fraction.padEnd(places, "0");
  return `${sign}${grouped}${tail ? decimal + tail : ""}`;
}
export function validMoney(value: string, positiveOnly = true) {
  return /^(0|[1-9]\d{0,11})(\.\d{1,2})?$/.test(value) && (!positiveOnly || /[1-9]/.test(value));
}
export function validPieces(value: string) {
  return /^[1-9]\d*$/.test(value) && BigInt(value) <= 2147483647n;
}
export function visualPercent(percent: string | null) {
  return percent !== null && /^\d+(\.\d+)?$/.test(percent)
    ? Math.min(100, Math.max(0, Number(percent)))
    : 0;
}
