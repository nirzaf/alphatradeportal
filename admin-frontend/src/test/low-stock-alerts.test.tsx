import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LowStockAlertSettings } from "@/api/lowStockAlerts";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  update: vi.fn(),
}));
vi.mock("@/api/lowStockAlerts", () => ({
  getLowStockAlertSettings: mocks.get,
  updateLowStockAlertSettings: mocks.update,
}));

import LowStockAlertsPanel from "@/components/dashboard/inventory/LowStockAlertsPanel";

const ada = {
  id: "11",
  displayName: "Ada Operations",
  role: "admin",
  status: "active",
  eligible: true,
};
const sam = {
  id: "12",
  displayName: "Sam Catalog",
  role: "catalog_staff",
  status: "active",
  eligible: true,
};
let serverState: LowStockAlertSettings;
const clients: QueryClient[] = [];

function mount(onForbidden = vi.fn(), onDirtyChange = vi.fn()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  clients.push(client);
  return {
    client,
    onForbidden,
    ...render(
      <QueryClientProvider client={client}>
        <LanguageProvider fixedLanguage="en">
          <LowStockAlertsPanel
            context="staff-context"
            onForbidden={onForbidden}
            onDirtyChange={onDirtyChange}
          />
        </LanguageProvider>
      </QueryClientProvider>,
    ),
  };
}

beforeEach(() => {
  serverState = {
    version: 1,
    selectedRecipients: [],
    eligibleRecipients: [ada, sam],
    eligibleTruncated: false,
  };
  mocks.get.mockReset().mockImplementation(async () => serverState);
  mocks.update.mockReset().mockImplementation(async (version: number, ids: string[]) => {
    if (version !== serverState.version) throw new RequestError("stale", 409);
    serverState = {
      ...serverState,
      version: version + 1,
      selectedRecipients: ids.map((id) => ({ ...(id === ada.id ? ada : sam), eligible: true })),
    };
    return serverState;
  });
});

afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
});

describe("low-stock alert recipient settings", () => {
  it("starts with alerts off and saves only explicitly selected recipients with the current version", async () => {
    mount();
    await screen.findByText("No recipients selected. Staff alerts are off.");
    const save = screen.getByRole("button", { name: "Save recipients" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fireEvent.click(screen.getByRole("checkbox", { name: /Sam Catalog/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Ada Operations/ }));
    expect(save.disabled).toBe(false);
    fireEvent.click(save);

    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith(1, ["11", "12"]));
    expect(await screen.findByText("Alert recipients saved.")).toBeTruthy();
    expect(serverState.selectedRecipients.map((recipient) => recipient.id)).toEqual(["11", "12"]);
  });

  it("keeps newly selected recipients visible and reports the settings draft as dirty", async () => {
    const onDirtyChange = vi.fn();
    mount(vi.fn(), onDirtyChange);
    await screen.findByText("No recipients selected. Staff alerts are off.");

    fireEvent.click(screen.getByRole("checkbox", { name: /Sam Catalog/ }));
    await waitFor(() =>
      expect(
        (screen.getByRole("checkbox", { name: /Sam Catalog/ }) as HTMLInputElement).checked,
      ).toBe(true),
    );
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);

    fireEvent.click(screen.getByRole("checkbox", { name: /Sam Catalog/ }));
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
  });

  it("allows removing a selected recipient after its inventory permission is revoked", async () => {
    serverState = {
      version: 8,
      selectedRecipients: [{ ...sam, status: "active", eligible: false }],
      eligibleRecipients: [ada],
      eligibleTruncated: false,
    };
    mocks.update.mockImplementationOnce(async (version: number, ids: string[]) => {
      expect(version).toBe(8);
      expect(ids).toEqual([]);
      serverState = { ...serverState, version: 9, selectedRecipients: [] };
      return serverState;
    });
    mount();
    await screen.findByText(/no longer has active inventory-read access/i);
    fireEvent.click(screen.getByRole("checkbox", { name: /Sam Catalog/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save recipients" }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith(8, []));
    expect(await screen.findByText("Alert recipients saved.")).toBeTruthy();
  });

  it("reloads current recipients after a version conflict before showing the conflict notice", async () => {
    const newer = { ...serverState, version: 2, selectedRecipients: [ada] };
    let reads = 0;
    mocks.get.mockImplementation(async () => (reads++ === 0 ? { ...serverState } : newer));
    mocks.update.mockRejectedValueOnce(new RequestError("stale", 409));
    mount();
    await screen.findByText("No recipients selected. Staff alerts are off.");
    fireEvent.click(screen.getByRole("checkbox", { name: /Sam Catalog/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save recipients" }));

    expect(await screen.findByText(/Settings changed elsewhere/)).toBeTruthy();
    expect(
      (screen.getByRole("checkbox", { name: /Ada Operations/ }) as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      (screen.getByRole("checkbox", { name: /Sam Catalog/ }) as HTMLInputElement).checked,
    ).toBe(false);
  });

  it("hands a revoked settings request to the existing access-denied flow", async () => {
    const onForbidden = vi.fn();
    mocks.get.mockRejectedValue(new RequestError("permission revoked", 403));
    mount(onForbidden);
    await waitFor(() => expect(onForbidden).toHaveBeenCalled());
    expect(screen.queryByText("Eligible recipients")).toBeNull();
  });
});
