import { expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ request: vi.fn(), form: vi.fn() }));
vi.mock("@alphatrade/shared/api", () => ({ request: mocks.request, requestFormData: mocks.form }));
import { commitCatalogChangePlan, previewCatalogImport } from "@/api/catalogImports";

it("uploads only the chosen mapping and disables automatic POST retries", () => {
  const file = new File(["SKU\nA"], "products.csv", { type: "text/csv" });
  const options = {
    mode: "upsert" as const,
    delimiter: "comma" as const,
    mapping: { SKU: "sku" },
    blank_policy: { sku: "keep" as const },
  };
  previewCatalogImport(file, options);
  const [path, form, transport] = mocks.form.mock.calls[0];
  expect(path).toBe("/admin/catalog-imports/preview");
  expect(form.get("file")).toBe(file);
  expect(JSON.parse(String(form.get("options")))).toEqual(options);
  expect(transport.noAutomaticRetry).toBe(true);
  expect(form.has("unmapped")).toBe(false);
});

it("never automatically retries a reviewed commit", () => {
  const body = { operation_id: "00000000-0000-0000-0000-000000000001", plan_hash: "a".repeat(64) };
  commitCatalogChangePlan("7", body);
  const [path, options] = mocks.request.mock.calls[0];
  expect(path).toBe("/admin/catalog-change-plans/7/commit");
  expect(options.noAutomaticRetry).toBe(true);
  expect(JSON.parse(options.body)).toEqual(body);
});
