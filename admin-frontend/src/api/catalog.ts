import { request, requestFormData } from "@alphatrade/shared/api";
import type {
  LocalizedProductValues,
  ProductImageAsset,
  LocalizedCategoryValues,
} from "@alphatrade/shared";
import type { components } from "@alphatrade/shared/api/generated";

export type AdminProductDetail = {
  id: number;
  sku: string;
  name: string;
  localized?: LocalizedProductValues | null;
  description?: string;
  category: string;
  pack: string;
  price: number;
  oldPrice?: number | null;
  stock: number;
  reservedStock?: number;
  lowStockThreshold?: number | null;
  show_stock_to_buyers?: boolean;
  showStockToBuyers?: boolean;
  badge?: string | null;
  min?: number;
  increment?: number;
  maxQuantity?: number | null;
  featuredRank?: number;
  image?: string | null;
  images: string[];
  imageAssets?: ProductImageAsset[];
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
};

export type StagedProductUpload = components["schemas"]["StagedUploadOut"];
type ProductUploadWire = components["schemas"]["UploadResponse"];
export type ProductUploadResponse = Omit<ProductUploadWire, "ok"> & { ok: boolean };
type BulkMutationResponse = components["schemas"]["BulkMutationResponse"];
export type AdminProductListResponse = {
  items: AdminProductDetail[];
  page: number;
  limit: number;
  totalCount: number;
  nextPage: number | null;
};

export function upsertProduct(product: {
  sku: string;
  name: string;
  description?: string;
  category: string;
  pack: string;
  price: number;
  stock: number;
  show_stock_to_buyers?: boolean;
  image_url?: string;
  image_urls?: string[];
  staged_upload_ids?: string[];
  expected_updated_at?: string;
  localized?: LocalizedProductValues;
}) {
  return request<{ ok: boolean; product: { id: number; imageAssets: ProductImageAsset[] } }>(
    "/admin/products",
    {
      method: "POST",
      body: JSON.stringify(product),
    },
  );
}

export function bulkImportProducts(
  products: Array<{
    sku: string;
    name: string;
    category: string;
    pack: string;
    price: number;
    stock: number;
  }>,
) {
  return request<BulkMutationResponse>("/admin/catalog", {
    method: "PUT",
    body: JSON.stringify({ products }),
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

export function checkSkuAvailability(sku: string, signal?: AbortSignal) {
  return request<{ available: boolean }>(
    `/admin/products/sku-availability?sku=${encodeURIComponent(sku)}`,
    { signal },
  );
}

export function patchProduct(
  productId: number,
  updates: {
    name?: string;
    description?: string;
    category?: string;
    pack?: string;
    price?: number;
    stock?: number;
    show_stock_to_buyers?: boolean;
    image_url?: string;
    image_urls?: string[];
    staged_upload_ids?: string[];
    expected_updated_at?: string;
    localized?: LocalizedProductValues;
  },
) {
  return request<{ ok: boolean; product: AdminProductDetail }>(`/admin/products/${productId}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  });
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

export function updateProductStatus(productId: number, active: boolean, reason?: string) {
  return request<{ ok: boolean; product: AdminProductDetail }>(
    `/admin/products/${productId}/status`,
    {
      method: "PATCH",
      body: JSON.stringify({ active, ...(reason ? { reason } : {}) }),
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

export type ProductCategory = {
  id: number;
  name: string;
  localized?: LocalizedCategoryValues | null;
  sortOrder: number;
  active: boolean;
};

export const listCategories = (signal?: AbortSignal) =>
  signal
    ? request<ProductCategory[]>("/admin/categories", { signal })
    : request<ProductCategory[]>("/admin/categories");
export const createCategory = (name: string, localized?: LocalizedCategoryValues) =>
  request<{ ok: boolean; category: ProductCategory }>("/admin/categories", {
    method: "POST",
    body: JSON.stringify({ name, localized }),
  });
export const updateCategory = (
  id: number,
  updates: {
    name?: string;
    sort_order?: number;
    active?: boolean;
    localized?: LocalizedCategoryValues;
  },
) =>
  request<{ ok: boolean }>(`/admin/categories/${id}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  });
