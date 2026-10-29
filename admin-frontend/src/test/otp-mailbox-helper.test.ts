import { afterEach, describe, expect, it, vi } from "vitest";

describe("isolated OTP mailbox correlation", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetModules();
  });
  it("ignores already-delivered OTPs within the look-back window and waits for this request's new message", async () => {
    vi.stubEnv("E2E_OTP_SOURCE", "mailpit");
    vi.useFakeTimers();
    const now = Date.now();
    const old = {
      ID: "old-message",
      Created: new Date(now - 200).toISOString(),
      Subject: "Verification code",
      To: [{ Address: "admin@example.test" }],
    };
    const current = { ...old, ID: "current-message", Created: new Date(now + 100).toISOString() };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ messages: [old] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ messages: [old] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ messages: [old, current] }) })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ Text: "Verification code: 654321" }),
      });
    vi.stubGlobal("fetch", fetch);
    const { snapshotOtpMessageIds, latestOtp } = await import("../../../e2e/helpers");
    const existing = await snapshotOtpMessageIds("admin@example.test");
    expect(existing.has(old.ID)).toBe(true);
    const result = latestOtp(
      "admin@example.test",
      now - 1000,
      "admin-email-verification",
      existing,
    );
    await vi.advanceTimersByTimeAsync(300);
    expect(await result).toBe("654321");
    expect(
      fetch.mock.calls.some(([url]) => String(url).endsWith("/api/v1/message/old-message")),
    ).toBe(false);
    expect(fetch).toHaveBeenLastCalledWith(
      expect.stringContaining("/api/v1/message/current-message"),
    );
  });
  it("fails clearly if the mailbox snapshot cannot be read", async () => {
    vi.stubEnv("E2E_OTP_SOURCE", "mailpit");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    const { snapshotOtpMessageIds } = await import("../../../e2e/helpers");
    await expect(snapshotOtpMessageIds("admin@example.test")).rejects.toThrow(
      "Unable to snapshot the isolated OTP mailbox",
    );
  });
});
