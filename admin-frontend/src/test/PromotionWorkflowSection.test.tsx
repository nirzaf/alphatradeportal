import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PromotionWorkflowSection from "@/components/dashboard/PromotionWorkflowSection";
import type { PromotionRevision } from "@/api/promotions";

const mocks = vi.hoisted(() => ({
  actorId: 1,
  products: vi.fn(),
  promotions: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  submit: vi.fn(),
  review: vi.fn(),
  schedule: vi.fn(),
  cancelSchedule: vi.fn(),
  preview: vi.fn(),
  broadcast: vi.fn(),
}));

vi.mock("@alphatrade/shared/auth", () => ({
  useAuth: () => ({ user: { id: mocks.actorId }, loading: false }),
}));

vi.mock("@/components/dashboard/PromotionOutcomesPanel", () => ({
  default: () => null,
}));

vi.mock("@/components/dashboard/FacebookPagePublishing", () => ({
  default: () => <div data-testid="facebook-page-publishing" />,
}));

vi.mock("@/api/promotions", () => ({
  listPromotionProducts: mocks.products,
  listPromotions: mocks.promotions,
  createPromotionRevision: mocks.create,
  updatePromotionRevision: mocks.update,
  submitPromotionRevision: mocks.submit,
  reviewPromotionRevision: mocks.review,
  schedulePromotionBanner: mocks.schedule,
  cancelPromotionSchedule: mocks.cancelSchedule,
  previewPromotionAudience: mocks.preview,
  broadcastPromotion: mocks.broadcast,
}));

const product = { id: 7, name: "Integration tea", assetUrl: "https://cdn.example.test/tea.webp" };
const approvedRevision = {
  draftId: "draft-1",
  revisionId: "revision-1",
  version: 1,
  createdBy: "2",
  createdAt: "2026-11-01T06:00:00Z",
  productId: 7,
  productName: "Integration tea",
  assetUrl: product.assetUrl,
  destinationUrl: "https://alphatradecentre.com/?product=7",
  captionEn: "Fresh tea",
  captionTa: "புதிய தேநீர்",
  captionSi: "නැවුම් තේ",
  campaignType: "promotional_offers" as const,
  audience: {},
  contentHash: "a".repeat(64),
  status: "approved" as const,
  latestReason: "Reviewed by an independent operator",
};

function renderWorkflow() {
  return render(
    <LanguageProvider fixedLanguage="en">
      <PromotionWorkflowSection />
    </LanguageProvider>,
  );
}

beforeEach(() => {
  mocks.actorId = 1;
  mocks.products.mockResolvedValue([product]);
  mocks.promotions.mockResolvedValue({
    revisions: [approvedRevision],
    schedules: [],
    scheduleVersion: 0,
  });
  mocks.create.mockResolvedValue(approvedRevision);
  mocks.update.mockResolvedValue(approvedRevision);
  mocks.submit.mockResolvedValue({ ...approvedRevision, status: "submitted" });
  mocks.review.mockResolvedValue(approvedRevision);
  mocks.schedule.mockResolvedValue({});
  mocks.cancelSchedule.mockResolvedValue({});
  mocks.preview.mockResolvedValue({
    audience_count: 8,
    audience_criteria: {},
    promotion_revision_id: approvedRevision.revisionId,
    content_hash: approvedRevision.contentHash,
  });
  mocks.broadcast.mockResolvedValue({ status: "queued" });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  window.sessionStorage.clear();
});

describe("promotion workflow", () => {
  it("keeps Facebook Page connection available when no promotion exists", async () => {
    mocks.products.mockResolvedValue([]);
    mocks.promotions.mockResolvedValue({ revisions: [], schedules: [], scheduleVersion: 0 });
    renderWorkflow();

    expect(await screen.findByTestId("facebook-page-publishing")).toBeTruthy();
  });

  it("requires an audience preview and a separate confirmation before queueing", async () => {
    renderWorkflow();

    const reviewButton = await screen.findByRole("button", { name: "Review and queue campaign" });
    expect((reviewButton as HTMLButtonElement).disabled).toBe(true);
    const previewButton = screen.getByRole("button", { name: "Preview audience" });
    await waitFor(() => expect((previewButton as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(previewButton);
    await waitFor(() => expect(mocks.preview).toHaveBeenCalledOnce());
    await screen.findByText("8 active buyers match");
    fireEvent.click(reviewButton);

    const dialog = await screen.findByRole("dialog", { name: "Confirm campaign audience" });
    expect(within(dialog).getByText("8 active buyers match")).toBeTruthy();
    expect(within(dialog).getByText(/Current Buyer status and channel preferences/)).toBeTruthy();
    expect(mocks.broadcast).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Broadcast to selected Buyers" }));
    await waitFor(() =>
      expect(mocks.broadcast).toHaveBeenCalledWith(
        expect.objectContaining({
          promotionRevisionId: approvedRevision.revisionId,
          expectedAudienceCount: 8,
        }),
      ),
    );
  });

  it("reuses the exact campaign intent after an ambiguous network failure", async () => {
    mocks.broadcast.mockRejectedValueOnce(new Error("Network response lost"));
    renderWorkflow();

    const previewButton = await screen.findByRole("button", { name: "Preview audience" });
    await waitFor(() => expect((previewButton as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(previewButton);
    await screen.findByText("8 active buyers match");
    const reviewButton = screen.getByRole("button", { name: "Review and queue campaign" });
    await waitFor(() => expect((reviewButton as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(reviewButton);

    const dialog = await screen.findByRole("dialog", { name: "Confirm campaign audience" });
    const confirm = within(dialog).getByRole("button", { name: "Broadcast to selected Buyers" });
    fireEvent.click(confirm);
    expect((await screen.findByRole("alert")).textContent).toContain("Network response lost");
    await waitFor(() => expect(mocks.broadcast).toHaveBeenCalledTimes(1));
    const storedIntent = window.sessionStorage.getItem("atc:admin:promotion-broadcast:1");
    expect(storedIntent).not.toBeNull();

    fireEvent.click(confirm);
    await waitFor(() => expect(mocks.broadcast).toHaveBeenCalledTimes(2));
    expect(mocks.broadcast.mock.calls[1]?.[0]).toEqual(mocks.broadcast.mock.calls[0]?.[0]);
    expect(window.sessionStorage.getItem("atc:admin:promotion-broadcast:1")).toBeNull();
  });

  it("requires a new preview after the server reports a changed audience", async () => {
    mocks.broadcast.mockRejectedValueOnce(
      new RequestError("Audience changed", 409, "CAMPAIGN_AUDIENCE_CHANGED"),
    );
    renderWorkflow();

    const previewButton = await screen.findByRole("button", { name: "Preview audience" });
    await waitFor(() => expect((previewButton as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(previewButton);
    await screen.findByText("8 active buyers match");
    const reviewButton = screen.getByRole("button", { name: "Review and queue campaign" });
    await waitFor(() => expect((reviewButton as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(reviewButton);
    const firstDialog = await screen.findByRole("dialog", { name: "Confirm campaign audience" });
    fireEvent.click(
      within(firstDialog).getByRole("button", { name: "Broadcast to selected Buyers" }),
    );

    expect((await screen.findByRole("alert")).textContent).toContain(
      "The promotion changed after preview",
    );
    expect(window.sessionStorage.getItem("atc:admin:promotion-broadcast:1")).toBeNull();
    await waitFor(() => expect((previewButton as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(previewButton);
    await waitFor(() => expect(mocks.preview).toHaveBeenCalledTimes(2));
    fireEvent.click(reviewButton);
    const refreshedDialog = await screen.findByRole("dialog", {
      name: "Confirm campaign audience",
    });
    fireEvent.click(
      within(refreshedDialog).getByRole("button", { name: "Broadcast to selected Buyers" }),
    );

    await waitFor(() => expect(mocks.broadcast).toHaveBeenCalledTimes(2));
    expect(mocks.broadcast.mock.calls[1]?.[0].idempotencyKey).not.toBe(
      mocks.broadcast.mock.calls[0]?.[0].idempotencyKey,
    );
  });

  it("shows the saved campaign audience in the confirmation", async () => {
    mocks.promotions.mockResolvedValue({
      revisions: [{ ...approvedRevision, audience: { province: "Central" } }],
      schedules: [],
      scheduleVersion: 0,
    });
    mocks.preview.mockResolvedValue({
      audience_count: 3,
      audience_criteria: { province: "Central" },
      promotion_revision_id: approvedRevision.revisionId,
      content_hash: approvedRevision.contentHash,
    });
    renderWorkflow();

    const previewButton = await screen.findByRole("button", { name: "Preview audience" });
    await waitFor(() => expect((previewButton as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(previewButton);
    await screen.findByText("3 active buyers match");
    fireEvent.click(screen.getByRole("button", { name: "Review and queue campaign" }));

    const dialog = await screen.findByRole("dialog", { name: "Confirm campaign audience" });
    expect(within(dialog).getByText("Province: Central")).toBeTruthy();
  });

  it("does not offer an author approval action", async () => {
    mocks.promotions.mockResolvedValue({
      revisions: [{ ...approvedRevision, createdBy: "1", status: "submitted" }],
      schedules: [],
      scheduleVersion: 0,
    });
    renderWorkflow();

    expect(await screen.findByText(/cannot approve or revoke it/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Approve" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(mocks.review).not.toHaveBeenCalled();
  });

  it("saves the audience criteria as part of a new immutable revision", async () => {
    mocks.promotions.mockResolvedValue({ revisions: [], schedules: [], scheduleVersion: 0 });
    mocks.create.mockImplementation(async (body) => ({
      ...approvedRevision,
      status: "draft",
      createdBy: String(mocks.actorId),
      audience: body.audience,
    }));
    renderWorkflow();

    fireEvent.change(await screen.findByLabelText("Province", { exact: true }), {
      target: { value: "Central" },
    });
    fireEvent.change(screen.getByLabelText("English caption"), {
      target: { value: "Fresh tea promotion" },
    });
    fireEvent.change(screen.getByLabelText("Tamil caption"), {
      target: { value: "தேநீர் விளம்பரம்" },
    });
    fireEvent.change(screen.getByLabelText("Sinhala caption"), {
      target: { value: "තේ ප්‍රවර්ධනය" },
    });
    fireEvent.change(screen.getByLabelText("Reason for this action"), {
      target: { value: "Create a province-specific promotion" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save new revision" }));

    await waitFor(() => {
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({ audience: { province: "Central" } }),
        expect.any(String),
      );
    });
  });

  it("explains invalid audience criteria instead of silently disabling save", async () => {
    mocks.promotions.mockResolvedValue({ revisions: [], schedules: [], scheduleVersion: 0 });
    renderWorkflow();

    fireEvent.change(await screen.findByLabelText("Purchased within days", { exact: true }), {
      target: { value: "0" },
    });
    fireEvent.change(screen.getByLabelText("English caption"), {
      target: { value: "Fresh tea promotion" },
    });
    fireEvent.change(screen.getByLabelText("Tamil caption"), {
      target: { value: "தேநீர் விளம்பரம்" },
    });
    fireEvent.change(screen.getByLabelText("Sinhala caption"), {
      target: { value: "තේ ප්‍රවර්ධනය" },
    });
    fireEvent.change(screen.getByLabelText("Reason for this action"), {
      target: { value: "Create a valid campaign revision" },
    });
    const saveButton = screen.getByRole("button", { name: "Save new revision" });
    expect((saveButton as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(saveButton);

    expect((await screen.findByRole("alert")).textContent).toContain(
      "Enter valid audience criteria",
    );
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("keeps approved revision criteria immutable in the authoring form", async () => {
    mocks.promotions.mockResolvedValue({
      revisions: [
        {
          ...approvedRevision,
          createdBy: "1",
          audience: { province: "Central" },
        },
      ],
      schedules: [],
      scheduleVersion: 0,
    });
    renderWorkflow();

    const province = await screen.findByLabelText("Province", { exact: true });
    const previewButton = screen.getByRole("button", { name: "Preview audience" });
    await waitFor(() => expect((previewButton as HTMLButtonElement).disabled).toBe(false));
    expect((province.closest("fieldset") as HTMLFieldSetElement).disabled).toBe(true);
    expect((previewButton as HTMLButtonElement).disabled).toBe(false);
  });

  it("creates an explicit user-controlled WhatsApp handoff with the selected caption language", async () => {
    renderWorkflow();
    const whatsapp = await screen.findByRole("link", { name: "Share with WhatsApp" });
    const englishShare = new URL(whatsapp.getAttribute("href")!).searchParams.get("text")!;
    expect(englishShare.split("\n")[0]).toBe("Fresh tea");
    const englishLink = new URL(englishShare.split("\n")[1]!);
    expect(englishLink.searchParams.get("product")).toBe("7");
    expect(new URLSearchParams(englishLink.hash.slice(1)).get("promotion")).toBe(
      approvedRevision.revisionId,
    );
    fireEvent.change(screen.getByLabelText("Caption language for handoff"), {
      target: { value: "ta" },
    });
    const tamilShare = new URL(whatsapp.getAttribute("href")!).searchParams.get("text")!;
    expect(tamilShare.split("\n")[0]).toBe("புதிய தேநீர்");
    expect(new URL(tamilShare.split("\n")[1]!).searchParams.get("product")).toBe("7");
  });

  it.each([
    ["en", "Fresh tea"],
    ["ta", "புதிய தேநீர்"],
    ["si", "නැවුම් තේ"],
  ])(
    "copies the selected %s caption when native sharing is unavailable",
    async (language, caption) => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      vi.stubGlobal("navigator", { clipboard: { writeText } });
      renderWorkflow();

      fireEvent.change(await screen.findByLabelText("Caption language for handoff"), {
        target: { value: language },
      });
      fireEvent.click(screen.getByRole("button", { name: "Open share options" }));

      await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
      const copied = writeText.mock.calls[0]![0] as string;
      const [copiedCaption, copiedUrl] = copied.split("\n");
      expect(copiedCaption).toBe(caption);
      const link = new URL(copiedUrl!);
      expect(link.searchParams.get("product")).toBe("7");
      expect(new URLSearchParams(link.hash.slice(1)).get("promotion")).toBe(
        approvedRevision.revisionId,
      );
    },
  );

  it("passes the selected caption to the native share sheet", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { share });
    renderWorkflow();

    fireEvent.change(await screen.findByLabelText("Caption language for handoff"), {
      target: { value: "ta" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Open share options" }));

    await waitFor(() => expect(share).toHaveBeenCalledOnce());
    expect(share).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Integration tea", text: "புதிய தேநீர்" }),
    );
    const link = new URL(share.mock.calls[0]![0].url);
    expect(link.searchParams.get("product")).toBe("7");
    expect(new URLSearchParams(link.hash.slice(1)).get("promotion")).toBe(
      approvedRevision.revisionId,
    );
  });

  it("copies a revision-specific product link", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    renderWorkflow();

    fireEvent.click(await screen.findByRole("button", { name: "Copy product link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledOnce());
    const link = new URL(writeText.mock.calls[0]![0] as string);
    expect(link.searchParams.get("product")).toBe("7");
    expect(new URLSearchParams(link.hash.slice(1)).get("promotion")).toBe(
      approvedRevision.revisionId,
    );
  });

  it("copies the selected caption from the clearly labelled copy action", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    renderWorkflow();

    fireEvent.change(await screen.findByLabelText("Caption language for handoff"), {
      target: { value: "si" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Copy caption" }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith("නැවුම් තේ"));
  });

  it("reports a clipboard failure without claiming the link was copied", async () => {
    const writeText = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("Clipboard unavailable"));
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    renderWorkflow();

    fireEvent.click(await screen.findByRole("button", { name: "Open share options" }));
    await screen.findByText("The Buyer product link was copied.");
    fireEvent.click(screen.getByRole("button", { name: "Open share options" }));

    expect((await screen.findByRole("alert")).textContent).toContain("Copy is unavailable");
    expect(screen.queryByText("The Buyer product link was copied.")).toBeNull();
  });

  it("does not expose handoff controls for an unapproved revision", async () => {
    mocks.promotions.mockResolvedValue({
      revisions: [{ ...approvedRevision, status: "submitted" }],
      schedules: [],
      scheduleVersion: 0,
    });
    renderWorkflow();

    await screen.findByText(/Status: submitted/);
    expect(screen.queryByRole("button", { name: "Open share options" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Share with WhatsApp" })).toBeNull();
  });

  it("reuses the same create operation after an uncertain response", async () => {
    let revisions: PromotionRevision[] = [];
    mocks.promotions.mockImplementation(async () => ({
      revisions,
      schedules: [],
      scheduleVersion: 0,
    }));
    mocks.create
      .mockRejectedValueOnce(new Error("Network response lost"))
      .mockImplementationOnce(async () => {
        const created = { ...approvedRevision, status: "draft" as const };
        revisions = [created];
        return created;
      });
    renderWorkflow();

    fireEvent.change(await screen.findByLabelText("English caption"), {
      target: { value: "Fresh tea promotion" },
    });
    fireEvent.change(screen.getByLabelText("Tamil caption"), {
      target: { value: "தேநீர் விளம்பரம்" },
    });
    fireEvent.change(screen.getByLabelText("Sinhala caption"), {
      target: { value: "තේ ප්‍රවර්ධනය" },
    });
    fireEvent.change(screen.getByLabelText("Reason for this action"), {
      target: { value: "Create an approved product promotion" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save new revision" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Network response lost");

    fireEvent.click(screen.getByRole("button", { name: "Save new revision" }));
    await waitFor(() => {
      expect(
        screen
          .getAllByRole("status")
          .some((status) => status.textContent?.includes("Status: draft")),
      ).toBe(true);
    });
    expect(mocks.create).toHaveBeenCalledTimes(2);
    expect(mocks.create.mock.calls[0]?.[1]).toBe(mocks.create.mock.calls[1]?.[1]);
  });
});
