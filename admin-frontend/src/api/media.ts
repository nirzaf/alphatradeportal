import { request, requestFormData } from "@alphatrade/shared/api";
import type { MediaAssetItem, MediaListResponse } from "@alphatrade/shared";
import type { components } from "@alphatrade/shared/api/generated";

type MediaAssetWire = components["schemas"]["MediaAssetOut"];
type MediaListWire = components["schemas"]["MediaListResponse"];
type MediaUploadWire = components["schemas"]["MediaUploadResponse"];
type MediaSyncResponse = components["schemas"]["MediaSyncResponse"];
type MediaUpdateRequest = components["schemas"]["MediaUpdateRequest"];
type MediaEnhanceReviewRequest = components["schemas"]["MediaEnhanceReviewRequest"];

function mapEnhancementStatus(value: string): MediaAssetItem["enhancementStatus"] {
  switch (value) {
    case "not_started":
    case "queued":
    case "processing":
    case "ready":
    case "approved":
    case "failed":
      return value;
    default:
      return "failed";
  }
}

function mapMediaAsset(asset: MediaAssetWire): MediaAssetItem {
  return {
    ...asset,
    width: asset.width ?? null,
    height: asset.height ?? null,
    title: asset.title ?? null,
    altText: asset.altText ?? null,
    enhancedUrl: asset.enhancedUrl ?? null,
    candidateUrl: asset.candidateUrl ?? null,
    approvedUrl: asset.approvedUrl ?? null,
    generation: asset.generation ?? 1,
    jobId: asset.jobId ?? null,
    enhancementStatus: mapEnhancementStatus(asset.enhancementStatus),
    enhancementError: asset.enhancementError ?? null,
    usageCount: asset.usageCount ?? 0,
  };
}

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
  return request<MediaListWire>(`/admin/media${qs ? `?${qs}` : ""}`, { signal }).then(
    (response): MediaListResponse => ({
      ...response,
      items: response.items.map(mapMediaAsset),
      nextPage: response.nextPage ?? null,
    }),
  );
}

export function uploadMediaFiles(files: File[], signal?: AbortSignal) {
  const formData = new FormData();
  files.forEach((file) => formData.append("files", file));
  return requestFormData<MediaUploadWire>("/admin/media/upload", formData, { signal }).then(
    (response) => ({
      ok: response.ok ?? true,
      items: response.items.map(mapMediaAsset),
    }),
  );
}

export function getMediaAsset(id: number, signal?: AbortSignal) {
  return request<MediaAssetWire>(`/admin/media/${id}`, { signal }).then(mapMediaAsset);
}

export function updateMediaAsset(id: number, updates: MediaUpdateRequest) {
  return request<MediaAssetWire>(`/admin/media/${id}`, {
    method: "PATCH",
    body: JSON.stringify(updates),
  }).then(mapMediaAsset);
}

export function deleteMediaAsset(id: number) {
  return request<{ ok: boolean; id: number }>(`/admin/media/${id}`, {
    method: "DELETE",
  });
}

export function enhanceMediaAsset(id: number) {
  return request<MediaAssetWire>(`/admin/media/${id}/enhance`, {
    method: "POST",
  }).then(mapMediaAsset);
}

export function reviewMediaEnhancement(
  id: number,
  decision: MediaEnhanceReviewRequest["decision"],
  expected?: Omit<MediaEnhanceReviewRequest, "decision">,
) {
  const body: MediaEnhanceReviewRequest = { decision, ...expected };
  return request<MediaAssetWire>(`/admin/media/${id}/enhance/apply`, {
    method: "POST",
    body: JSON.stringify(body),
  }).then(mapMediaAsset);
}

export function syncCatalogMedia() {
  return request<MediaSyncResponse>("/admin/media/sync", {
    method: "POST",
  });
}
