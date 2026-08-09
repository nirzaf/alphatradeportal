import { request, requestFormData } from "@alphatrade/shared/api";
import type { ProductImageAsset } from "@alphatrade/shared";

export type AdminProductDetail = {
  id: number;
  sku?: string;
  name: string;
  category: string;
  pack: string;
  price: number;
  stock: number;
  image?: string | null;
  images: string[];
  imageAssets?: ProductImageAsset[];
};

export function upsertProduct(product: {
  sku: string; name: string; category: string;
  pack: string; price: number; stock: number;
  image_url?: string;
  image_urls?: string[];
}) {
  return request<{ ok: boolean; product: { id: number; imageAssets: ProductImageAsset[] } }>("/admin/catalog", {
    method: "POST",
    body: JSON.stringify(product),
  });
}

export function bulkImportProducts(products: Array<{
  sku: string; name: string; category: string;
  pack: string; price: number; stock: number;
}>) {
  return request<{ ok: boolean; count: number }>("/admin/catalog", {
    method: "PUT",
    body: JSON.stringify({ products }),
  });
}

export async function uploadProductImage(file: File): Promise<{ ok: boolean; url: string }> {
  const formData = new FormData();
  formData.append("file", file);
  return requestFormData("/admin/upload/product-image", formData);
}

export async function uploadProductImages(files: File[]): Promise<{ ok: boolean; urls: string[] }> {
  const formData = new FormData();
  files.forEach(file => formData.append("files", file));
  return requestFormData("/admin/upload/product-images", formData);
}

export function getProductDetail(productId: number) {
  return request<AdminProductDetail>(`/catalog/${productId}`);
}

export function patchProduct(productId: number, updates: {
  name?: string; category?: string; pack?: string;
  price?: number; stock?: number; image_url?: string;
  image_urls?: string[]; active?: boolean;
}) {
  return request<{ ok: boolean; product: { id: number } }>(`/admin/products/${productId}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  });
}

export function queueImageEnhancements(productId: number, options: { image_ids?: number[]; force?: boolean } = {}) {
  return request<{ ok: boolean; queued: number; items: ProductImageAsset[] }>(`/admin/products/${productId}/image-enhancements`, {
    method: "POST", body: JSON.stringify(options),
  });
}

export function getImageEnhancements(productId: number) {
  return request<{ items: ProductImageAsset[] }>(`/admin/products/${productId}/image-enhancements`);
}

export function reviewImageEnhancements(productId: number, imageIds: number[], decision: "approve" | "reject") {
  return request<{ ok: boolean; items: ProductImageAsset[] }>(`/admin/products/${productId}/image-enhancements/review`, {
    method: "POST", body: JSON.stringify({ image_ids: imageIds, decision }),
  });
}

export type ProductCategory = { id: number; name: string; sortOrder: number; active: boolean };

export const listCategories = () => request<ProductCategory[]>("/admin/categories");
export const createCategory = (name: string) => request<{ ok: boolean; category: ProductCategory }>("/admin/categories", {
  method: "POST", body: JSON.stringify({ name }),
});
export const updateCategory = (id: number, updates: { name?: string; sort_order?: number; active?: boolean }) => request<{ ok: boolean }>(`/admin/categories/${id}`, {
  method: "PATCH", body: JSON.stringify(updates),
});
