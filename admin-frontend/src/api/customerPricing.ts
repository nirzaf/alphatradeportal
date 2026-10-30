import type { components } from "@alphatrade/shared";
import { request } from "@alphatrade/shared/api";
type S = components["schemas"];
export type PriceCategory = S["CustomerCategoryOut"];
export type BuyerCategory = S["BuyerCategoryOut"];
export type CategoryCommand =
  | { action: "create"; body: S["CustomerCategoryCreate"] }
  | { action: "edit"; id: string; body: S["CustomerCategoryPatch"] }
  | { action: "assign"; id: string; body: S["BuyerCategoryPut"] };
export function getPriceCategories(search: string, page: number, signal?: AbortSignal) {
  const params = new URLSearchParams({
    search,
    page: String(page),
    limit: "25",
    include_inactive: "true",
  });
  return request<S["CustomerCategoryPage"]>(`/admin/customer-categories?${params}`, { signal });
}
export function getPricingBuyers(search: string, page: number, signal?: AbortSignal) {
  const params = new URLSearchParams({ search, page: String(page), limit: "25" });
  return request<S["PricingBuyerPage"]>(`/admin/customer-categories/buyers?${params}`, { signal });
}
export function getBuyerCategory(id: string, signal?: AbortSignal) {
  return request<BuyerCategory>(`/admin/buyers/${id}/price-category`, { signal });
}
export function executeCategory(command: CategoryCommand, signal?: AbortSignal) {
  if (command.action === "assign")
    return request<S["BuyerCategoryResult"]>(`/admin/buyers/${command.id}/price-category`, {
      method: "PUT",
      body: JSON.stringify(command.body),
      signal,
      noAutomaticRetry: true,
    });
  if (command.action === "edit")
    return request<S["CustomerCategoryUpdated"]>(`/admin/customer-categories/${command.id}`, {
      method: "PATCH",
      body: JSON.stringify(command.body),
      signal,
      noAutomaticRetry: true,
    });
  return request<S["CustomerCategoryCreated"]>("/admin/customer-categories", {
    method: "POST",
    body: JSON.stringify(command.body),
    signal,
    noAutomaticRetry: true,
  });
}

export function getPriceCategory(id: string, signal?: AbortSignal) {
  return request<PriceCategory>(`/admin/customer-categories/${id}`, { signal });
}
