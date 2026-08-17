import { request } from "./client";
import type { BusinessContent } from "../types";

export function getBusinessContent() {
  return request<{ content: BusinessContent }>("/business-content");
}

