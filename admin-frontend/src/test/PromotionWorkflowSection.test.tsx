import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LanguageProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PromotionWorkflowSection from "@/components/dashboard/PromotionWorkflowSection";
import type { PromotionRevision } from "@/api/promotions";

const mocks = vi.hoisted(() => ({
  actorId: 1,
  role: "admin",
  products: vi.fn(),
  promotions: vi.fn(),
  getRevision: vi.fn(),
  getProduct: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  submit: vi.fn(),
  review: vi.fn(),
  schedule: vi.fn(),
  cancelSchedule: vi.fn(),
  preview: vi.fn(),
  broadcast: vi.fn(),
  getBroadcastJob: vi.fn(),
}));

vi.mock("@alphatrade/shared/auth", () => ({
  useAuth: () => ({ user: { id: mocks.actorId, role: mocks.role }, loading: false }),
}));

vi.mock("@/components/dashboard/PromotionOutcomesPanel", () => ({
  default: () => null,
}));

vi.mock("@/components/dashboard/FacebookPagePublishing", () => ({
  default: ({
    revision,
    quickEditor,
    quickPreview,
    quickReview,
  }: import("react").ComponentProps<
    typeof import("@/components/dashboard/FacebookPagePublishing").default
  >) => (
    <>
      {quickEditor?.({ pageId: "123", context: "test", language: "en" })}
      {quickPreview?.("Demo Page")}
      <div data-testid="facebook-page-publishing" data-review={quickReview?.revisionId}>
        {revision?.revisionId}
      </div>
    </>
  ),
}));

vi.mock("@/api/promotions", () => ({
  listPromotionProducts: mocks.products,
  listPromotions: mocks.promotions,
  getPromotionRevision: mocks.getRevision,
  getPromotionProduct: mocks.getProduct,
  createPromotionRevision: mocks.create,
  updatePromotionRevision: mocks.update,
  submitPromotionRevision: mocks.submit,
  reviewPromotionRevision: mocks.review,
  schedulePromotionBanner: mocks.schedule,
  cancelPromotionSchedule: mocks.cancelSchedule,
  previewPromotionAudience: mocks.preview,
  broadcastPromotion: mocks.broadcast,
}));
vi.mock("@/api/businessContent", () => ({ getPromoBroadcastJob: mocks.getBroadcastJob }));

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

function renderWorkflow(onDirtyChange?: (dirty: boolean) => void) {
  return render(
    <LanguageProvider fixedLanguage="en">
      <PromotionWorkflowSection onDirtyChange={onDirtyChange} />
    </LanguageProvider>,
  );
}

beforeEach(() => {
  mocks.actorId = 1;
  mocks.role = "admin";
  mocks.products.mockResolvedValue([product]);
  mocks.promotions.mockResolvedValue({
    revisions: [approvedRevision],
    schedules: [],
    scheduleVersion: 0,
  });
  mocks.getRevision.mockResolvedValue(approvedRevision);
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
  it("loads an exact history revision outside the list as read-only", async () => {
    const revisionId = "70d35526-44ee-4a10-b66c-58fcda5a4b77";
    const historicalRevision = {
      ...approvedRevision,
      revisionId,
      status: "draft" as const,
    };
    mocks.promotions.mockResolvedValue({ revisions: [], schedules: [], scheduleVersion: 0 });
    mocks.getRevision.mockResolvedValue({ ...historicalRevision, createdBy: "1" });
    const onReturnToHistory = vi.fn();

    render(
      <LanguageProvider fixedLanguage="en">
        <PromotionWorkflowSection
          tab="history"
          publishingLanguage="ta"
          requestedRevisionId={revisionId}
          onReturnToHistory={onReturnToHistory}
        />
      </LanguageProvider>,
    );

    expect(await screen.findByText(/Saved revision 1 is open for review/)).toBeTruthy();
    expect(mocks.getRevision).toHaveBeenCalledWith(revisionId, expect.any(AbortSignal));
    expect(screen.getByText(historicalRevision.captionTa)).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Submit for review" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Return to publication history" }));
    expect(onReturnToHistory).toHaveBeenCalledOnce();
    expect(screen.getByTestId("facebook-page-publishing").textContent).toBe("");
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.review).not.toHaveBeenCalled();
  });

  it("shows an unavailable exact revision state with return-to-history action", async () => {
    const revisionId = "80d35526-44ee-4a10-b66c-58fcda5a4b77";
    mocks.promotions.mockResolvedValue({ revisions: [], schedules: [], scheduleVersion: 0 });
    mocks.getRevision.mockRejectedValue(new Error("private backend detail"));
    const onReturnToHistory = vi.fn();

    render(
      <LanguageProvider fixedLanguage="en">
        <PromotionWorkflowSection
          tab="history"
          publishingLanguage="ta"
          requestedRevisionId={revisionId}
          onReturnToHistory={onReturnToHistory}
        />
      </LanguageProvider>,
    );

    expect(
      await screen.findByText("This saved revision is no longer available to your account."),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Return to publication history" }));
    expect(onReturnToHistory).toHaveBeenCalledOnce();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("applies localized caption templates without saving and confirms replacing authored text", async () => {
    renderWorkflow();
    fireEvent.click(await screen.findByRole("button", { name: "New draft" }));
    const template = screen.getByLabelText("Caption template");
    const apply = screen.getByRole("button", { name: "Apply template to all captions" });

    fireEvent.change(template, { target: { value: "availability" } });
    fireEvent.click(apply);
    expect((screen.getByLabelText("English caption") as HTMLTextAreaElement).value).toContain(
      "Explore Integration tea",
    );
    expect((screen.getByLabelText("Tamil caption") as HTMLTextAreaElement).value).toContain(
      "Integration tea",
    );
    expect((screen.getByLabelText("Sinhala caption") as HTMLTextAreaElement).value).toContain(
      "Integration tea",
    );

    fireEvent.change(template, { target: { value: "product-spotlight" } });
    fireEvent.click(apply);
    expect(screen.getByRole("dialog", { name: "Replace the current captions?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep current captions" }));
    expect((screen.getByLabelText("English caption") as HTMLTextAreaElement).value).toContain(
      "Explore Integration tea",
    );

    fireEvent.click(apply);
    fireEvent.click(screen.getByRole("button", { name: "Replace captions" }));
    expect((screen.getByLabelText("English caption") as HTMLTextAreaElement).value).toContain(
      "Take a closer look at Integration tea",
    );
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(mocks.review).not.toHaveBeenCalled();
    expect(mocks.schedule).not.toHaveBeenCalled();
    expect(mocks.broadcast).not.toHaveBeenCalled();
  });

  it("reports authored draft changes to the owning navigation guard", async () => {
    const onDirtyChange = vi.fn();
    renderWorkflow(onDirtyChange);

    fireEvent.click(await screen.findByRole("button", { name: "New draft" }));
    fireEvent.change(screen.getByLabelText("English caption"), {
      target: { value: "A locally edited caption" },
    });

    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));
  });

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
    expect((await screen.findByRole("alert")).textContent).toContain(
      "The promotion result is unconfirmed",
    );
    await waitFor(() => expect(mocks.broadcast).toHaveBeenCalledTimes(1));
    const storedIntent = window.sessionStorage.getItem("atc:admin:promotion-broadcast:1");
    expect(storedIntent).not.toBeNull();

    fireEvent.click(confirm);
    await waitFor(() => expect(mocks.broadcast).toHaveBeenCalledTimes(2));
    expect(mocks.broadcast.mock.calls[1]?.[0]).toEqual(mocks.broadcast.mock.calls[0]?.[0]);
    expect(window.sessionStorage.getItem("atc:admin:promotion-broadcast:1")).toBeNull();
  });

  it("describes accepted campaign processing and only reports counts from its receipt", async () => {
    mocks.broadcast.mockResolvedValueOnce({ job_id: "job-1", status: "queued" });
    mocks.getBroadcastJob.mockResolvedValueOnce({
      job_id: "job-1",
      status: "completed",
      notifications_created: 5,
      sms_queued: 2,
      emails_queued: 3,
    });
    renderWorkflow();
    const preview = await screen.findByRole("button", { name: "Preview audience" });
    await waitFor(() => expect(preview).toHaveProperty("disabled", false));
    fireEvent.click(preview);
    await screen.findByText("8 active buyers match");
    fireEvent.click(screen.getByRole("button", { name: "Review and queue campaign" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm campaign audience" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Broadcast to selected Buyers" }));
    await screen.findByText(/The approved campaign was queued/);
    await screen.findByText(
      "Campaign processing complete. Created 5 in-app notifications and queued 2 SMS and 3 emails.",
      {},
      { timeout: 2500 },
    );
    expect(mocks.getBroadcastJob).toHaveBeenCalledWith("job-1");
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

  it.each([
    ["admin", "1", true],
    ["admin", "2", false],
    ["catalog_staff", "1", false],
    ["super_admin", "1", true],
    ["super_admin", "2", false],
  ])(
    "only offers direct publishing to an Admin or Super Admin author (%s, %s)",
    async (role, author, allowed) => {
      mocks.role = role;
      mocks.promotions.mockResolvedValue({
        revisions: [{ ...approvedRevision, status: "draft", createdBy: author }],
        schedules: [],
        scheduleVersion: 0,
      });
      renderWorkflow();
      fireEvent.click(await screen.findByRole("button", { name: /Integration tea · v1/ }));
      const publishing = await screen.findByTestId("facebook-page-publishing");
      expect(publishing.textContent).toBe(allowed ? approvedRevision.revisionId : "");
      expect(
        (screen.getByRole("button", { name: "Schedule approved revision" }) as HTMLButtonElement)
          .disabled,
      ).toBe(true);
      expect(screen.queryByRole("button", { name: "Preview audience" })).toBeNull();
      expect(screen.queryByRole("link", { name: "Share with WhatsApp" })).toBeNull();
      if (allowed) {
        fireEvent.change(screen.getByLabelText("English caption"), {
          target: { value: "Unsaved caption" },
        });
        expect(publishing.textContent).toBe("");
      }
    },
  );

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

    const error = await screen.findByRole("alert");
    expect(error.textContent).toContain("Enter a whole number of days from 1 to 3,650.");
    expect(screen.getByLabelText("Purchased within days").getAttribute("aria-describedby")).toBe(
      error.id,
    );
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("keeps a confirmed revision selected when refreshing promotion data fails", async () => {
    mocks.promotions
      .mockResolvedValueOnce({ revisions: [], schedules: [], scheduleVersion: 0 })
      .mockRejectedValueOnce(new Error("Private promotion directory error"));
    const created = { ...approvedRevision, status: "draft", createdBy: "1" };
    mocks.create.mockResolvedValueOnce(created);
    renderWorkflow();
    const save = await screen.findByRole("button", { name: "Save new revision" });
    fireEvent.click(save);
    const english = screen.getByLabelText("English caption");
    expect(english.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(english, { target: { value: created.captionEn } });
    fireEvent.change(screen.getByLabelText("Tamil caption"), {
      target: { value: created.captionTa },
    });
    fireEvent.change(screen.getByLabelText("Sinhala caption"), {
      target: { value: created.captionSi },
    });
    const reason = screen.getByLabelText("Reason for this action");
    fireEvent.change(reason, { target: { value: "too short" } });
    fireEvent.click(save);
    expect(reason.getAttribute("aria-invalid")).toBe("true");
    expect(mocks.create).not.toHaveBeenCalled();
    fireEvent.change(reason, { target: { value: "Prepare the promotion draft" } });
    fireEvent.click(save);
    await screen.findByText("A new immutable promotion revision was saved.");
    expect(
      screen.getByText("Could not refresh promotions and eligible products. Try again."),
    ).toBeTruthy();
    expect(screen.queryByText("Private promotion directory error")).toBeNull();
    expect(screen.getByRole("button", { name: "Submit for review" })).toBeTruthy();
  });

  it("offers only approved banners and presets the end in Colombo time without scheduling until requested", async () => {
    const dirty = vi.fn();
    mocks.promotions.mockResolvedValue({
      revisions: [
        { ...approvedRevision, revisionId: "draft", productName: "Private tea", status: "draft" },
        approvedRevision,
      ],
      schedules: [],
      scheduleVersion: 4,
    });
    render(
      <LanguageProvider fixedLanguage="en">
        <PromotionWorkflowSection tab="calendar" onDirtyChange={dirty} />
      </LanguageProvider>,
    );
    const schedule = await screen.findByRole("button", { name: "Schedule approved revision" });
    await waitFor(() => expect(schedule).toHaveProperty("disabled", false));
    expect(screen.queryByRole("button", { name: /Private tea/ })).toBeNull();
    expect(mocks.products).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Starts at"), { target: { value: "2030-12-30T08:00" } });
    for (const [duration, end] of [
      ["1 day", "2030-12-31"],
      ["3 days", "2031-01-02"],
      ["7 days", "2031-01-06"],
    ]) {
      fireEvent.click(screen.getByRole("button", { name: duration }));
      expect(screen.getByLabelText("Ends at")).toHaveProperty("value", end + "T08:00");
    }
    expect(mocks.schedule).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Reason for this action"), {
      target: { value: "Schedule reviewed tea banner" },
    });
    expect(dirty).toHaveBeenLastCalledWith(true);
    fireEvent.click(schedule);
    await screen.findByText("The approved revision was scheduled.");
    expect(mocks.schedule).toHaveBeenCalledOnce();
    expect(mocks.schedule.mock.calls[0][0]).toMatchObject({
      revisionId: approvedRevision.revisionId,
      expectedVersion: 4,
      startsAt: "2030-12-30T02:30:00.000Z",
      endsAt: "2031-01-06T02:30:00.000Z",
    });
    await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false));
    expect(mocks.broadcast).not.toHaveBeenCalled();
  });

  it("keeps the calendar available with no approved revisions or products", async () => {
    mocks.promotions.mockResolvedValue({ revisions: [], schedules: [], scheduleVersion: 0 });
    render(
      <LanguageProvider fixedLanguage="en">
        <PromotionWorkflowSection tab="calendar" />
      </LanguageProvider>,
    );
    await screen.findByText(/No approved promotions yet/);
    expect(screen.getByRole("button", { name: "Schedule approved revision" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(mocks.schedule).not.toHaveBeenCalled();
  });

  it("associates invalid schedule dates and names a server overlap", async () => {
    mocks.schedule.mockRejectedValueOnce(
      new RequestError("Private schedule", 409, "PROMOTION_SCHEDULE_OVERLAP"),
    );
    renderWorkflow();
    const schedule = await screen.findByRole("button", { name: "Schedule approved revision" });
    await waitFor(() => expect(schedule).toHaveProperty("disabled", false));
    fireEvent.change(screen.getByLabelText("Reason for this action"), {
      target: { value: "Schedule the reviewed promotion" },
    });
    const start = screen.getByLabelText("Starts at");
    const end = screen.getByLabelText("Ends at");
    fireEvent.change(start, { target: { value: "" } });
    fireEvent.click(schedule);
    expect(start.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(start, { target: { value: "2026-11-16T10:00" } });
    fireEvent.change(end, { target: { value: "2026-11-16T09:00" } });
    fireEvent.click(schedule);
    expect(end.getAttribute("aria-invalid")).toBe("true");
    expect(mocks.schedule).not.toHaveBeenCalled();
    fireEvent.change(end, { target: { value: "2026-11-16T11:00" } });
    fireEvent.click(schedule);
    await screen.findByText("This window overlaps an active promotion. Choose a different time.");
    expect(mocks.schedule.mock.calls[0][0]).toMatchObject({
      startsAt: "2026-11-16T04:30:00.000Z",
      endsAt: "2026-11-16T05:30:00.000Z",
    });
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

    const manual = await screen.findByRole<HTMLTextAreaElement>("textbox", {
      name: "Clipboard unavailable. Copy this value manually.",
    });
    expect(manual.value).toContain("promotion=revision-1");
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

  it("does not turn pristine catalog suggestions into an unsaved draft on the History tab", async () => {
    const dirty = vi.fn();
    mocks.getProduct.mockResolvedValue(product);
    const hub = (tab: "quick-publish" | "history") => (
      <LanguageProvider fixedLanguage="en">
        <PromotionWorkflowSection tab={tab} requestedProductId={product.id} onDirtyChange={dirty} />
      </LanguageProvider>
    );
    const { rerender } = render(hub("quick-publish"));
    const caption = (await screen.findByLabelText("English caption")) as HTMLTextAreaElement;
    const generated = caption.value;
    expect(generated).toContain(product.name);
    fireEvent.change(caption, { target: { value: "Locally edited" } });
    expect(dirty).toHaveBeenLastCalledWith(true);
    fireEvent.change(caption, { target: { value: generated } });
    expect(dirty).toHaveBeenLastCalledWith(false);
    rerender(hub("history"));
    expect(dirty).toHaveBeenLastCalledWith(false);
    rerender(hub("quick-publish"));
    await waitFor(() =>
      expect(screen.getByLabelText("English caption")).toHaveProperty("value", generated),
    );
    expect(dirty).toHaveBeenLastCalledWith(false);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("starts Quick Publish with the exact catalog product outside the bounded list", async () => {
    const option = { ...product, id: 42, name: "Exact catalog product" };
    const saved = {
      ...approvedRevision,
      revisionId: "saved-quick-revision",
      status: "draft" as const,
      productId: option.id,
      productName: option.name,
      createdBy: "1",
      captionEn: "Catalog promotion",
      captionTa: "தேநீர் விளம்பரம்",
      captionSi: "තේ ප්‍රවර්ධනය",
    };
    mocks.getProduct.mockResolvedValue(option);
    mocks.create.mockResolvedValue(saved);
    const onRevisionSaved = vi.fn();
    render(
      <LanguageProvider fixedLanguage="en">
        <PromotionWorkflowSection
          tab="quick-publish"
          requestedProductId={42}
          onRevisionSaved={onRevisionSaved}
        />
      </LanguageProvider>,
    );
    await waitFor(() =>
      expect((screen.getByRole("combobox", { name: /^Product$/ }) as HTMLSelectElement).value).toBe(
        "42",
      ),
    );
    expect(mocks.getProduct).toHaveBeenCalledWith(42, expect.any(AbortSignal));
    for (const lang of ["English", "Tamil", "Sinhala"])
      expect((screen.getByLabelText(lang + " caption") as HTMLTextAreaElement).value).toContain(
        option.name,
      );
    expect(screen.queryByRole("group", { name: "Campaign audience" })).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
    for (const [label, value] of [
      ["English caption", saved.captionEn],
      ["Tamil caption", saved.captionTa],
      ["Sinhala caption", saved.captionSi],
      ["Reason for this action", "Review exact catalog promotion"],
    ])
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Save new revision" }));
    await waitFor(() => expect(onRevisionSaved).toHaveBeenCalledWith(saved));
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ productId: 42, audience: {} }),
      expect.any(String),
    );
    expect(screen.getByTestId("facebook-page-publishing").textContent).toContain(saved.revisionId);
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(mocks.broadcast).not.toHaveBeenCalled();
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
    expect((await screen.findByRole("alert")).textContent).toContain(
      "The promotion result is unconfirmed",
    );

    fireEvent.click(screen.getByRole("button", { name: /^Try again$/ }));
    await waitFor(() => {
      expect(
        screen
          .getAllByRole("status")
          .some((status) => status.textContent?.includes("Status: draft")),
      ).toBe(true);
    });
    expect(mocks.create).toHaveBeenCalledTimes(2);
    expect(mocks.create.mock.calls[0]).toEqual(mocks.create.mock.calls[1]);
  });
});

describe("Facebook Quick Publish", () => {
  const another = { ...product, id: 345, name: "Mint tea" };
  const saveReason = () =>
    fireEvent.change(screen.getByLabelText("Reason for this action"), {
      target: { value: "Share this tea with buyers" },
    });

  async function openQuick() {
    const onNewQuickDraft = vi.fn();
    const onDirtyChange = vi.fn();
    render(
      <LanguageProvider fixedLanguage="en">
        <PromotionWorkflowSection
          tab="quick-publish"
          onNewQuickDraft={onNewQuickDraft}
          onDirtyChange={onDirtyChange}
        />
      </LanguageProvider>,
    );
    const select = await screen.findByRole("combobox", { name: "Product" });
    const search = screen.getByRole("searchbox", { name: "Search by name or SKU" });
    expect((select as HTMLSelectElement).value).toBe("");
    expect(screen.queryByLabelText("English caption")).toBeNull();
    return { select, search, onNewQuickDraft, onDirtyChange };
  }

  it.each(["approved", "draft"])(
    "opens a saved %s post in Quick Publish without starting a new operation",
    async (status) => {
      const row = { ...approvedRevision, status, createdBy: status === "draft" ? "1" : "2" };
      mocks.promotions.mockResolvedValue({
        revisions: [
          row,
          { ...row, revisionId: "superseded", status: "draft", version: 0, createdBy: "1" },
          { ...row, revisionId: "another", status: "draft", draftId: "another", createdBy: "2" },
        ],
        schedules: [],
        scheduleVersion: 0,
      });
      await openQuick();
      const resume = screen.getByRole("combobox", { name: "Open a saved draft or approved post" });
      expect(within(resume).getAllByRole("option")).toHaveLength(2);
      fireEvent.change(resume, { target: { value: row.revisionId } });
      expect(screen.getByLabelText("English caption")).toHaveProperty("value", row.captionEn);
      expect(screen.getByTestId("facebook-page-publishing").textContent).toBe(row.revisionId);
      expect(screen.getByTestId("facebook-page-publishing").dataset.review).toBeUndefined();
      expect(screen.queryByRole("button", { name: "Submit for review" })).toBeNull();
      expect(mocks.create).not.toHaveBeenCalled();
      expect(mocks.submit).not.toHaveBeenCalled();
    },
  );

  it("finds a product outside the initial list, edits three captions and hands off one confirmed save", async () => {
    mocks.products.mockResolvedValueOnce([]).mockResolvedValueOnce([another]);
    const { search, select } = await openQuick();
    fireEvent.change(search, { target: { value: " 7851 " } });
    fireEvent.click(await screen.findByRole("button", { name: /Mint tea/ }));
    expect(mocks.products).toHaveBeenLastCalledWith(expect.any(AbortSignal), "7851");
    expect((select as HTMLSelectElement).value).toBe("345");
    expect((search as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("combobox", { name: "Caption template" })).toHaveProperty(
      "value",
      "product-spotlight",
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Caption template" }), {
      target: { value: "availability" },
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect((screen.getByLabelText("English caption") as HTMLTextAreaElement).value).toContain(
      "Explore Mint tea",
    );
    for (const field of ["English", "Tamil", "Sinhala"]) {
      expect((screen.getByLabelText(field + " caption") as HTMLTextAreaElement).value).toContain(
        "Mint tea",
      );
    }
    fireEvent.click(screen.getByRole("button", { name: "தமிழ்" }));
    const caption = screen.getByLabelText("Tamil caption");
    expect(caption.closest("details")).toBeNull();
    fireEvent.change(caption, { target: { value: "சிறப்பு தேநீர்" } });
    expect(screen.getByText("சிறப்பு தேநீர்", { selector: "p" })).toBeTruthy();
    const save = screen.getByRole("button", { name: "Save & preview" });
    const reason = screen.getByLabelText("Reason for this action");
    expect(reason).toHaveProperty("required", false);
    expect(document.getElementById(reason.getAttribute("aria-describedby")!)?.textContent).toBe(
      "Optional",
    );
    fireEvent.change(reason, { target: { value: "    " } });
    expect(mocks.create).not.toHaveBeenCalled();
    mocks.create.mockImplementationOnce(async (input) => ({
      ...approvedRevision,
      ...input,
      createdBy: "1",
      status: "draft",
      revisionId: "00000000-0000-4000-8000-000000000018",
      destinationUrl: "https://buyer.example.test?product=345",
      productName: another.name,
    }));
    fireEvent.click(save);
    fireEvent.click(save);
    await screen.findByText("Facebook draft saved.");
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        productId: 345,
        reason: "",
        captionEn: expect.stringContaining("Mint tea"),
        captionTa: "சிறப்பு தேநீர்",
        captionSi: expect.stringContaining("Mint tea"),
        audience: {},
      }),
      expect.any(String),
    );
    expect(screen.getByTestId("facebook-page-publishing").dataset.review).toBe(
      "00000000-0000-4000-8000-000000000018",
    );
    expect(
      screen.getByText(
        "https://buyer.example.test/p/00000000-0000-4000-8000-000000000018?product=345&source=facebook",
      ),
    ).toBeTruthy();
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(mocks.broadcast).not.toHaveBeenCalled();
  });

  it("preserves authored captions on cancel and clears them only when changing products is confirmed", async () => {
    mocks.products.mockResolvedValue([product, another]);
    const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
    vi.stubGlobal("confirm", confirm);
    const { select, onNewQuickDraft, onDirtyChange } = await openQuick();
    fireEvent.change(select, { target: { value: "7" } });
    expect(screen.getByText("Demo Page")).toBeTruthy();
    expect((screen.getByLabelText("English caption") as HTMLTextAreaElement).value).toContain(
      "Integration tea",
    );
    fireEvent.change(screen.getByLabelText("English caption"), {
      target: { value: "Special offer" },
    });
    fireEvent.change(screen.getByLabelText("Tamil caption"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save & preview" }));
    const panel = screen.getByLabelText("Tamil caption").closest("details");
    expect(panel?.open).toBe(true);
    fireEvent.change(screen.getByLabelText("Tamil caption"), { target: { value: "தேநீர்" } });
    expect(panel?.open).toBe(true);
    fireEvent.change(screen.getByRole("combobox", { name: "Caption template" }), {
      target: { value: "availability" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Keep current captions" }));
    fireEvent.change(select, { target: { value: "345" } });
    expect((select as HTMLSelectElement).value).toBe("7");
    expect(screen.getByDisplayValue("Special offer")).toBeTruthy();
    fireEvent.change(select, { target: { value: "345" } });
    expect((select as HTMLSelectElement).value).toBe("345");
    expect((screen.getByLabelText("English caption") as HTMLTextAreaElement).value).toContain(
      "Mint tea",
    );
    fireEvent.click(screen.getByRole("button", { name: "New draft" }));
    expect(onNewQuickDraft).toHaveBeenCalledOnce();
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    expect(screen.queryByText("Draft preview")).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("recovers an interrupted search and ignores a late response after clearing the field", async () => {
    const { search } = await openQuick();
    mocks.products
      .mockRejectedValueOnce(new Error("private backend details"))
      .mockResolvedValueOnce([]);
    fireEvent.change(search, { target: { value: "out" } });
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No products found")).toBeTruthy();
    expect(screen.queryByText(/private backend/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    let complete!: (rows: (typeof product)[]) => void;
    mocks.products.mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    fireEvent.change(search, { target: { value: "mint" } });
    await waitFor(() =>
      expect(mocks.products).toHaveBeenLastCalledWith(expect.any(AbortSignal), "mint"),
    );
    const signal = mocks.products.mock.lastCall?.[0] as AbortSignal;
    fireEvent.keyDown(search, { key: "Escape" });
    expect(signal.aborted).toBe(true);
    complete([another]);
    expect(screen.queryByText("Mint tea")).toBeNull();
  });

  it("retains the original operation after response loss and never opens review on save replay", async () => {
    const { select } = await openQuick();
    fireEvent.change(select, { target: { value: "7" } });
    expect(screen.getByRole("combobox", { name: "Caption template" })).toHaveProperty(
      "value",
      "product-spotlight",
    );
    saveReason();
    mocks.create
      .mockRejectedValueOnce(new TypeError("private detail"))
      .mockResolvedValueOnce({ ...approvedRevision, createdBy: "1", status: "draft" });
    fireEvent.click(screen.getByRole("button", { name: "Save & preview" }));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await screen.findByText("Facebook draft saved.");
    expect(mocks.create.mock.calls[1]).toEqual(mocks.create.mock.calls[0]);
    expect(screen.getByTestId("facebook-page-publishing").dataset.review).toBeUndefined();
    expect(mocks.submit).not.toHaveBeenCalled();
  });
});
