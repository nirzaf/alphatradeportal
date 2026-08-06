import { request } from "@alphatrade/shared/api";

export function upsertProduct(product: {
  sku: string; name: string; category: string;
  pack: string; price: number; stock: number;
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
