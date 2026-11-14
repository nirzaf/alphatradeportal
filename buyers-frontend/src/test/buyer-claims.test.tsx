import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BrowserRouter } from "react-router-dom";
import { LanguageProvider, QueryProvider } from "@alphatrade/shared";
import BuyerClaims from "@/components/dashboard/buyer/BuyerClaims";
import { listClaims, downloadClaimAttachment, type Claim } from "@/api/buyerFeatures";
vi.mock("@/api/buyerFeatures", () => ({ listClaims: vi.fn(), downloadClaimAttachment: vi.fn() }));
const claim: Claim = {
  id: 25,
  order_number: "AT-25",
  status: "under_review",
  reason: "damaged",
  notes: "Damaged packaging",
  created_at: "2026-09-01",
  updated_at: "2026-09-01",
  items: [{ order_item_id: 1, product_id: 1, quantity: 2 }],
  attachments: [
    {
      id: 2,
      filename: "evidence.webp",
      mime_type: "image/webp",
      size_bytes: 100,
      created_at: "2026-09-01",
    },
  ],
};
function mount() {
  return render(
    <BrowserRouter>
      <LanguageProvider>
        <QueryProvider>
          <BuyerClaims />
        </QueryProvider>
      </LanguageProvider>
    </BrowserRouter>,
  );
}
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

function previewTab() {
  return { opener: window as unknown, location: { href: "about:blank" }, close: vi.fn() };
}

beforeEach(() => {
  window.history.replaceState(null, "", "/?keep=1");
  vi.mocked(listClaims).mockResolvedValue([claim]);
  URL.createObjectURL = vi.fn(() => "blob:evidence");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it("renders status, notes, private evidence and actionable download errors", async () => {
  const preview = previewTab();
  vi.spyOn(window, "open").mockReturnValue(preview as unknown as Window);
  vi.mocked(downloadClaimAttachment).mockRejectedValueOnce(new Error("offline"));
  mount();
  expect(await screen.findByText("Damaged packaging")).toBeTruthy();
  expect(screen.getByRole("article").textContent).toContain("Under review");
  fireEvent.click(screen.getByRole("button", { name: "evidence.webp" }));
  expect(
    await screen.findByText("Could not retrieve this claim attachment. Try again."),
  ).toBeTruthy();
  expect(downloadClaimAttachment).toHaveBeenCalledWith(25, 2);
  // A failed download closes the tab it opened rather than leaving it blank.
  expect(preview.close).toHaveBeenCalled();
});

it("reports browser opening failure separately after retrieving private evidence", async () => {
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
  vi.mocked(downloadClaimAttachment).mockResolvedValueOnce({
    blob: new Blob(["proof"]),
    filename: "evidence.webp",
  });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "evidence.webp" }));
  expect(
    await screen.findByText(
      "The browser could not open the attachment. Allow pop-ups or try again.",
    ),
  ).toBeTruthy();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:evidence");
  expect(preview.close).toHaveBeenCalledOnce();
});

it("reports a blocked evidence tab without requesting the attachment", async () => {
  vi.spyOn(window, "open").mockImplementation(() => {
    throw new Error("pop-up blocked");
  });
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "evidence.webp" }));
  expect(
    await screen.findByText(
      "The browser could not open the attachment. Allow pop-ups or try again.",
    ),
  ).toBeTruthy();
  expect(downloadClaimAttachment).not.toHaveBeenCalled();
});

it("opens evidence in a new tab and keeps the claims page in this tab", async () => {
  const preview = previewTab();
  const open = vi.spyOn(window, "open").mockReturnValue(preview as unknown as Window);
  vi.mocked(downloadClaimAttachment).mockResolvedValueOnce({
    blob: new Blob(["proof"]),
    filename: "evidence.webp",
  });
  mount();
  const button = await screen.findByRole("button", { name: "evidence.webp" });
  const assign = interceptLocationAssign();
  fireEvent.click(button);
  await waitFor(() => expect(preview.location.href).toBe("blob:evidence"));
  // The tab opens during the click, before the download, so it is not blocked;
  // without "noopener" the handle is real, and opener is cleared instead.
  expect(open).toHaveBeenCalledWith("about:blank", "_blank");
  expect(preview.opener).toBeNull();
  expect(assign).not.toHaveBeenCalled();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("shows evidence in this tab only when the browser blocks the new tab", async () => {
  vi.spyOn(window, "open").mockReturnValue(null);
  vi.mocked(downloadClaimAttachment).mockResolvedValueOnce({
    blob: new Blob(["proof"]),
    filename: "evidence.webp",
  });
  mount();
  const button = await screen.findByRole("button", { name: "evidence.webp" });
  const assign = interceptLocationAssign();
  fireEvent.click(button);
  await waitFor(() => expect(assign).toHaveBeenCalledWith("blob:evidence"));
});

it("uses bounded cursor filters while preserving unrelated URL state", async () => {
  vi.mocked(listClaims).mockResolvedValue(
    Array.from({ length: 20 }, (_, i) => ({ ...claim, id: 25 - i, attachments: [] })),
  );
  mount();
  await screen.findAllByRole("article");
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  await waitFor(() => expect(window.location.search).toContain("claim_beforeId=6"));
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "approved" } });
  await waitFor(() => expect(vi.mocked(listClaims).mock.calls.at(-1)?.[1]).toBe("status=approved"));
  expect(window.location.search).toContain("keep=1");
  expect(window.location.search).not.toContain("beforeId");
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "AT-25" } });
  await waitFor(() =>
    expect(vi.mocked(listClaims).mock.calls.at(-1)?.[1]).toContain("orderNumber=AT-25"),
  );
});

it("offers retry for a failed claim list and renders an empty result after recovery", async () => {
  vi.mocked(listClaims).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce([]);
  mount();
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(screen.queryAllByRole("article")).toHaveLength(0);
  expect(screen.getByRole("button", { name: "Next" })).toHaveProperty("disabled", true);
});
