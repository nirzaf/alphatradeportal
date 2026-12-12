import { MemoryRouter } from "react-router-dom";
import { StrictMode, type ReactNode } from "react";
import { transferableAbortController } from "node:util";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider, QueryProvider, type PortalData } from "@alphatrade/shared";
import BusinessContentSection from "@/components/dashboard/BusinessContentSection";
import BannerSection from "@/components/dashboard/BannerSection";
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
vi.mock("@/components/dashboard/PromotionWorkflowSection", () => ({
  default: () => <section aria-label="Promotion workflow" />,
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
      <MemoryRouter initialEntries={["/?section=business-content&marketingTab=website-content"]}>
        <BusinessContentSection onDirtyChange={onDirtyChange} />
      </MemoryRouter>
    </Providers>,
  );
  await screen.findByLabelText("Delivery headline");
  return { ...view, onDirtyChange };
}

function editBusinessContent(value = "Updated delivery headline") {
  fireEvent.change(screen.getByLabelText("Delivery headline"), { target: { value } });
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

describe("business content draft and saved snapshot", () => {
  it("keeps newer edits dirty when an earlier in-flight save completes", async () => {
    await renderEditor();
    editBusinessContent();
    const submitted = { ...values, delivery_headline: "Updated delivery headline" };
    let complete!: (response: { values: BusinessContentValues }) => void;
    mocks.saveBusinessContent.mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    fireEvent.change(screen.getByLabelText("Reason for this content change"), {
      target: { value: "First delivery policy update" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save business content" }));
    editBusinessContent("Newer delivery headline");
    fireEvent.change(screen.getByLabelText("Reason for this content change"), {
      target: { value: "Newer campaign update" },
    });
    await act(async () => complete({ values: submitted }));
    expect((screen.getByLabelText("Delivery headline") as HTMLInputElement).value).toBe(
      "Newer delivery headline",
    );
    expect(
      (screen.getByLabelText("Reason for this content change") as HTMLTextAreaElement).value,
    ).toBe("Newer campaign update");
    expect(unloadIsBlocked()).toBe(true);
    expect(mocks.saveBusinessContent).toHaveBeenCalledWith(
      expect.objectContaining({
        delivery_headline: "Updated delivery headline",
        localized: {
          delivery_headline: { en: "Updated delivery headline", si: "", ta: "" },
        },
      }),
      "First delivery policy update",
    );
  });

  it("warns on unload only while a draft differs, and removes the listener on unmount", async () => {
    const { unmount, onDirtyChange } = await renderEditor();
    expect(unloadIsBlocked()).toBe(false);
    editBusinessContent();
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    expect(unloadIsBlocked()).toBe(true);
    editBusinessContent(values.delivery_headline);
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    expect(unloadIsBlocked()).toBe(false);
    editBusinessContent();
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

  it("preserves an unsaved draft after a failed save or query refresh", async () => {
    const view = await renderEditor();
    editBusinessContent();
    mocks.useAdminBusinessContent.mockReturnValue({
      data: { values: { ...values, promo_banner_url: "https://cdn.example.test/server.webp" } },
      isPending: false,
    });
    view.rerender(
      <Providers>
        <MemoryRouter initialEntries={["/?section=business-content&marketingTab=website-content"]}>
          <BusinessContentSection onDirtyChange={view.onDirtyChange} />
        </MemoryRouter>
      </Providers>,
    );
    expect((screen.getByLabelText("Delivery headline") as HTMLInputElement).value).toBe(
      "Updated delivery headline",
    );
    mocks.saveBusinessContent.mockRejectedValueOnce(new Error("Save failed. Try again."));
    fireEvent.change(screen.getByLabelText("Reason for this content change"), {
      target: { value: "Update seasonal promotion" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save business content" }));
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      "The business content save is unconfirmed. Check the saved settings before trying again.",
    );
    expect(unloadIsBlocked()).toBe(true);
  });

  it("clears dirty state after saving and adopts the server-returned business content", async () => {
    await renderEditor();
    editBusinessContent();
    mocks.saveBusinessContent.mockResolvedValueOnce({
      values: {
        ...values,
        delivery_headline: "Saved delivery headline",
      },
    });
    fireEvent.change(screen.getByLabelText("Reason for this content change"), {
      target: { value: "Update delivery information" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save business content" }));
    await screen.findByText("Business content saved");
    await waitFor(() => expect(unloadIsBlocked()).toBe(false));
    expect((screen.getByLabelText("Delivery headline") as HTMLInputElement).value).toBe(
      "Saved delivery headline",
    );
  });
});

it("keeps the mobile tool picker keyboard accessible without changing a dirty form", async () => {
  await renderEditor();
  editBusinessContent("Delivery instructions in progress");
  const nav = within(screen.getByRole("navigation", { name: "Marketing Hub" }));
  const menu = nav.getByRole("button", { name: /All tools/ });
  expect(menu.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(menu);
  const history = nav.getByRole("link", { name: "Facebook publishing history" });
  expect(history.getAttribute("href")).toContain("marketingTab=history");
  expect(menu.getAttribute("aria-expanded")).toBe("true");
  fireEvent.keyDown(history, { key: "Escape" });
  expect(menu.getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(menu);
  expect(screen.getByLabelText("Delivery headline")).toHaveProperty(
    "value",
    "Delivery instructions in progress",
  );
  expect(mocks.saveBusinessContent).not.toHaveBeenCalled();
});

it("shows the published banner and directs changes to the reviewed workflow", () => {
  mocks.useAdminBusinessContent.mockReturnValue({
    data: {
      values: {
        ...values,
        promo_banner_url: "https://cdn.example.test/active.webp",
        promo_banner_active: true,
      },
    },
    isPending: false,
  });
  render(
    <LanguageProvider fixedLanguage="en">
      <BannerSection />
    </LanguageProvider>,
  );
  expect(screen.getByRole("img", { name: "Promotional Banner" }).getAttribute("src")).toBe(
    "https://cdn.example.test/active.webp",
  );
  expect(screen.getByText(/authorized Marketing Hub operator/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  expect(mocks.saveBusinessContent).not.toHaveBeenCalled();
});

it("retries an unavailable current banner without showing an empty banner", async () => {
  const refetch = vi.fn();
  mocks.useAdminBusinessContent.mockReturnValue({ isError: true, refetch });
  render(
    <LanguageProvider fixedLanguage="en">
      <BannerSection />
    </LanguageProvider>,
  );
  expect(screen.getByRole("alert").textContent).toBe(
    "Could not load the current promotional banner. Try again.",
  );
  expect(screen.queryByText("No promotional banner is active.")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(refetch).toHaveBeenCalledOnce();
});

describe("Dashboard campaign navigation", () => {
  async function renderDashboard(
    url = "/?section=business-content&marketingTab=website-content&keep=1",
  ) {
    window.history.replaceState(null, "", url);
    render(
      <Providers>
        <StrictMode>
          <App />
        </StrictMode>
      </Providers>,
    );
    if (url.includes("business-content")) await screen.findByLabelText("Delivery headline");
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
    expect(window.location.search).toBe(
      "?section=business-content&marketingTab=website-content&keep=1",
    );
    expect((screen.getByLabelText("Delivery headline") as HTMLInputElement).value).toBe(
      "Updated delivery headline",
    );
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
      editBusinessContent();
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
    editBusinessContent();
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
    editBusinessContent();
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
      let target = window.location.search;
      if (direction === "back") {
        fireEvent.click(screen.getByRole("button", { name: "Marketing Hub" }));
        const website = await screen.findByRole("link", { name: "Business content" });
        target = window.location.search;
        fireEvent.click(website);
      } else {
        window.history.back();
      }
      await screen.findByLabelText("Delivery headline");
      const draftUrl = window.location.search;
      editBusinessContent();
      window.history[direction]();
      const dialog = await discardDialog();
      await waitFor(() => expect(window.location.search).toBe(draftUrl));
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      expect((screen.getByLabelText("Delivery headline") as HTMLInputElement).value).toBe(
        "Updated delivery headline",
      );
      expect(unloadIsBlocked()).toBe(true);
      window.history[direction]();
      fireEvent.click(
        within(await discardDialog()).getByRole("button", { name: "Discard changes" }),
      );
      await waitFor(() => expect(window.location.search).toBe(target));
      if (direction === "back") await screen.findByRole("heading", { name: "Marketing Hub" });
      else await screen.findByText("Orders destination");
      await waitFor(() => expect(unloadIsBlocked()).toBe(false));
      // No synthetic duplicate entries: the opposite traversal returns to the clean editor.
      window.history[direction === "back" ? "forward" : "back"]();
      await screen.findByLabelText("Delivery headline");
      expect(window.location.search).toBe(draftUrl);
      expect((screen.getByLabelText("Delivery headline") as HTMLInputElement).value).toBe(
        values.delivery_headline,
      );
      expect(screen.queryByRole("dialog")).toBeNull();
    },
  );

  it("keeps the draft and URL on cancel, then navigates only after discard", async () => {
    await renderDashboard();
    editBusinessContent();
    fireEvent.click(screen.getByRole("button", { name: "Overview" }));
    const dialog = screen.getByRole("dialog", {
      name: "You have unsaved business content changes. Discard them?",
    });
    expect(window.location.search).toContain("section=business-content");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect((screen.getByLabelText("Delivery headline") as HTMLInputElement).value).toBe(
      "Updated delivery headline",
    );
    fireEvent.click(screen.getByRole("button", { name: "Overview" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(await screen.findByText("Overview destination")).toBeTruthy();
    expect(new URLSearchParams(window.location.search).get("keep")).toBe("1");
    expect(unloadIsBlocked()).toBe(false);
  });

  it("does not prompt when selecting the current section or leaving a saved draft", async () => {
    await renderDashboard();
    editBusinessContent();
    fireEvent.click(screen.getByRole("button", { name: "Marketing Hub" }));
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
