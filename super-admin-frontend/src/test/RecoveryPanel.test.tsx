import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@alphatrade/shared";
import RecoveryPanel from "@/components/RecoveryPanel";

const { recoverySummary, recoveryPoints, recoveryJobs, startRecoveryOperation, stageRecoveryPoint, validateRecoveryJob } = vi.hoisted(() => ({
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
  it("shows paired points and sends typed staged-restore confirmations", async () => {
    recoverySummary.mockResolvedValue({ status: "healthy", checkedAt: "2026-08-22T00:00:00Z", recoveryQuarantine: false, checks: [], rpo: {}, rto: {} });
    recoveryPoints.mockResolvedValue({ totalCount: 1, items: [{ schemaVersion: 1, recoveryPointId: "RP-20260822-180000", status: "verified", createdAt: "2026-08-22T18:00:00Z", database: {}, media: { objectCount: 4 }, verification: {}, applicationReleaseSha: "abc123", checksums: {} }] });
    recoveryJobs.mockResolvedValue({ totalCount: 1, items: [{ jobId: "job-1", operation: "stage_restore", state: "staged", recoveryPointId: "RP-20260822-180000", metadataOnly: true }] });
    stageRecoveryPoint.mockResolvedValue({ jobId: "job-2", operation: "stage_restore", state: "staged" });
    validateRecoveryJob.mockResolvedValue({ jobId: "job-1", operation: "stage_restore", state: "validated" });

    render(<LanguageProvider fixedLanguage="en"><RecoveryPanel onStepUpRequired={vi.fn()} /></LanguageProvider>);
    expect(await screen.findByRole("heading", { name: "Backup health", level: 2 })).toBeTruthy();
    expect(screen.getByText("RP-20260822-180000")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Stage restore" }));
    fireEvent.change(screen.getByLabelText("Reason for this privileged action"), { target: { value: "Verified recovery drill before staging" } });
    fireEvent.change(screen.getByLabelText(/Type STAGE RESTORE RP-20260822-180000/), { target: { value: "STAGE RESTORE RP-20260822-180000" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(stageRecoveryPoint).toHaveBeenCalledWith("RP-20260822-180000", { reason: "Verified recovery drill before staging", confirmation: "STAGE RESTORE RP-20260822-180000" }));

    fireEvent.click(screen.getByRole("button", { name: "Validate restore" }));
    fireEvent.change(screen.getByLabelText("Reason for this privileged action"), { target: { value: "Validate staged recovery metadata" } });
    fireEvent.change(screen.getByLabelText(/Type VALIDATE RESTORE/), { target: { value: "VALIDATE RESTORE" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(validateRecoveryJob).toHaveBeenCalledWith("job-1", { reason: "Validate staged recovery metadata", confirmation: "VALIDATE RESTORE" }));
  });
});
