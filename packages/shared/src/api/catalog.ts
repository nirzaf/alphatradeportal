import { request } from "./client";
import type { components } from "./generated";
import type { CatalogFacets, Product } from "../types";

type GeneratedCatalogPage = components["schemas"]["CatalogPageResponse"];
export type CatalogListResponse = Omit<
  GeneratedCatalogPage,
  "products" | "items" | "nextCursor" | "facets" | "totalCount"
> & {
  products: Product[];
  items: Product[];
  nextCursor: string | null;
  totalCount: number | null;
  facets?: CatalogFacets | null;
};

export type CatalogQuery = {
  cursor?: string;
  limit?: number;
  search?: string;
  category?: string;
  on_offer?: boolean;
  in_stock?: boolean;
  sort?: string;
  include_facets?: boolean;
};

function buildCatalogQuery(params: CatalogQuery): string {
  const query = new URLSearchParams();
  if (params.cursor) query.set("cursor", params.cursor);
  if (params.limit) query.set("limit", String(params.limit));
  if (params.search) query.set("search", params.search);
  if (params.category) query.set("category", params.category);
  if (params.on_offer !== undefined) query.set("on_offer", String(params.on_offer));
  if (params.in_stock !== undefined) query.set("in_stock", String(params.in_stock));
  if (params.sort) query.set("sort", params.sort);
  if (params.include_facets !== undefined)
    query.set("include_facets", String(params.include_facets));
  const search = query.toString();
  return search ? `?${search}` : "";
}

export function getCatalogPage(params: CatalogQuery = {}, signal?: AbortSignal) {
  return request<CatalogListResponse>(`/catalog/v2${buildCatalogQuery(params)}`, { signal });
}

export function getCatalogProduct(productId: number, signal?: AbortSignal) {
  return request<Product>(`/catalog/${productId}`, { signal });
}
