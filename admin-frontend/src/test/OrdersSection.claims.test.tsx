import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { LanguageProvider } from "@alphatrade/shared";
import OrdersSection from "@/components/dashboard/OrdersSection";
import { downloadAdminClaimAttachment, listAdminClaims, type AdminClaim } from "@/api/adminClaims";

vi.mock("@/api/adminClaims", () => ({
  downloadAdminClaimAttachment: vi.fn(),
  getAdminClaim: vi.fn(),
  listAdminClaims: vi.fn(),
  updateAdminClaim: vi.fn(),
}));

const claim: AdminClaim = {
  id: 31,
  order_number: "AT-31",
  status: "under_review",
  reason: "damaged",
  notes: null,
  created_at: "2026-09-01",
  updated_at: "2026-09-01",
  items: [{ order_item_id: 1, product_id: 1, quantity: 1 }],
  attachments: [
    {
      id: 4,
      filename: "damage.webp",
      mime_type: "image/webp",
      size_bytes: 100,
      created_at: "2026-09-01",
    },
  ],
};
const originalLocation = window.location;
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

/** Observe navigation of this tab; jsdom's own Location.assign cannot be spied on. */
function interceptLocationAssign() {
  const assign = vi.fn();
  const { href, origin, protocol, host, hostname, port, pathname, search, hash } = originalLocation;
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { href, origin, protocol, host, hostname, port, pathname, search, hash, assign },
  });
  return assign;
}

function mount() {
  return render(
    <MemoryRouter>
      <LanguageProvider fixedLanguage="en">
        <OrdersSection
          orders={[]}
          loading={false}
          error=""
          page={1}
          totalCount={0}
          submittedOrders={0}
          search=""
          status=""
          onSearch={vi.fn()}
          onStatus={vi.fn()}
          onOpenOrder={vi.fn()}
          onPage={vi.fn()}
        />
      </LanguageProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.mocked(listAdminClaims).mockResolvedValue([claim]);
  URL.createObjectURL = vi.fn(() => "blob:damage");
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  cleanup();
  Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it("opens claim evidence in a new tab and keeps the claim review in this tab", async () => {
  const preview = { opener: window as unknown, location: { href: "about:blank" }, close: vi.fn() };
  const open = vi.spyOn(window, "open").mockReturnValue(preview as unknown as Window);
  vi.mocked(downloadAdminClaimAttachment).mockResolvedValueOnce({
    blob: new Blob(["proof"]),
    filename: "damage.webp",
  });
  mount();
  const button = await screen.findByRole("button", { name: "damage.webp" });
  const assign = interceptLocationAssign();

  fireEvent.click(button);

  await waitFor(() => expect(preview.location.href).toBe("blob:damage"));
  expect(open).toHaveBeenCalledWith("about:blank", "_blank");
  expect(preview.opener).toBeNull();
  expect(assign).not.toHaveBeenCalled();
  expect(downloadAdminClaimAttachment).toHaveBeenCalledWith(31, 4);
});

it("closes the opened tab and reports the error when the download fails", async () => {
  const preview = { opener: window as unknown, location: { href: "about:blank" }, close: vi.fn() };
  vi.spyOn(window, "open").mockReturnValue(preview as unknown as Window);
  vi.mocked(downloadAdminClaimAttachment).mockRejectedValueOnce(new Error("Evidence unavailable"));
  mount();

  fireEvent.click(await screen.findByRole("button", { name: "damage.webp" }));

  expect(
    await screen.findByText("Could not retrieve this claim attachment. Try again."),
  ).toBeTruthy();
  expect(preview.close).toHaveBeenCalled();
  expect(preview.location.href).toBe("about:blank");
});

it("reports browser opening failure separately after retrieving claim evidence", async () => {
  const preview = {
    opener: window as unknown,
    location: {
      set href(_value: string) {
        throw new Error("browser refused the blob");
      },
    },
    close: vi.fn(),
  };
  vi.spyOn(window, "open").mockReturnValue(preview as unknown as Window);
  vi.mocked(downloadAdminClaimAttachment).mockResolvedValueOnce({
    blob: new Blob(["proof"]),
    filename: "damage.webp",
  });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "damage.webp" }));
  expect(
    await screen.findByText(
      "The browser could not open the attachment. Allow pop-ups or try again.",
    ),
  ).toBeTruthy();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:damage");
  expect(preview.close).toHaveBeenCalledOnce();
});

it("reports a blocked evidence tab without requesting the attachment", async () => {
  vi.spyOn(window, "open").mockImplementation(() => {
    throw new Error("pop-up blocked");
  });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "damage.webp" }));
  expect(
    await screen.findByText(
      "The browser could not open the attachment. Allow pop-ups or try again.",
    ),
  ).toBeTruthy();
  expect(downloadAdminClaimAttachment).not.toHaveBeenCalled();
});

it("shows claim evidence in this tab only when the browser blocks the new tab", async () => {
  vi.spyOn(window, "open").mockReturnValue(null);
  vi.mocked(downloadAdminClaimAttachment).mockResolvedValueOnce({
    blob: new Blob(["proof"]),
    filename: "damage.webp",
  });
  mount();
  const button = await screen.findByRole("button", { name: "damage.webp" });
  const assign = interceptLocationAssign();

  fireEvent.click(button);

  await waitFor(() => expect(assign).toHaveBeenCalledWith("blob:damage"));
});

vi.mock("../../../packages/shared/src/hooks/useEffectiveAccess", async () => {
  const { accessFixture } = await import("../../../packages/shared/test/accessFixture");
  return { useEffectiveAccess: () => accessFixture() };
});
