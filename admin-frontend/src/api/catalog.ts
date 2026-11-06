import { request, requestFile, requestFormData } from "@alphatrade/shared/api";
import type {
  LocalizedProductValues,
  ProductImageAsset,
  LocalizedCategoryValues,
  PriceUnit,
} from "@alphatrade/shared";
import type { components } from "@alphatrade/shared/api/generated";

type AdminProductWire = components["schemas"]["AdminProductDetailResponse"];
type DefaultProductFields =
  | "description"
  | "reservedStock"
  | "show_stock_to_buyers"
  | "showStockToBuyers"
  | "additionalCategoryIds"
  | "min"
  | "increment"
  | "featuredRank"
  | "offerStatus"
  | "piecesPerUnit"
  | "customUnitLabel";
export type AdminProductDetail = Omit<
  AdminProductWire,
  "localized" | "imageAssets" | DefaultProductFields
> &
  Partial<Pick<AdminProductWire, DefaultProductFields>> & {
    localized?: LocalizedProductValues | null;
    imageAssets?: ProductImageAsset[];
  };
type CreateWire = components["schemas"]["app__modules__catalog__products_router__ProductCreate"];
type CreateDefaults =
  | "description"
  | "additional_category_ids"
  | "pack"
  | "price_unit"
  | "stock"
  | "active"
  | "minimum_order"
  | "order_increment"
  | "featured_rank"
  | "show_stock_to_buyers";
// Omitted or blank SKUs are generated server-side; explicit values are strings.
export type ProductCreateDto = Omit<CreateWire, CreateDefaults | "sku"> &
  Partial<Pick<CreateWire, CreateDefaults>> & { sku?: string };
export type ProductPatchDto = Omit<
  components["schemas"]["ProductPatch"],
  "expected_updated_at" | "low_stock_threshold"
> & {
  expected_updated_at: string;
  low_stock_threshold?: number | null;
};
export type ProductReplaceDto = Omit<
  components["schemas"]["ProductReplace"],
  "expected_updated_at"
> & { expected_updated_at: string };

export type StagedProductUpload = components["schemas"]["StagedUploadOut"];
type ProductUploadWire = components["schemas"]["UploadResponse"];
export type ProductUploadResponse = Omit<ProductUploadWire, "ok"> & { ok: boolean };
type BulkMutationResponse = components["schemas"]["BulkMutationResponse"];
export type AdminProductListResponse = Omit<
  components["schemas"]["AdminProductListResponse"],
  "items"
> & { items: AdminProductDetail[] };

export function downloadCatalog(signal?: AbortSignal) {
  return requestFile("/admin/products/export", { signal, cache: "no-store" });
}

// A blank SKU means "generate one", so it is left out of the payload entirely
// instead of being sent as "". An explicit SKU is sent trimmed. Key order is
// preserved so the wire body stays stable for an explicit SKU.
function normalizeSkuForWire<T extends { sku?: string | null }>(row: T): T {
  const sku = row.sku?.trim() ?? "";
  if (sku) return { ...row, sku };
  const withoutSku = { ...row };
  delete withoutSku.sku;
  return withoutSku;
}

export function upsertProduct(product: ProductCreateDto) {
  return request<{ ok: boolean; product: AdminProductDetail }>("/admin/products", {
    method: "POST",
    body: JSON.stringify(normalizeSkuForWire(product)),
  });
}

export function bulkImportProducts(
  products: Array<{
    sku?: string;
    name: string;
    category: string;
    pack: string;
    price: number;
    price_unit?: PriceUnit;
    stock: number;
    additional_category_ids?: number[];
  }>,
) {
  return request<BulkMutationResponse>("/admin/catalog", {
    method: "PUT",
    body: JSON.stringify({ products: products.map((row) => normalizeSkuForWire(row)) }),
  });
}

export async function uploadProductImage(
  file: File,
  signal?: AbortSignal,
): Promise<ProductUploadResponse> {
  const formData = new FormData();
  formData.append("file", file);
  return requestFormData<ProductUploadWire>("/admin/upload/product-image", formData, {
    signal,
  }).then((response) => ({ ...response, ok: response.ok ?? true }));
}

export async function uploadProductImages(
  files: File[],
  signal?: AbortSignal,
): Promise<ProductUploadResponse> {
  const formData = new FormData();
  files.forEach((file) => formData.append("files", file));
  return requestFormData<ProductUploadWire>("/admin/upload/product-images", formData, {
    signal,
  }).then((response) => ({ ...response, ok: response.ok ?? true }));
}

export function releaseProductUploads(uploadIds: string[]) {
  return request<{ ok: boolean; released: number }>("/admin/upload/product-images/release", {
    method: "POST",
    body: JSON.stringify({ upload_ids: uploadIds }),
  });
}

export function getProductDetail(productId: number, signal?: AbortSignal) {
  return request<AdminProductDetail>(`/admin/products/${productId}`, { signal });
}

export function listAdminProducts(
  filters: {
    page?: number;
    search?: string;
    category?: string;
    inStock?: boolean;
    activity?: "active" | "archived" | "all";
  } = {},
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({
    page: String(filters.page ?? 1),
    limit: "10",
    activity: filters.activity ?? "active",
  });
  if (filters.search) params.set("search", filters.search);
  if (filters.category) params.set("category", filters.category);
  if (filters.inStock) params.set("in_stock", "true");
  return request<AdminProductListResponse>(`/admin/products?${params}`, { signal });
}

export function checkSkuAvailability(sku: string, signal?: AbortSignal, excludeProductId?: number) {
  const query = `sku=${encodeURIComponent(sku)}${
    excludeProductId === undefined ? "" : `&exclude_product_id=${excludeProductId}`
  }`;
  return request<{ available: boolean }>(`/admin/products/sku-availability?${query}`, { signal });
}

export function patchProduct(productId: number, updates: ProductPatchDto) {
  return request<{ ok: boolean; product: AdminProductDetail }>(`/admin/products/${productId}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  });
}

export function correctSellingUnit(
  productId: number,
  correction: components["schemas"]["SellingUnitCorrection"],
) {
  return request<{ ok: boolean; product: AdminProductDetail }>(
    `/admin/products/${productId}/selling-unit-correction`,
    { method: "POST", body: JSON.stringify(correction) },
  );
}

export function queueImageEnhancements(
  productId: number,
  options: { image_ids?: number[]; force?: boolean } = {},
) {
  return request<{ ok: boolean; queued: number; message?: string; items: ProductImageAsset[] }>(
    `/admin/products/${productId}/image-enhancements`,
    {
      method: "POST",
      body: JSON.stringify(options),
    },
  );
}

export function getImageEnhancements(productId: number, signal?: AbortSignal) {
  return request<{ items: ProductImageAsset[] }>(
    `/admin/products/${productId}/image-enhancements`,
    { signal },
  );
}

export function updateProductStatus(
  productId: number,
  active: boolean,
  reason?: string,
  expected_updated_at?: string | null,
) {
  return request<{ ok: boolean; product: AdminProductDetail }>(
    `/admin/products/${productId}/status`,
    {
      method: "PATCH",
      body: JSON.stringify({
        active,
        ...(reason ? { reason } : {}),
        ...(expected_updated_at ? { expected_updated_at } : {}),
      }),
    },
  );
}

export function reviewImageEnhancements(
  productId: number,
  imageIds: number[],
  decision: "approve" | "reject",
  expected?: {
    generation_by_image_id?: Record<number, number>;
    job_id_by_image_id?: Record<number, number>;
  },
) {
  return request<{ ok: boolean; items: ProductImageAsset[] }>(
    `/admin/products/${productId}/image-enhancements/review`,
    {
      method: "POST",
      body: JSON.stringify({ image_ids: imageIds, decision, ...expected }),
    },
  );
}

export type ProductCategory = Omit<
  components["schemas"]["AdminCategoryResponse"],
  "localized" | "parentId" | "depth" | "path" | "ancestorIds" | "effectiveActive"
> &
  Partial<
    Pick<
      components["schemas"]["AdminCategoryResponse"],
      "parentId" | "depth" | "path" | "ancestorIds" | "effectiveActive"
    >
  > & {
    localized?: LocalizedCategoryValues | null;
  };

export const listCategories = (signal?: AbortSignal) =>
  signal
    ? request<ProductCategory[]>("/admin/categories", { signal })
    : request<ProductCategory[]>("/admin/categories");
export const createCategory = (
  name: string,
  localized?: LocalizedCategoryValues,
  parentId?: number | null,
) =>
  request<{ ok: boolean; category: ProductCategory }>("/admin/categories", {
    method: "POST",
    body: JSON.stringify({ name, localized, parentId }),
  });
export const updateCategory = (
  id: number,
  updates: {
    name?: string;
    sort_order?: number;
    parentId?: number | null;
    active?: boolean;
    localized?: LocalizedCategoryValues;
  },
) =>
  request<{ ok: boolean }>(`/admin/categories/${id}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  });

export const deleteCategory = (id: number) =>
  request<{ ok: boolean }>(`/admin/categories/${id}`, { method: "DELETE" });
