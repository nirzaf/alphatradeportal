import type { components } from "@alphatrade/shared";
import { request, requestFile } from "@alphatrade/shared/api";
import type { SalesFilters } from "@/components/dashboard/sales/salesState";
type Schema = components["schemas"];
export type SalesReport = Schema["SalesReport"];
export type SalesOrderReport = Schema["SalesOrderReport"];
export type SalesOptions = Schema["SalesOptions"];
export type SalesTarget = Schema["SalesTargetOut"];
export type TargetMetric = Schema["TargetMetricProgress"];
export type TargetCreate = Schema["TargetCreate"];
export type TargetPatch = Schema["TargetPatch"];
export type Attribution = Schema["SalesAttributionOut"];
export type BuyerOwner = Schema["SalesOwnerOut"];
export type AdjustmentHistory = Schema["SalesAdjustmentHistory"];
export type AdjustmentCreate = Schema["SalesAdjustmentCreate"];
export type TargetFilters = {
  period_kind: "weekly" | "monthly";
  period_start: string;
  user_id?: number;
  target_status?: "active" | "cancelled";
  page: number;
  limit: number;
};
const root = "/admin/reporting/sales";
export function salesParams(filters: SalesFilters, paged = true) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (!paged && (key === "page" || key === "limit")) continue;
    if (value === undefined || value === "") continue;
    if (Array.isArray(value)) value.forEach((status) => query.append(key, status));
    else query.set(key, String(value));
  }
  return query;
}
export const getSales = (filters: SalesFilters, signal?: AbortSignal) =>
  request<SalesReport>(`${root}?${salesParams(filters)}`, { signal });
export const getSalesOrders = (filters: SalesFilters, signal?: AbortSignal) =>
  request<SalesOrderReport>(`${root}/orders?${salesParams(filters)}`, { signal });
export const getSalesOptions = (
  search = "",
  page = 1,
  signal?: AbortSignal,
  context?: SalesFilters,
) => {
  const query = context
    ? salesParams({ ...context, segment_mode: "all", segment: undefined, page, limit: 25 })
    : new URLSearchParams({ page: String(page), limit: "25" });
  query.set("search", search);
  return request<SalesOptions>(`${root}/options?${query}`, { signal });
};
export const exportSales = (
  filters: SalesFilters,
  projection: "staff_summary" | "orders",
  signal?: AbortSignal,
) => {
  const query = salesParams(filters, false);
  query.set("projection", projection);
  return requestFile(`${root}/export?${query}`, { signal, cache: "no-store" });
};
export const getTargets = (filters: TargetFilters, signal?: AbortSignal) => {
  const q = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value !== undefined && value !== "") q.set(key, String(value));
  });
  return request<Schema["SalesTargetList"]>(`${root}-targets?${q}`, { signal });
};
export const getTarget = (id: number, signal?: AbortSignal) =>
  request<SalesTarget>(`${root}-targets/${id}`, { signal });
function command<T>(
  path: string,
  method: "POST" | "PUT" | "PATCH",
  body: unknown,
  signal?: AbortSignal,
) {
  return request<T>(path, { method, body: JSON.stringify(body), signal, noAutomaticRetry: true });
}
export const createTarget = (body: TargetCreate, signal?: AbortSignal) =>
  command<SalesTarget>(`${root}-targets`, "POST", body, signal);
export const patchTarget = (id: number, body: TargetPatch, signal?: AbortSignal) =>
  command<SalesTarget>(`${root}-targets/${id}`, "PATCH", body, signal);
export const getBuyerOwner = (id: number, signal?: AbortSignal) =>
  request<BuyerOwner>(`/admin/buyers/${id}/sales-owner`, { signal });
export const setBuyerOwner = (id: number, body: Schema["SalesOwnerUpdate"], signal?: AbortSignal) =>
  command<BuyerOwner>(`/admin/buyers/${id}/sales-owner`, "PUT", body, signal);
export const getAttribution = (id: number, signal?: AbortSignal) =>
  request<Attribution>(`/admin/orders/${id}/sales-attribution`, { signal });
export const setAttribution = (
  id: number,
  body: Schema["SalesAttributionUpdate"],
  signal?: AbortSignal,
) => command<Attribution>(`/admin/orders/${id}/sales-attribution`, "PUT", body, signal);
export const getAdjustments = (id: number, page = 1, signal?: AbortSignal) =>
  request<AdjustmentHistory>(`/admin/orders/${id}/sales-adjustments?page=${page}&limit=25`, {
    signal,
  });
export const createAdjustment = (id: number, body: AdjustmentCreate, signal?: AbortSignal) =>
  command<Schema["SalesAdjustmentOut"]>(
    `/admin/orders/${id}/sales-adjustments`,
    "POST",
    body,
    signal,
  );
export const reverseAdjustment = (
  id: number,
  adjustment: number,
  body: Schema["SalesAdjustmentReversal"],
  signal?: AbortSignal,
) =>
  command<Schema["SalesAdjustmentOut"]>(
    `/admin/orders/${id}/sales-adjustments/${adjustment}/reversal`,
    "POST",
    body,
    signal,
  );
