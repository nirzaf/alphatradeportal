import { StrictMode, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { transferableAbortController } from "node:util";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, QueryProvider, type PortalData } from "@alphatrade/shared";
import BusinessContentSection from "@/components/dashboard/BusinessContentSection";
import App from "@/App";
import type { NotificationDestination } from "@alphatrade/shared/api";
import type { BusinessContentValues } from "@/api/businessContent";

const mocks = vi.hoisted(() => ({
  useAdminBusinessContent: vi.fn(),
  saveBusinessContent: vi.fn(),
  broadcastPromo: vi.fn(),
  previewPromo: vi.fn(),
  getPromoBroadcastJob: vi.fn(),
  logout: vi.fn(),
}));
vi.mock("@alphatrade/shared/auth", () => ({
  getAccessTokenClaims: () => ({}),
  useAuth: () => ({
    user: { id: 1, name: "Admin", email: "admin@example.test", role: "admin" },
    loading: false,
    authReadState: "ready",
    mfaEnabled: true,
    logout: mocks.logout,
  }),
}));
vi.mock("@alphatrade/shared/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@alphatrade/shared/api")>()),
  usePortalData: () => ({ portalData, isFetching: false, refetch: vi.fn() }),
}));
vi.mock("@alphatrade/shared/components/common/NotificationMenu", () => ({
  default: ({
    onNavigate,
    onClose,
  }: {
    onNavigate: (destination: NotificationDestination) => void;
    onClose: () => void;
  }) => (
    <div role="dialog" aria-label="Notifications">
      {(
        [
          ["order", { kind: "order", orderNumber: "AT-7" }],
          ["buyer", { kind: "buyer", buyerId: 2, search: "Buyer" }],
          ["product", { kind: "productImage", productId: 3 }],
          ["media", { kind: "mediaAsset", assetId: 4 }],
        ] satisfies [string, NotificationDestination][]
      ).map(([label, destination]) => (
        <button
          key={label}
          onClick={() => {
            onNavigate(destination);
            onClose();
          }}
        >
          Notify {label}
        </button>
      ))}
    </div>
  ),
}));
vi.mock("@/api/businessContent", () => mocks);
vi.mock("@/hooks/useAdminData", () => ({
  useAdminBusinessContent: mocks.useAdminBusinessContent,
  useAdminBuyers: () => ({}),
  useAdminOrders: () => ({}),
  useAdminCatalog: () => ({}),
  useAdminCategories: () => ({}),
  useAdminImageEnhancements: () => ({}),
  useAdminProduct: () => ({}),
}));
vi.mock("@/components/dashboard/OverviewSection", () => ({
  default: () => <h2>Overview destination</h2>,
}));
vi.mock("@/components/dashboard/OrdersSection", () => ({
  default: () => <h2>Orders destination</h2>,
}));
vi.mock("@/components/dashboard/BuyersSection", () => ({
  default: () => <h2>Buyers destination</h2>,
}));
vi.mock("@/components/dashboard/CatalogSection", () => ({
  default: () => <h2>Catalog destination</h2>,
}));
vi.mock("@/components/dashboard/MediaSection", () => ({
  default: () => <h2>Media destination</h2>,
}));
vi.mock("@/components/dashboard/MediaPickerModal", () => ({
  default: ({ onSelect }: { onSelect: (urls: string[]) => void }) => (
    <button onClick={() => onSelect(["https://cdn.example.test/new-banner.webp"])}>
      Choose replacement banner
    </button>
  ),
}));

const values: BusinessContentValues = {
  delivery_enabled: true,
  free_delivery_enabled: false,
  pickup_enabled: true,
  delivery_headline: "Islandwide delivery",
  delivery_free_threshold: 100000,
  delivery_coverage: "Islandwide",
  delivery_metro_dispatch: "Within 24 hours",
  delivery_outstation_dispatch: "Within 48 hours",
  delivery_self_pickup: "Available",
  warehouse_quality_message: "Quality checked",
  supplier_assurance_description: "Verified suppliers",
  damaged_replacement_description: "Contact support",
  batch_traceability_description: "Tracked batches",
  payment_disclaimer: "Payment terms apply",
  finance_contact_message: "Contact finance",
  support_mobile_enabled: true,
  support_mobile_number: "+94770000000",
  promo_banner_url: "https://cdn.example.test/banner.webp",
  promo_banner_link_url: "https://example.test/saved-offer",
  promo_banner_active: true,
  campaign_type: "promotional_offers",
};

const portalData: PortalData = {
  products: [],
  categories: [],
  retention: [],
  userRetention: [],
  orders: [],
  stats: null,
};

function Providers({ children }: { children: ReactNode }) {
  return (
    <LanguageProvider fixedLanguage="en">
      <QueryProvider>{children}</QueryProvider>
    </LanguageProvider>
  );
}

function unloadIsBlocked() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

async function renderEditor() {
  const onDirtyChange = vi.fn();
  const view = render(
    <Providers>
      <BusinessContentSection onDirtyChange={onDirtyChange} />
    </Providers>,
  );
  await screen.findByLabelText("Promotional Banner Image URL");
  return { ...view, onDirtyChange };
}

function renderEditorWithClient(queryClient: QueryClient) {
  return render(
    <LanguageProvider fixedLanguage="en">
      <QueryClientProvider client={queryClient}>
        <BusinessContentSection />
      </QueryClientProvider>
    </LanguageProvider>,
  );
}

function editBanner(value = "https://cdn.example.test/changed.webp") {
  fireEvent.change(screen.getByLabelText("Promotional Banner Image URL"), { target: { value } });
}

beforeEach(() => {
  mocks.previewPromo.mockResolvedValue({ audience_count: 3, audience_criteria: null });
  // Match Node's Request realm without mocking the router or its history blocker.
  const controller = transferableAbortController();
  vi.stubGlobal("AbortController", controller.constructor);
  vi.stubGlobal("AbortSignal", controller.signal.constructor);
  mocks.useAdminBusinessContent.mockReturnValue({
    data: { values, defaults: values },
    isPending: false,
  });
  mocks.saveBusinessContent.mockImplementation(async (submitted: BusinessContentValues) => ({
    values: submitted,
  }));
  mocks.broadcastPromo.mockResolvedValue({
    status: "completed",
    sms_queued: 2,
    emails_queued: 1,
    notifications_created: 2,
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("campaign draft and saved snapshot", () => {
  it("ignores a late preview after criteria change and requires a fresh preview", async () => {
    await renderEditor();
    let complete!: (value: { audience_count: number; audience_criteria: null }) => void;
    mocks.previewPromo.mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Preview audience" }));
    fireEvent.change(screen.getByLabelText("Province"), { target: { value: "Western" } });
    await act(async () => complete({ audience_count: 7, audience_criteria: null }));
    expect(
      (screen.getByRole("button", { name: "Broadcast to selected Buyers" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Preview audience" }));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Broadcast to selected Buyers" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: "Broadcast to selected Buyers" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.textContent).toContain("Western");
    expect(dialog.textContent).not.toContain("All active Buyers");
    fireEvent.click(within(dialog).getByRole("button", { name: "Broadcast to selected Buyers" }));
    await waitFor(() => expect(mocks.broadcastPromo).toHaveBeenCalledOnce());
    expect(mocks.broadcastPromo).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/i),
        audience: { province: "Western" },
        expectedAudienceCount: 3,
      }),
    );
  });

  it("retries the same sealed broadcast after close and reopen when the response is lost", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mocks.broadcastPromo.mockRejectedValueOnce(new Error("Network response lost"));
    mocks.broadcastPromo.mockResolvedValueOnce({
      job_id: "job-123",
      status: "queued",
      processed_count: 0,
      sms_queued: 0,
      emails_queued: 0,
      notifications_created: 0,
    });

    const firstView = renderEditorWithClient(queryClient);
    fireEvent.click(screen.getByRole("button", { name: "Preview audience" }));
    await screen.findByText("3 active buyers match");
    fireEvent.click(screen.getByRole("button", { name: "Broadcast to selected Buyers" }));
    const firstDialog = screen.getByRole("dialog");
    fireEvent.click(
      within(firstDialog).getByRole("button", { name: "Broadcast to selected Buyers" }),
    );
    await screen.findByText("Network response lost");

    const firstIntent = mocks.broadcastPromo.mock.calls[0]?.[0];
    expect(firstIntent).toEqual({
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/i),
      expectedAudienceCount: 3,
    });
    expect(
      (screen.getByLabelText("Promotional Banner Image URL") as HTMLInputElement).disabled,
    ).toBe(true);
    firstView.unmount();

    renderEditorWithClient(queryClient);
    expect(screen.getAllByText(/previous broadcast may have reached the server/i)).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Retry same broadcast" }));
    const retryDialog = screen.getByRole("dialog");
    fireEvent.click(within(retryDialog).getByRole("button", { name: "Retry same broadcast" }));

    await waitFor(() => expect(mocks.broadcastPromo).toHaveBeenCalledTimes(2));
    expect(mocks.broadcastPromo.mock.calls[1]?.[0]).toEqual(firstIntent);
    expect(screen.getByText(/Broadcast queued safely/i)).toBeTruthy();
  });

  it("requires explicit review after reload before another campaign can start", async () => {
    const firstClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mocks.broadcastPromo.mockRejectedValueOnce(new Error("Network response lost"));
    const firstView = renderEditorWithClient(firstClient);
    fireEvent.click(screen.getByRole("button", { name: "Preview audience" }));
    await screen.findByText("3 active buyers match");
    fireEvent.click(screen.getByRole("button", { name: "Broadcast to selected Buyers" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Broadcast to selected Buyers",
      }),
    );
    await screen.findByText("Network response lost");
    firstView.unmount();

    renderEditorWithClient(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
    expect(screen.getByRole("alert").textContent).toContain(
      "This page was reloaded before the previous broadcast result was confirmed",
    );
    expect(
      (screen.getByRole("button", { name: "Broadcast to selected Buyers" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(mocks.broadcastPromo).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "I verified no campaign job was created" }));
    expect(screen.queryByText(/This page was reloaded/i)).toBeNull();
    expect(mocks.broadcastPromo).toHaveBeenCalledOnce();
  });
  it("keeps newer edits dirty when an earlier in-flight save completes", async () => {
    await renderEditor();
    editBanner();
    const submitted = { ...values, promo_banner_url: "https://cdn.example.test/changed.webp" };
    let complete!: (response: { values: BusinessContentValues }) => void;
    mocks.saveBusinessContent.mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    fireEvent.change(screen.getByLabelText("Reason for this content change"), {
      target: { value: "First campaign update" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save business content" }));
    editBanner("https://cdn.example.test/newer.webp");
    fireEvent.change(screen.getByLabelText("Reason for this content change"), {
      target: { value: "Newer campaign update" },
    });
    await act(async () => complete({ values: submitted }));
    expect(
      (screen.getByLabelText("Promotional Banner Image URL") as HTMLInputElement).value,
    ).toContain("newer.webp");
    expect(
      (screen.getByLabelText("Reason for this content change") as HTMLTextAreaElement).value,
    ).toBe("Newer campaign update");
    expect(unloadIsBlocked()).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Broadcast to selected Buyers" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(mocks.saveBusinessContent).toHaveBeenCalledWith(submitted, "First campaign update");
  });

  it("warns on unload only while a draft differs, and removes the listener on unmount", async () => {
    const { unmount, onDirtyChange } = await renderEditor();
    expect(unloadIsBlocked()).toBe(false);
    editBanner();
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    expect(unloadIsBlocked()).toBe(true);
    editBanner(values.promo_banner_url);
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    expect(unloadIsBlocked()).toBe(false);
    editBanner();
    unmount();
    expect(unloadIsBlocked()).toBe(false);
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });

  it("also protects delivery copy and a typed change reason", async () => {
    await renderEditor();
    fireEvent.change(screen.getByLabelText("Reason for this content change"), {
      target: { value: "Draft reason" },
    });
    expect(unloadIsBlocked()).toBe(true);
    fireEvent.change(screen.getByLabelText("Reason for this content change"), {
      target: { value: "" },
    });
    fireEvent.change(screen.getByLabelText("Delivery headline"), {
      target: { value: "Updated delivery" },
    });
    expect(unloadIsBlocked()).toBe(true);
  });

  it("does not unlock broadcasting after a failed save or overwrite the draft on query refresh", async () => {
    const view = await renderEditor();
    editBanner();
    mocks.useAdminBusinessContent.mockReturnValue({
      data: { values: { ...values, promo_banner_url: "https://cdn.example.test/server.webp" } },
      isPending: false,
    });
    view.rerender(
      <Providers>
        <BusinessContentSection onDirtyChange={view.onDirtyChange} />
      </Providers>,
    );
    expect(
      (screen.getByLabelText("Promotional Banner Image URL") as HTMLInputElement).value,
    ).toContain("changed.webp");
    mocks.saveBusinessContent.mockRejectedValueOnce(new Error("Save failed. Try again."));
    fireEvent.change(screen.getByLabelText("Reason for this content change"), {
      target: { value: "Update seasonal promotion" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save business content" }));
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "Save failed. Try again.",
    );
    expect(
      (screen.getByRole("button", { name: "Broadcast to selected Buyers" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(unloadIsBlocked()).toBe(true);
    expect(mocks.broadcastPromo).not.toHaveBeenCalled();
  });

  it("clears dirty state after saving and confirms the server-returned campaign before broadcasting", async () => {
    await renderEditor();
    editBanner();
    mocks.saveBusinessContent.mockResolvedValueOnce({
      values: {
        ...values,
        promo_banner_url: "https://cdn.example.test/saved.webp",
        promo_banner_link_url: "https://example.test/canonical",
        campaign_type: "new_products",
      },
    });
    fireEvent.change(screen.getByLabelText("Reason for this content change"), {
      target: { value: "Update seasonal promotion" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save business content" }));
    await screen.findByText("Business content saved");
    await waitFor(() => expect(unloadIsBlocked()).toBe(false));
    expect(
      (screen.getByLabelText("Promotional Banner Image URL") as HTMLInputElement).value,
    ).toContain("saved.webp");
    fireEvent.click(screen.getByRole("button", { name: "Preview audience" }));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Broadcast to selected Buyers" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: "Broadcast to selected Buyers" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("https://example.test/canonical")).toBeTruthy();
    expect(within(dialog).getByText("New Products Arrived")).toBeTruthy();
    expect(mocks.broadcastPromo).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Broadcast to selected Buyers" }));
    await waitFor(() => expect(mocks.broadcastPromo).toHaveBeenCalledOnce());
  });

  it("marks a banner chosen from the media picker dirty and blocks broadcast until saved", async () => {
    await renderEditor();
    fireEvent.click(screen.getByRole("button", { name: "Choose from Media Library" }));
    fireEvent.click(screen.getByRole("button", { name: "Choose replacement banner" }));
    expect(
      (screen.getByLabelText("Promotional Banner Image URL") as HTMLInputElement).value,
    ).toContain("new-banner.webp");
    expect(unloadIsBlocked()).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Broadcast to selected Buyers" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });
});

describe("Dashboard campaign navigation", () => {
  async function renderDashboard(url = "/?section=business-content&keep=1") {
    window.history.replaceState(null, "", url);
    render(
      <Providers>
        <StrictMode>
          <App />
        </StrictMode>
      </Providers>,
    );
    if (url.includes("business-content"))
      await screen.findByLabelText("Promotional Banner Image URL");
    else await screen.findByText("Overview destination");
  }

  async function notify(kind = "order") {
    fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
    fireEvent.click(await screen.findByRole("button", { name: `Notify ${kind}` }));
  }

  function discardDialog() {
    return screen.findByRole("dialog", {
      name: "You have unsaved business content changes. Discard them?",
    });
  }

  function expectDraft() {
    expect(window.location.search).toBe("?section=business-content&keep=1");
    expect(
      (screen.getByLabelText("Promotional Banner Image URL") as HTMLInputElement).value,
    ).toContain("changed.webp");
    expect(unloadIsBlocked()).toBe(true);
  }

  it.each([
    ["order", "orders", "orderNumber", "AT-7"],
    ["buyer", "buyers", "buyerId", "2"],
    ["product", "catalog", "productId", "3"],
    ["media", "media", "mediaAssetId", "4"],
  ])(
    "guards header %s notification navigation and retains its destination",
    async (kind, section, key, value) => {
      await renderDashboard();
      editBanner();
      await notify(kind);
      fireEvent.click(within(await discardDialog()).getByRole("button", { name: "Cancel" }));
      expectDraft();
      await notify(kind);
      fireEvent.click(
        within(await discardDialog()).getByRole("button", { name: "Discard changes" }),
      );
      await waitFor(() =>
        expect(new URLSearchParams(window.location.search).get("section")).toBe(section),
      );
      expect(new URLSearchParams(window.location.search).get(key)).toBe(value);
      expect(new URLSearchParams(window.location.search).get("keep")).toBe("1");
      await waitFor(() => expect(unloadIsBlocked()).toBe(false));
    },
  );

  it("does not log out on cancel or Escape and calls logout only after discard", async () => {
    await renderDashboard();
    editBanner();
    const trigger = screen.getByRole("button", { name: "Logout" });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = await discardDialog();
    await waitFor(() => expect(document.activeElement).toBe(dialog));
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(mocks.logout).not.toHaveBeenCalled();
    expectDraft();
    fireEvent.click(trigger);
    fireEvent.click(within(await discardDialog()).getByRole("button", { name: "Cancel" }));
    expect(mocks.logout).not.toHaveBeenCalled();
    expectDraft();
    fireEvent.click(trigger);
    fireEvent.click(within(await discardDialog()).getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(mocks.logout).toHaveBeenCalledOnce());
  });

  it("retains a dirty draft and offers retry after logout fails", async () => {
    await renderDashboard();
    editBanner();
    mocks.logout.mockRejectedValueOnce(new Error("Logout failed. Try again."));
    fireEvent.click(screen.getByRole("button", { name: "Logout" }));
    fireEvent.click(within(await discardDialog()).getByRole("button", { name: "Discard changes" }));
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "Logout failed. Try again.",
    );
    expectDraft();
    fireEvent.click(within(await discardDialog()).getByRole("button", { name: "Discard changes" }));
    await waitFor(() => expect(mocks.logout).toHaveBeenCalledTimes(2));
  });

  it.each(["back", "forward"] as const)(
    "protects browser %s: cancel restores URL/draft; discard traverses the original entry",
    async (direction) => {
      // Seed entries through the actual App router so POP uses its history indexes.
      await renderDashboard(direction === "back" ? "/?keep=1" : undefined);
      await notify();
      await screen.findByText("Orders destination");
      const target = direction === "back" ? "?keep=1" : window.location.search;
      if (direction === "back") {
        fireEvent.click(screen.getByRole("button", { name: "Business content" }));
      } else {
        window.history.back();
      }
      await screen.findByLabelText("Promotional Banner Image URL");
      const draftUrl = window.location.search;
      editBanner();
      window.history[direction]();
      const dialog = await discardDialog();
      await waitFor(() => expect(window.location.search).toBe(draftUrl));
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      expect(
        (screen.getByLabelText("Promotional Banner Image URL") as HTMLInputElement).value,
      ).toContain("changed.webp");
      expect(unloadIsBlocked()).toBe(true);
      window.history[direction]();
      fireEvent.click(
        within(await discardDialog()).getByRole("button", { name: "Discard changes" }),
      );
      await waitFor(() => expect(window.location.search).toBe(target));
      await screen.findByText(direction === "back" ? "Overview destination" : "Orders destination");
      await waitFor(() => expect(unloadIsBlocked()).toBe(false));
      // No synthetic duplicate entries: the opposite traversal returns to the clean editor.
      window.history[direction === "back" ? "forward" : "back"]();
      await screen.findByLabelText("Promotional Banner Image URL");
      expect(window.location.search).toBe(draftUrl);
      expect(
        (screen.getByLabelText("Promotional Banner Image URL") as HTMLInputElement).value,
      ).toBe(values.promo_banner_url);
      expect(screen.queryByRole("dialog")).toBeNull();
    },
  );

  it("keeps the draft and URL on cancel, then navigates only after discard", async () => {
    await renderDashboard();
    editBanner();
    fireEvent.click(screen.getByRole("button", { name: "Overview" }));
    const dialog = screen.getByRole("dialog", {
      name: "You have unsaved business content changes. Discard them?",
    });
    expect(window.location.search).toContain("section=business-content");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(
      (screen.getByLabelText("Promotional Banner Image URL") as HTMLInputElement).value,
    ).toContain("changed.webp");
    fireEvent.click(screen.getByRole("button", { name: "Overview" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(await screen.findByText("Overview destination")).toBeTruthy();
    expect(new URLSearchParams(window.location.search).get("keep")).toBe("1");
    expect(unloadIsBlocked()).toBe(false);
  });

  it("does not prompt when selecting the current section or leaving a saved draft", async () => {
    await renderDashboard();
    editBanner();
    fireEvent.click(screen.getByRole("button", { name: "Business content" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.change(screen.getByLabelText("Reason for this content change"), {
      target: { value: "Update seasonal promotion" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save business content" }));
    await waitFor(() => expect(unloadIsBlocked()).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Overview" }));
    expect(await screen.findByText("Overview destination")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

vi.mock("../../../packages/shared/src/hooks/useEffectiveAccess", async () => {
  const { accessFixture } = await import("../../../packages/shared/test/accessFixture");
  return { useEffectiveAccess: () => accessFixture() };
});
