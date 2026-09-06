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
beforeEach(() => {
  window.history.replaceState(null, "", "/?keep=1");
  vi.mocked(listClaims).mockResolvedValue([claim]);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it("renders status, notes, private evidence and actionable download errors", async () => {
  vi.mocked(downloadClaimAttachment).mockRejectedValueOnce(new Error("offline"));
  mount();
  expect(await screen.findByText("Damaged packaging")).toBeTruthy();
  expect(screen.getByRole("article").textContent).toContain("Under review");
  fireEvent.click(screen.getByRole("button", { name: "evidence.webp" }));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(downloadClaimAttachment).toHaveBeenCalledWith(25, 2);
  const open = vi.spyOn(window, "open").mockReturnValue({} as Window);
  URL.createObjectURL = vi.fn(() => "blob:evidence");
  URL.revokeObjectURL = vi.fn();
  vi.mocked(downloadClaimAttachment).mockResolvedValueOnce({
    blob: new Blob(["proof"]),
    filename: "evidence.webp",
  });
  fireEvent.click(screen.getByRole("button", { name: "evidence.webp" }));
  await waitFor(() =>
    expect(open).toHaveBeenCalledWith("blob:evidence", "_blank", "noopener,noreferrer"),
  );
  expect(screen.queryByRole("alert")).toBeNull();
  open.mockRestore();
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
