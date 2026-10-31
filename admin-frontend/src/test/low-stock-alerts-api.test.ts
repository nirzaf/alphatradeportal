import { expect, it, vi } from "vitest";
import { request } from "@alphatrade/shared/api";
import { getLowStockAlertSettings, updateLowStockAlertSettings } from "@/api/lowStockAlerts";

vi.mock("@alphatrade/shared/api", () => ({ request: vi.fn() }));

it("encodes recipient search and forwards read/write cancellation signals", async () => {
  const signal = new AbortController().signal;
  await getLowStockAlertSettings("Ada & Ops", signal);
  expect(request).toHaveBeenLastCalledWith("/admin/inventory/low-stock-alerts?search=Ada+%26+Ops", {
    signal,
  });

  await getLowStockAlertSettings("");
  expect(request).toHaveBeenLastCalledWith("/admin/inventory/low-stock-alerts", {
    signal: undefined,
  });

  await updateLowStockAlertSettings(7, ["11", "12"], signal);
  expect(request).toHaveBeenLastCalledWith("/admin/inventory/low-stock-alerts", {
    method: "PUT",
    body: '{"expectedVersion":7,"recipientIds":["11","12"]}',
    signal,
  });
});
