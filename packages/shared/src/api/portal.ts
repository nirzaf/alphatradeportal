import { request } from "./client";
import type { PortalData, RetentionRow, UserRetentionRow } from "../types";

export function getPortalData(signal?: AbortSignal) {
  return signal ? request<PortalData>("/portal", { signal }) : request<PortalData>("/portal");
}

export function getBuyerDashboard(signal?: AbortSignal) {
  return signal
    ? request<Omit<PortalData, "products">>("/buyer/dashboard", { signal })
    : request<Omit<PortalData, "products">>("/buyer/dashboard");
}

export function getAdminRetention(signal?: AbortSignal) {
  return signal
    ? request<{
        retention: RetentionRow[];
        users: UserRetentionRow[];
        page: number;
        limit: number;
        totalCount: number;
      }>("/admin/reporting/retention?limit=20", { signal })
    : request<{
        retention: RetentionRow[];
        users: UserRetentionRow[];
        page: number;
        limit: number;
        totalCount: number;
      }>("/admin/reporting/retention?limit=20");
}
