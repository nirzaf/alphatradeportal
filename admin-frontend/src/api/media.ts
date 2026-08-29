import { request, requestFormData } from "@alphatrade/shared/api";
import type { MediaAssetItem, MediaListResponse } from "@alphatrade/shared";

export type ListMediaParams = {
  page?: number;
  limit?: number;
  search?: string;
  mimeType?: string;
  sort?: "newest" | "oldest" | "name" | "size";
};

export function listMediaAssets(params: ListMediaParams = {}, signal?: AbortSignal) {
  const query = new URLSearchParams();
  if (params.page) query.set("page", String(params.page));
  if (params.limit) query.set("limit", String(params.limit));
  if (params.search) query.set("search", params.search);
  if (params.mimeType) query.set("mime_type", params.mimeType);
  if (params.sort) query.set("sort", params.sort);

  const qs = query.toString();
  return request<MediaListResponse>(`/admin/media${qs ? `?${qs}` : ""}`, { signal });
}

export function uploadMediaFiles(files: File[], signal?: AbortSignal) {
  const formData = new FormData();
  files.forEach((file) => formData.append("files", file));
  return requestFormData<{ ok: boolean; items: MediaAssetItem[] }>(
    "/admin/media/upload",
    formData,
    { signal },
  );
}

export function getMediaAsset(id: number, signal?: AbortSignal) {
  return request<MediaAssetItem>(`/admin/media/${id}`, { signal });
}

export function updateMediaAsset(id: number, updates: { title?: string; alt_text?: string }) {
  return request<MediaAssetItem>(`/admin/media/${id}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  });
}

export function deleteMediaAsset(id: number) {
  return request<{ ok: boolean; id: number }>(`/admin/media/${id}`, {
    method: "DELETE",
  });
}

export function enhanceMediaAsset(id: number) {
  return request<MediaAssetItem>(`/admin/media/${id}/enhance`, {
    method: "POST",
  });
}

export function reviewMediaEnhancement(
  id: number,
  decision: "approve" | "revert",
  expected?: { generation?: number; job_id?: number },
) {
  return request<MediaAssetItem>(`/admin/media/${id}/enhance/apply`, {
    method: "POST",
    body: JSON.stringify({ decision, ...expected }),
  });
}

export function syncCatalogMedia() {
  return request<{
    ok: boolean;
    syncedCount: number;
    skippedCount: number;
    totalMediaCount: number;
  }>("/admin/media/sync", {
    method: "POST",
  });
}
