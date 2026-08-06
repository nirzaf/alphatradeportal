import { request } from "@alphatrade/shared/api";
import { getAccessToken } from "@alphatrade/shared/auth";

const API_BASE = import.meta.env.VITE_API_URL || "/api";

export function upsertProduct(product: {
  sku: string; name: string; category: string;
  pack: string; price: number; stock: number;
  image_url?: string;
}) {
  return request<{ ok: boolean }>("/admin/catalog", {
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
  const token = await getAccessToken();
  const formData = new FormData();
  formData.append("file", file);
  const res = await fetch(`${API_BASE}/admin/upload/product-image`, {
    method: "POST",
    body: formData,
    credentials: "include",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "Upload failed" }));
    throw new Error(err.detail || "Upload failed");
  }
  return res.json();
}
