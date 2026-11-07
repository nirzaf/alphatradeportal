import { request } from "./client";
import type { components } from "./generated";

export type AppUpdateState = components["schemas"]["UpdateState"];
export type AppUpdateRequestAccepted = components["schemas"]["UpdateRequestAccepted"];

export function getAppUpdateState() {
  return request<AppUpdateState>("/app-updates/state");
}

export function requestAppUpdate(expectedDeploymentGeneration: string, signal?: AbortSignal) {
  return request<AppUpdateRequestAccepted>("/app-updates/request", {
    method: "POST",
    body: JSON.stringify({ expectedDeploymentGeneration }),
    signal,
  });
}
