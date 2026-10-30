import type { components } from "@alphatrade/shared";
import { request } from "@alphatrade/shared/api";

type Schemas = components["schemas"];
export type InventoryLocation = Schemas["LocationOut"];
export type LocationPage = Schemas["LocationPage"];
export type LocationCreate = Schemas["LocationCreate"];
export type LocationPatch = Schemas["LocationPatch"];
export type LocationCreated = Schemas["LocationCreated"];
export type LocationUpdated = Schemas["LocationUpdated"];

export function getLocations(
  filters: { parent?: string; search: string; page: number },
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({
    page: String(filters.page),
    limit: "25",
    include_inactive: "true",
  });
  if (filters.parent) params.set("parent_id", filters.parent);
  if (filters.search) params.set("search", filters.search);
  return request<LocationPage>(`/admin/inventory/locations?${params}`, { signal });
}
export function createLocation(body: LocationCreate, signal?: AbortSignal) {
  return request<LocationCreated>("/admin/inventory/locations", {
    method: "POST",
    body: JSON.stringify(body),
    signal,
  });
}
export function patchLocation(id: string, body: LocationPatch, signal?: AbortSignal) {
  return request<LocationUpdated>(`/admin/inventory/locations/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    signal,
  });
}

export type InventoryBalanceRow = Schemas["InventoryBalanceRow"];
export type InventoryBalancePage = Schemas["InventoryBalancePage"];
export type MovementRow = Schemas["MovementRow"];
export type MovementPage = Schemas["MovementPage"];
export type ReceiptCreate = Schemas["ReceiptCreate"];
export type TransferCreate = Schemas["TransferCreate"];
export type InventoryResult = Schemas["InventoryResult"];
export type InventoryFilters = {
  product_id?: string;
  location_id?: string;
  include_descendants?: boolean;
  initialized?: boolean;
  date_from?: string;
  date_to?: string;
  kind?: string;
  command_id?: string;
  page?: number;
  limit?: number;
};
function inventoryParams(filters: InventoryFilters, history: boolean) {
  const params = new URLSearchParams({
    page: String(filters.page ?? 1),
    limit: String(filters.limit ?? 25),
  });
  for (const key of history
    ? (["product_id", "location_id", "date_from", "date_to", "kind", "command_id"] as const)
    : (["product_id", "location_id", "include_descendants", "initialized"] as const)) {
    if (filters[key] !== undefined && filters[key] !== "") params.set(key, String(filters[key]));
  }
  return params;
}
export function getBalances(filters: InventoryFilters, signal?: AbortSignal) {
  return request<InventoryBalancePage>(
    `/admin/inventory/balances?${inventoryParams(filters, false)}`,
    { signal },
  );
}
export function getMovements(filters: InventoryFilters, signal?: AbortSignal) {
  return request<MovementPage>(`/admin/inventory/movements?${inventoryParams(filters, true)}`, {
    signal,
  });
}
export function receiveStock(body: ReceiptCreate, signal?: AbortSignal) {
  return request<InventoryResult>("/admin/inventory/receipts", {
    method: "POST",
    body: JSON.stringify(body),
    signal,
  });
}
export function transferStock(body: TransferCreate, signal?: AbortSignal) {
  return request<InventoryResult>("/admin/inventory/transfers", {
    method: "POST",
    body: JSON.stringify(body),
    signal,
  });
}

export type Adjustment = Schemas["AdjustmentOut"];
export type AdjustmentPage = Schemas["AdjustmentPage"];
export type AdjustmentCreate = Schemas["AdjustmentCreate"];
export type AdjustmentDecision = Schemas["AdjustmentDecision"];
export type AdjustmentCancel = Schemas["AdjustmentCancel"];
export function getAdjustments(status: string, page: number, signal?: AbortSignal) {
  return request<AdjustmentPage>(
    `/admin/inventory/adjustments?${new URLSearchParams({ status, page: String(page), limit: "25" })}`,
    { signal },
  );
}
export function getAdjustment(id: string, signal?: AbortSignal) {
  return request<Adjustment>(`/admin/inventory/adjustments/${id}`, { signal });
}
export function proposeAdjustment(body: AdjustmentCreate, signal?: AbortSignal) {
  return request<Adjustment>("/admin/inventory/adjustments", {
    method: "POST",
    body: JSON.stringify(body),
    signal,
    noAutomaticRetry: true,
  });
}
export function decideAdjustment(id: string, body: AdjustmentDecision, signal?: AbortSignal) {
  return request<Adjustment>(`/admin/inventory/adjustments/${id}/decision`, {
    method: "POST",
    body: JSON.stringify(body),
    signal,
    noAutomaticRetry: true,
  });
}
export function cancelAdjustment(id: string, body: AdjustmentCancel, signal?: AbortSignal) {
  return request<Adjustment>(`/admin/inventory/adjustments/${id}/cancel`, {
    method: "POST",
    body: JSON.stringify(body),
    signal,
    noAutomaticRetry: true,
  });
}

export type InventoryCount = Schemas["CountOut"];
export type CountPage = Schemas["CountPage"];
export type CountCreate = Schemas["CountCreate"];
export type CountRecord = Schemas["CountRecord"];
export type CountSubmit = Schemas["CountSubmit"];
export type CountDecision = Schemas["CountDecision"];
export type CountCancel = Schemas["CountCancel"];
export function getCounts(status: string, page: number, location?: string, signal?: AbortSignal) {
  const params = new URLSearchParams({ status, page: String(page), limit: "25" });
  if (location) params.set("location_id", location);
  return request<CountPage>(`/admin/inventory/counts?${params}`, { signal });
}
export function getCount(id: string, signal?: AbortSignal) {
  return request<InventoryCount>(`/admin/inventory/counts/${id}`, { signal });
}
export function createCount(body: CountCreate, signal?: AbortSignal) {
  return request<InventoryCount>("/admin/inventory/counts", {
    method: "POST",
    body: JSON.stringify(body),
    signal,
    noAutomaticRetry: true,
  });
}
export function recordCount(id: string, body: CountRecord, signal?: AbortSignal) {
  return request<InventoryCount>(`/admin/inventory/counts/${id}/lines`, {
    method: "PUT",
    body: JSON.stringify(body),
    signal,
    noAutomaticRetry: true,
  });
}
export function submitCount(id: string, body: CountSubmit, signal?: AbortSignal) {
  return request<InventoryCount>(`/admin/inventory/counts/${id}/submit`, {
    method: "POST",
    body: JSON.stringify(body),
    signal,
    noAutomaticRetry: true,
  });
}
export function decideCount(id: string, body: CountDecision, signal?: AbortSignal) {
  return request<InventoryCount>(`/admin/inventory/counts/${id}/decision`, {
    method: "POST",
    body: JSON.stringify(body),
    signal,
    noAutomaticRetry: true,
  });
}
export function cancelCount(id: string, body: CountCancel, signal?: AbortSignal) {
  return request<InventoryCount>(`/admin/inventory/counts/${id}/cancel`, {
    method: "POST",
    body: JSON.stringify(body),
    signal,
    noAutomaticRetry: true,
  });
}
