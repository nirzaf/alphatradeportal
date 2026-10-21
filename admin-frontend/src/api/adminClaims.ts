import { request, requestFile } from "@alphatrade/shared/api";

export type AdminClaim = {
  id: number;
  order_number: string;
  status: "submitted" | "under_review" | "approved" | "rejected" | "cancelled";
  reason: string;
  notes?: string | null;
  created_at: string;
  updated_at: string;
  items: Array<{ order_item_id: number; product_id: number; quantity: number }>;
  attachments: Array<{
    id: number;
    filename: string;
    mime_type: string;
    size_bytes: number;
    created_at: string;
  }>;
};

export function listAdminClaims(signal?: AbortSignal, filters = "") {
  return request<AdminClaim[]>(`/admin/claims?${filters}`, signal ? { signal } : undefined);
}

export function getAdminClaim(claimId: number, signal?: AbortSignal) {
  return request<AdminClaim>(`/admin/claims/${claimId}`, signal ? { signal } : undefined);
}

export function updateAdminClaim(
  claimId: number,
  status: "under_review" | "approved" | "rejected" | "cancelled",
  reason?: string,
) {
  return request<AdminClaim>(`/admin/claims/${claimId}`, {
    method: "PATCH",
    body: JSON.stringify({ status, reason: reason?.trim() || undefined }),
  });
}

export function downloadAdminClaimAttachment(claimId: number, attachmentId: number) {
  return requestFile(`/admin/claims/${claimId}/attachments/${attachmentId}`);
}
