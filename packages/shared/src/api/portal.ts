import { request } from "./client";
import type { PortalData, RetentionRow, UserRetentionRow } from "../types";

export function getPortalData() {
  return request<PortalData>("/portal");
}

export function getBuyerDashboard() {
  return request<Omit<PortalData, "products">>("/buyer/dashboard");
}

export function getAdminRetention() {
  return request<{
    retention: RetentionRow[];
    users: UserRetentionRow[];
    page: number;
    limit: number;
    totalCount: number;
  }>("/admin/reporting/retention?limit=20");
}
