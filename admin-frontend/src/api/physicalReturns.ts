import type { components } from "@alphatrade/shared";
import { request } from "@alphatrade/shared/api";

type S = components["schemas"];
export type PhysicalReturn = S["PhysicalReturnOut"];
export type ReturnOption = S["ReturnAuthorizationOption"];
export type ReceivedLine = S["ReturnReceivedLineOut"];
export type ReturnCommand =
  | { action: "authorize"; target: number; body: S["ReturnAuthorize"] }
  | { action: "receive"; target: string; body: S["ReturnReceive"] }
  | { action: "inspect"; target: string; body: S["ReturnInspect"] }
  | { action: "close"; target: string; body: S["ReturnClose"] }
  | { action: "cancel"; target: string; body: S["ReturnCancel"] };
export type ReturnResult =
  | S["PhysicalReturnOut"]
  | S["ReturnReceiptOut"]
  | S["ReturnInspectionOut"]
  | S["ReturnTerminalOut"];
export function getPhysicalReturns(order: number, page: number, signal?: AbortSignal) {
  return request<S["PhysicalReturnPage"]>(`/admin/orders/${order}/returns?page=${page}&limit=25`, {
    signal,
  });
}
export function getPhysicalReturn(id: string, signal?: AbortSignal) {
  return request<PhysicalReturn>(`/admin/returns/${id}`, { signal });
}
export function getReturnOptions(order: number, page: number, signal?: AbortSignal) {
  return request<S["ReturnAuthorizationPage"]>(
    `/admin/orders/${order}/returns/options?page=${page}&limit=25`,
    { signal },
  );
}
export function getReturnReceipts(id: string, page: number, signal?: AbortSignal) {
  return request<S["ReturnReceivedPage"]>(`/admin/returns/${id}/receipts?page=${page}&limit=25`, {
    signal,
  });
}
export function executeReturn(command: ReturnCommand, signal?: AbortSignal) {
  const paths = {
    receive: "receipts",
    inspect: "inspections",
    close: "close",
    cancel: "cancel",
  } as const;
  const path =
    command.action === "authorize"
      ? `/admin/orders/${command.target}/returns`
      : `/admin/returns/${command.target}/${paths[command.action]}`;
  return request<ReturnResult>(path, {
    method: "POST",
    body: JSON.stringify(command.body),
    signal,
    noAutomaticRetry: true,
  });
}
