import { request } from "./client";
import type { PortalData } from "../types";

export function getPortalData() {
  return request<PortalData>("/portal");
}
