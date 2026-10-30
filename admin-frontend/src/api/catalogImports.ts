import type { components } from "@alphatrade/shared";
import { request, requestFormData } from "@alphatrade/shared/api";

type S = components["schemas"];
export type ChangePlan = S["ChangePlanOut"];
export type CommitReceipt = S["PlanCommitOut"];
export type CommitBody = S["PlanCommit"];
export type BulkPreview = S["BulkEditPreview"] | S["BulkInventoryProposalPreview"];
export type BulkChanges = S["BulkCatalogChanges"];
export type SelectedCatalogProduct = S["BulkProductSelection"] & {
  name: string;
  sku: string;
  active: boolean;
  inventoryInitialized?: boolean | null;
};
export type ImportOptions = {
  mode: "create_only" | "update_only" | "upsert";
  delimiter: "comma" | "tab" | "semicolon";
  sheet?: string;
  mapping: Record<string, string>;
  blank_policy: Record<string, "keep" | "clear">;
};

export function previewCatalogImport(file: File, options: ImportOptions, signal?: AbortSignal) {
  const data = new FormData();
  data.append("file", file);
  data.append("options", JSON.stringify(options));
  const requestOptions: RequestInit & { noAutomaticRetry: true } = {
    signal,
    noAutomaticRetry: true,
  };
  return requestFormData<ChangePlan>("/admin/catalog-imports/preview", data, requestOptions);
}

export function getCatalogChangePlan(id: string, page = 1, signal?: AbortSignal) {
  const params = new URLSearchParams({ page: String(page), limit: "25" });
  return request<ChangePlan>(`/admin/catalog-change-plans/${encodeURIComponent(id)}?${params}`, {
    signal,
  });
}

export function commitCatalogChangePlan(id: string, body: CommitBody, signal?: AbortSignal) {
  return request<CommitReceipt>(`/admin/catalog-change-plans/${encodeURIComponent(id)}/commit`, {
    method: "POST",
    body: JSON.stringify(body),
    signal,
    noAutomaticRetry: true,
  });
}

export function previewCatalogBulkEdit(body: BulkPreview, signal?: AbortSignal) {
  return request<ChangePlan>("/admin/catalog-bulk-edits/preview", {
    method: "POST",
    body: JSON.stringify(body),
    signal,
    noAutomaticRetry: true,
  });
}
