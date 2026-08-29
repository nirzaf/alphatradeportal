import { request } from "./client";
import type { BusinessContent } from "../types";

export function getBusinessContent(signal?: AbortSignal) {
  return signal
    ? request<{ content: BusinessContent }>("/business-content", { signal })
    : request<{ content: BusinessContent }>("/business-content");
}
