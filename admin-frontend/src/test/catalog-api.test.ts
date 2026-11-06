import { beforeEach, describe, expect, it, vi } from "vitest";
import { request, requestFormData } from "@alphatrade/shared/api";
import {
  bulkImportProducts,
  checkSkuAvailability,
  correctSellingUnit,
  createCategory,
  deleteCategory,
  getImageEnhancements,
  getProductDetail,
  listAdminProducts,
  listCategories,
  patchProduct,
  queueImageEnhancements,
  releaseProductUploads,
  reviewImageEnhancements,
  updateCategory,
  updateProductStatus,
  uploadProductImage,
  uploadProductImages,
  upsertProduct,
} from "@/api/catalog";
import { reviewMediaEnhancement } from "@/api/media";

vi.mock("@alphatrade/shared/api", () => ({
  request: vi.fn(),
  requestFormData: vi.fn(),
}));

describe("admin catalog API client", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(request).mockResolvedValue({ ok: true });
    vi.mocked(requestFormData).mockResolvedValue({ ok: true, urls: [], uploads: [] });
  });

  it("sends the separate audited selling-unit correction command", async () => {
    const correction = {
      expected_updated_at: "2026-10-20T07:00:00Z",
      expected_inventory_unit_version: 1,
      expected_stock: 10,
      expected_reserved_stock: 0,
      expected_non_sellable_stock: 0,
      price_unit: "12pc" as const,
      pieces_per_unit: 12,
      custom_unit_label: null,
      price: 100,
      old_price: 120,
      offer_price: 90,
      offer_starts_at: "2026-10-01T00:00:00Z",
      offer_ends_at: "2026-12-01T00:00:00Z",
      confirmed_metadata_only: true as const,
      reason: "The actual selling unit has always been a box of twelve.",
    };
    await correctSellingUnit(42, correction);
    expect(request).toHaveBeenCalledWith("/admin/products/42/selling-unit-correction", {
      method: "POST",
      body: JSON.stringify(correction),
    });
  });

  it("sends strict product create, bulk import, patch, and status requests", async () => {
    const product = {
      sku: "TEA-1",
      name: "Tea",
      category: "Beverages",
      pack: "12 boxes",
      price: 1250,
      stock: 8,
    };
    await upsertProduct({ ...product, staged_upload_ids: ["upload-1"] });
    await bulkImportProducts([product]);
    await patchProduct(42, {
      name: "Premium Tea",
      sku: "TEA-2",
      expected_updated_at: "2026-08-14T00:00:00Z",
    });
    await updateProductStatus(42, false, "Supplier discontinued this item");
    await updateProductStatus(42, true);

    expect(request).toHaveBeenNthCalledWith(1, "/admin/products", {
      method: "POST",
      body: JSON.stringify({ ...product, staged_upload_ids: ["upload-1"] }),
    });
    expect(request).toHaveBeenNthCalledWith(2, "/admin/catalog", {
      method: "PUT",
      body: JSON.stringify({ products: [product] }),
    });
    expect(request).toHaveBeenNthCalledWith(3, "/admin/products/42", {
      method: "PATCH",
      body: JSON.stringify({
        name: "Premium Tea",
        sku: "TEA-2",
        expected_updated_at: "2026-08-14T00:00:00Z",
      }),
    });
    expect(request).toHaveBeenNthCalledWith(4, "/admin/products/42/status", {
      method: "PATCH",
      body: JSON.stringify({ active: false, reason: "Supplier discontinued this item" }),
    });
    expect(request).toHaveBeenNthCalledWith(5, "/admin/products/42/status", {
      method: "PATCH",
      body: JSON.stringify({ active: true }),
    });
  });

  it("omits blank SKUs from create and bulk payloads and sends explicit SKUs trimmed", async () => {
    const product = { name: "Tea", category: "Beverages", pack: "12 boxes", price: 1250, stock: 8 };
    await upsertProduct({ ...product, sku: "" });
    await upsertProduct({ ...product, sku: "   " });
    await upsertProduct({ ...product, sku: "TEA-1" });
    await upsertProduct({ ...product, sku: "  TEA-1  " });
    await bulkImportProducts([
      { ...product, sku: "" },
      { ...product, sku: "   " },
      { ...product, sku: "TEA-1" },
      { ...product, sku: "  TEA-1  " },
    ]);

    // A blank SKU is generated server-side, so the key is absent rather than "".
    expect(request).toHaveBeenNthCalledWith(1, "/admin/products", {
      method: "POST",
      body: JSON.stringify(product),
    });
    expect(request).toHaveBeenNthCalledWith(2, "/admin/products", {
      method: "POST",
      body: JSON.stringify(product),
    });
    expect(request).toHaveBeenNthCalledWith(3, "/admin/products", {
      method: "POST",
      body: JSON.stringify({ ...product, sku: "TEA-1" }),
    });
    expect(request).toHaveBeenNthCalledWith(4, "/admin/products", {
      method: "POST",
      body: JSON.stringify({ ...product, sku: "TEA-1" }),
    });
    expect(request).toHaveBeenNthCalledWith(5, "/admin/catalog", {
      method: "PUT",
      body: JSON.stringify({
        products: [product, product, { ...product, sku: "TEA-1" }, { ...product, sku: "TEA-1" }],
      }),
    });
  });

  it("uploads one or many images with abort support and releases staged uploads", async () => {
    const signal = new AbortController().signal;
    const first = new File(["one"], "one.png", { type: "image/png" });
    const second = new File(["two"], "two.webp", { type: "image/webp" });

    await uploadProductImage(first, signal);
    await uploadProductImages([first, second], signal);
    await releaseProductUploads(["upload-1", "upload-2"]);

    const singleForm = vi.mocked(requestFormData).mock.calls[0][1] as FormData;
    const multiForm = vi.mocked(requestFormData).mock.calls[1][1] as FormData;
    expect(singleForm.get("file")).toBe(first);
    expect(multiForm.getAll("files")).toEqual([first, second]);
    expect(requestFormData).toHaveBeenNthCalledWith(1, "/admin/upload/product-image", singleForm, {
      signal,
    });
    expect(requestFormData).toHaveBeenNthCalledWith(2, "/admin/upload/product-images", multiForm, {
      signal,
    });
    expect(request).toHaveBeenCalledWith("/admin/upload/product-images/release", {
      method: "POST",
      body: JSON.stringify({ upload_ids: ["upload-1", "upload-2"] }),
    });
  });

  it("builds paginated product filters and detail requests", async () => {
    const signal = new AbortController().signal;
    await listAdminProducts(
      { page: 3, search: "green tea", category: "Tea & Coffee", inStock: true, activity: "all" },
      signal,
    );
    await listAdminProducts({}, signal);
    await getProductDetail(7, signal);
    await checkSkuAvailability("TEA / 7", signal);
    await checkSkuAvailability("TEA-1", signal, 7);

    expect(request).toHaveBeenNthCalledWith(
      1,
      "/admin/products?page=3&limit=10&activity=all&search=green+tea&category=Tea+%26+Coffee&in_stock=true",
      { signal },
    );
    expect(request).toHaveBeenNthCalledWith(2, "/admin/products?page=1&limit=10&activity=active", {
      signal,
    });
    expect(request).toHaveBeenNthCalledWith(3, "/admin/products/7", { signal });
    expect(request).toHaveBeenNthCalledWith(
      4,
      "/admin/products/sku-availability?sku=TEA%20%2F%207",
      { signal },
    );
    expect(request).toHaveBeenNthCalledWith(
      5,
      "/admin/products/sku-availability?sku=TEA-1&exclude_product_id=7",
      { signal },
    );
  });

  it("sends image enhancement and category management requests", async () => {
    const signal = new AbortController().signal;
    await queueImageEnhancements(9, { image_ids: [1, 2], force: true });
    await queueImageEnhancements(9);
    await getImageEnhancements(9, signal);
    await reviewImageEnhancements(9, [1], "approve");
    await listCategories();
    await createCategory("Tea");
    await updateCategory(3, { name: "Premium Tea", sort_order: 2, active: false });
    await deleteCategory(3);

    expect(request).toHaveBeenNthCalledWith(1, "/admin/products/9/image-enhancements", {
      method: "POST",
      body: JSON.stringify({ image_ids: [1, 2], force: true }),
    });
    expect(request).toHaveBeenNthCalledWith(2, "/admin/products/9/image-enhancements", {
      method: "POST",
      body: JSON.stringify({}),
    });
    expect(request).toHaveBeenNthCalledWith(3, "/admin/products/9/image-enhancements", { signal });
    expect(request).toHaveBeenNthCalledWith(4, "/admin/products/9/image-enhancements/review", {
      method: "POST",
      body: JSON.stringify({ image_ids: [1], decision: "approve" }),
    });
    expect(request).toHaveBeenNthCalledWith(5, "/admin/categories");
    expect(request).toHaveBeenNthCalledWith(6, "/admin/categories", {
      method: "POST",
      body: JSON.stringify({ name: "Tea" }),
    });
    expect(request).toHaveBeenNthCalledWith(7, "/admin/categories/3", {
      method: "PATCH",
      body: JSON.stringify({ name: "Premium Tea", sort_order: 2, active: false }),
    });
    expect(request).toHaveBeenNthCalledWith(8, "/admin/categories/3", { method: "DELETE" });
  });

  it("sends the media enhancement review fence to the API", async () => {
    await reviewMediaEnhancement(7, "approve", { generation: 4, job_id: 19 });

    expect(request).toHaveBeenCalledWith("/admin/media/7/enhance/apply", {
      method: "POST",
      body: JSON.stringify({ decision: "approve", generation: 4, job_id: 19 }),
    });
  });
});
