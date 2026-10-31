import { request } from "@alphatrade/shared/api";

export type LowStockAlertRecipient = {
  id: string;
  displayName: string;
  role: string;
  status: string;
  eligible: boolean;
};

export type LowStockAlertSettings = {
  version: number;
  selectedRecipients: LowStockAlertRecipient[];
  eligibleRecipients: LowStockAlertRecipient[];
  eligibleTruncated: boolean;
};

export function getLowStockAlertSettings(search: string, signal?: AbortSignal) {
  const params = new URLSearchParams();
  if (search) params.set("search", search);
  return request<LowStockAlertSettings>(
    `/admin/inventory/low-stock-alerts${params.size ? `?${params}` : ""}`,
    { signal },
  );
}

export function updateLowStockAlertSettings(
  expectedVersion: number,
  recipientIds: string[],
  signal?: AbortSignal,
) {
  return request<LowStockAlertSettings>("/admin/inventory/low-stock-alerts", {
    method: "PUT",
    body: JSON.stringify({ expectedVersion, recipientIds }),
    signal,
  });
}
