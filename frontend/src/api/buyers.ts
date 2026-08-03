import { request } from "./client";
import type { BuyerRow } from "@/types";

export function getBuyers() {
  return request<{ buyers: BuyerRow[] }>("/admin/buyers");
}

export function updateBuyerStatus(id: number, status: string) {
  return request<{ ok: boolean }>(`/admin/buyers/${id}/status`, {
    method: "PATCH",
    body: JSON.stringify({ id, status }),
  });
}
