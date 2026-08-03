import { request } from "./client";
import type { PortalData, Product } from "@/types";

export function getPortalData() {
  return request<PortalData & { products: Product[] }>("/portal");
}
