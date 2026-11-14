import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { LanguageProvider as BaseLanguageProvider, QueryProvider } from "@alphatrade/shared";
import { RequestError } from "@alphatrade/shared/api";
import RecoveryPanel from "@/components/RecoveryPanel";

function LanguageProvider({
  children,
  fixedLanguage,
}: {
  children: ReactNode;
  fixedLanguage: "en";
}) {
  return (
    <BaseLanguageProvider fixedLanguage={fixedLanguage}>
      <QueryProvider>{children}</QueryProvider>
    </BaseLanguageProvider>
  );
}

const {
  recoverySummary,
  recoveryPoints,
  recoveryJobs,
  startRecoveryOperation,
  stageRecoveryPoint,
  validateRecoveryJob,
} = vi.hoisted(() => ({
  recoverySummary: vi.fn(),
  recoveryPoints: vi.fn(),
  recoveryJobs: vi.fn(),
  startRecoveryOperation: vi.fn(),
  stageRecoveryPoint: vi.fn(),
  validateRecoveryJob: vi.fn(),
}));

vi.mock("@/api/superAdmin", () => ({
  recoverySummary,
  recoveryPoints,
  recoveryJobs,
  startRecoveryOperation,
  stageRecoveryPoint,
  validateRecoveryJob,
}));

describe("Backup & Recovery panel", () => {
  const renderPanel = (onStepUpRequired = vi.fn()) =>
    render(
      <LanguageProvider fixedLanguage="en">
        <RecoveryPanel onStepUpRequired={onStepUpRequired} />
      </LanguageProvider>,
    );

  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows paired points and sends typed staged-restore confirmations", async () => {
    recoverySummary.mockResolvedValue({
      status: "healthy",
      checkedAt: "2026-08-22T00:00:00Z",
      recoveryQuarantine: false,
      checks: [],
      rpo: {},
      rto: {},
    });
    recoveryPoints.mockResolvedValue({
      totalCount: 1,
      items: [
        {
          schemaVersion: 1,
          recoveryPointId: "RP-20260822-180000",
          status: "verified",
          createdAt: "2026-08-22T18:00:00Z",
          database: {},
          media: { objectCount: 4 },
          verification: {},
          applicationReleaseSha: "abc123",
          checksums: {},
        },
      ],
    });
    recoveryJobs.mockResolvedValue({
      totalCount: 1,
      items: [
        {
          jobId: "job-1",
          operation: "stage_restore",
          state: "staged",
          recoveryPointId: "RP-20260822-180000",
          metadataOnly: true,
        },
      ],
    });
    stageRecoveryPoint.mockResolvedValue({
      jobId: "job-2",
      operation: "stage_restore",
      state: "staged",
    });
    validateRecoveryJob.mockResolvedValue({
      jobId: "job-1",
      operation: "stage_restore",
      state: "validated",
    });

    renderPanel();
    expect(await screen.findByRole("heading", { name: "Backup health", level: 2 })).toBeTruthy();
    const quarantine = await screen.findByText("Recovery quarantine: Clear");
    expect(quarantine.className).toContain("bg-success-soft");
    expect(await screen.findByText("RP-20260822-180000")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Stage restore" }));
    fireEvent.change(screen.getByLabelText("Reason for this privileged action"), {
      target: { value: "Verified recovery drill before staging" },
    });
    fireEvent.change(screen.getByLabelText(/Type STAGE RESTORE RP-20260822-180000/), {
      target: { value: "STAGE RESTORE RP-20260822-180000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() =>
      expect(stageRecoveryPoint).toHaveBeenCalledWith("RP-20260822-180000", {
        reason: "Verified recovery drill before staging",
        confirmation: "STAGE RESTORE RP-20260822-180000",
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Validate restore" }));
    fireEvent.change(screen.getByLabelText("Reason for this privileged action"), {
      target: { value: "Validate staged recovery metadata" },
    });
    fireEvent.change(screen.getByLabelText(/Type VALIDATE RESTORE/), {
      target: { value: "VALIDATE RESTORE" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() =>
      expect(validateRecoveryJob).toHaveBeenCalledWith("job-1", {
        reason: "Validate staged recovery metadata",
        confirmation: "VALIDATE RESTORE",
      }),
    );
  });

  it("keeps quarantine unknown while the summary has not loaded", () => {
    recoverySummary.mockReturnValue(new Promise(() => {}));
    recoveryPoints.mockResolvedValue({ items: [], totalCount: 0 });
    recoveryJobs.mockResolvedValue({ items: [], totalCount: 0 });
    renderPanel();

    const quarantine = screen.getByText("Recovery quarantine: Unknown");
    expect(quarantine.className).toContain("bg-surface-muted");
    expect(quarantine.className).not.toContain("bg-success-soft");
  });

  it.each([
    ["missing flag", { status: "healthy", checks: [], rpo: {}, rto: {} }],
    ["null summary", null],
  ])("shows unknown quarantine for a %s", async (_kind, value) => {
    recoverySummary.mockResolvedValue(value as never);
    recoveryPoints.mockResolvedValue({ items: [], totalCount: 0 });
    recoveryJobs.mockResolvedValue({ items: [], totalCount: 0 });
    renderPanel();

    const quarantine = await screen.findByText("Recovery quarantine: Unknown");
    expect(quarantine.className).toContain("bg-surface-muted");
    expect(screen.queryByText("Recovery quarantine: Clear")).toBeNull();
  });

  it("labels cached recovery status as last known after a failed refresh", async () => {
    recoverySummary.mockResolvedValue({
      status: "healthy",
      checkedAt: "2026-08-22T00:00:00Z",
      recoveryQuarantine: false,
      checks: [
        {
          name: "recent-media",
          status: "healthy",
          completedAt: "2026-08-22T00:00:00Z",
          ageSeconds: 10,
          warningAfterSeconds: 1800,
          criticalAfterSeconds: 3600,
        },
      ],
      rpo: { recentMediaSeconds: 1800 },
      rto: { stagedRestore: "Within one hour" },
    });
    recoveryPoints.mockResolvedValue({ items: [], totalCount: 0 });
    recoveryJobs.mockResolvedValue({ items: [], totalCount: 0 });
    renderPanel();
    expect(await screen.findByText("Recovery quarantine: Clear")).toBeTruthy();

    recoverySummary.mockRejectedValueOnce(
      new RequestError("Private recovery host details", 503, null, null, "recovery-stale"),
    );
    fireEvent.click(screen.getByRole("button", { name: "Refresh data" }));

    expect(
      await screen.findByText("Refresh failed. Showing the last-known recovery summary."),
    ).toBeTruthy();
    const quarantine = await screen.findByText("Recovery quarantine: Clear (last known)");
    expect(quarantine.className).toContain("bg-surface-muted");
    expect(quarantine.className).not.toContain("bg-success-soft");
    const lastKnownStatuses = screen.getAllByText("Last known: Healthy");
    expect(lastKnownStatuses.length).toBeGreaterThanOrEqual(2);
    expect(lastKnownStatuses.every((status) => status.className.includes("bg-surface-muted"))).toBe(
      true,
    );
    expect(screen.queryByText("Private recovery host details")).toBeNull();
  });

  it("renders health states, operation controls, incomplete points, and active jobs", async () => {
    recoverySummary.mockResolvedValue({
      status: "degraded",
      checkedAt: "2026-08-22T00:00:00Z",
      recoveryQuarantine: true,
      checks: [
        {
          name: "recent-media",
          status: "healthy",
          completedAt: "2026-08-22T00:00:00Z",
          ageSeconds: 10,
          warningAfterSeconds: 1800,
          criticalAfterSeconds: 3600,
        },
        {
          name: "database-archive",
          status: "degraded",
          completedAt: "2026-08-22T00:00:00Z",
          ageSeconds: 7200,
          warningAfterSeconds: 7200,
          criticalAfterSeconds: 14400,
        },
        {
          name: "verification",
          status: "critical",
          completedAt: null,
          ageSeconds: null,
          warningAfterSeconds: 86400,
          criticalAfterSeconds: 172800,
        },
        {
          name: "reconciliation",
          status: "unknown",
          completedAt: null,
          ageSeconds: null,
          warningAfterSeconds: 604800,
          criticalAfterSeconds: 1209600,
        },
      ],
      rpo: { recentMediaSeconds: 1800, databaseArchiveSeconds: 7200 },
      rto: { stagedRestore: "Within one hour" },
    });
    recoveryPoints.mockResolvedValue({
      totalCount: 2,
      items: [
        {
          schemaVersion: 1,
          recoveryPointId: "RP-VERIFIED",
          status: "verified",
          createdAt: "2026-08-22T18:00:00Z",
          database: {},
          media: { objectCount: 4 },
          verification: {},
          applicationReleaseSha: "abc123",
          checksums: {},
        },
        {
          schemaVersion: 1,
          recoveryPointId: "RP-INCOMPLETE",
          status: "incomplete",
          createdAt: "2026-08-22T17:00:00Z",
          database: {},
          media: { objectCount: null },
          verification: {},
          applicationReleaseSha: null as unknown as string,
          checksums: {},
        },
      ],
    });
    recoveryJobs.mockResolvedValue({
      totalCount: 4,
      items: [
        { jobId: "job-running", operation: "verify_backups", state: "running" },
        { jobId: "job-complete", operation: "archive_postgres", state: "completed" },
        { jobId: "job-failed", operation: "unknown_operation", state: "failed" },
        { jobId: "job-staged", operation: "stage_restore", state: "staged" },
      ],
    });
    startRecoveryOperation.mockResolvedValue({ jobId: "job-new", state: "requested" });

    const view = renderPanel();
    expect((await screen.findAllByText("Degraded")).length).toBeGreaterThan(0);
    expect(screen.getByText("Recovery quarantine: Active")).toBeTruthy();
    expect(screen.getAllByText("Healthy").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Critical").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Unknown").length).toBeGreaterThan(0);
    expect(screen.getByText("RP-INCOMPLETE")).toBeTruthy();
    expect(
      screen
        .getAllByRole("button", { name: "Stage restore" })
        .some((button) => (button as HTMLButtonElement).disabled),
    ).toBe(true);
    expect(screen.getByRole("button", { name: "Validate restore" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Run restore drill" }));
    fireEvent.change(screen.getByLabelText("Reason for this privileged action"), {
      target: { value: "Run a safe staged restore verification" },
    });
    fireEvent.change(screen.getByLabelText(/Type RUN RESTORE DRILL/), {
      target: { value: "RUN RESTORE DRILL" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() =>
      expect(startRecoveryOperation).toHaveBeenCalledWith("restore_drill", {
        reason: "Run a safe staged restore verification",
        confirmation: "RUN RESTORE DRILL",
      }),
    );
    view.unmount();
  });

  it("surfaces step-up requirements while loading and operation errors in the dialog", async () => {
    const onStepUpRequired = vi.fn();
    recoverySummary.mockRejectedValue(
      new RequestError("Elevation expired", 403, "SUPER_ADMIN_ELEVATION_EXPIRED"),
    );
    recoveryPoints.mockResolvedValue({ items: [], totalCount: 0 });
    recoveryJobs.mockResolvedValue({ items: [], totalCount: 0 });
    const initialView = renderPanel(onStepUpRequired);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Super Admin verification required",
    );
    expect(onStepUpRequired).toHaveBeenCalledOnce();
    initialView.unmount();

    vi.clearAllMocks();
    recoverySummary.mockResolvedValue({
      status: "healthy",
      checkedAt: "2026-08-22T00:00:00Z",
      recoveryQuarantine: false,
      checks: [],
      rpo: {},
      rto: {},
    });
    recoveryPoints.mockResolvedValue({ items: [], totalCount: 0 });
    recoveryJobs.mockResolvedValue({ items: [], totalCount: 0 });
    startRecoveryOperation.mockRejectedValue(new Error("operation failed"));
    renderPanel();
    await screen.findAllByRole("heading", { name: "Backup health", level: 2 });
    fireEvent.click(screen.getByRole("button", { name: "Verify backups" }));
    fireEvent.change(screen.getByLabelText("Reason for this privileged action"), {
      target: { value: "Verify backup state after a failed attempt" },
    });
    fireEvent.change(screen.getByLabelText(/Type RUN VERIFY BACKUPS/), {
      target: { value: "RUN VERIFY BACKUPS" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect((await screen.findAllByText(/Do not start it again/))[0].textContent).toContain(
      "Do not start it again",
    );
  });

  it("uses localized fallback copy for non-Error load failures", async () => {
    recoverySummary.mockRejectedValue("load failed");
    recoveryPoints.mockResolvedValue({ items: [], totalCount: 0 });
    recoveryJobs.mockResolvedValue({ items: [], totalCount: 0 });
    renderPanel();
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Unable to load backup and recovery status.",
    );
  });

  it("blocks repeating a recovery action after an unconfirmed response", async () => {
    recoverySummary.mockResolvedValue({ status: "healthy", checks: [], rpo: {}, rto: {} });
    recoveryPoints.mockResolvedValue({ items: [], totalCount: 0 });
    recoveryJobs.mockResolvedValue({ items: [], totalCount: 0 });
    startRecoveryOperation.mockRejectedValueOnce(
      new RequestError("private host detail", 503, "NEW_INTERNAL_CODE", null, "recovery-17"),
    );
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Verify backups" }));
    fireEvent.change(screen.getByLabelText("Reason for this privileged action"), {
      target: { value: "Check backup verification after interruption" },
    });
    fireEvent.change(screen.getByLabelText(/Type RUN VERIFY BACKUPS/), {
      target: { value: "RUN VERIFY BACKUPS" },
    });
    const confirm = screen.getByRole("button", { name: "Confirm" });
    fireEvent.click(confirm);
    const status = (await screen.findAllByText(/Do not start it again/))[0];
    expect(status).toBeTruthy();
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    expect(startRecoveryOperation).toHaveBeenCalledOnce();
  });

  it("reports an accepted recovery request when refreshing its status fails", async () => {
    recoverySummary.mockResolvedValue({ status: "healthy", checks: [], rpo: {}, rto: {} });
    recoveryPoints.mockResolvedValue({ items: [], totalCount: 0 });
    recoveryJobs.mockResolvedValue({ items: [], totalCount: 0 });
    startRecoveryOperation.mockResolvedValue({ jobId: "job-accepted", state: "queued" });
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "Verify backups" }));
    fireEvent.change(screen.getByLabelText("Reason for this privileged action"), {
      target: { value: "Check backup verification after interruption" },
    });
    fireEvent.change(screen.getByLabelText(/Type RUN VERIFY BACKUPS/), {
      target: { value: "RUN VERIFY BACKUPS" },
    });
    recoverySummary.mockRejectedValueOnce(new RequestError("Refresh failed", 503));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(
      (
        await screen.findByText(
          /The recovery request was accepted, but its status could not be refreshed/,
        )
      ).textContent,
    ).toContain("Refresh recovery jobs to check progress.");
    expect(startRecoveryOperation).toHaveBeenCalledOnce();
  });
});
