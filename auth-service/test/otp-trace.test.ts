import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { traceTestOtp } from "../src/otp-trace.js";

describe("test OTP tracing", () => {
  it("emits a machine-readable event when explicitly enabled outside production", () => {
    const entries: string[] = [];
    traceTestOtp(
      { environment: "test", enabled: true },
      { purpose: "admin-email-verification", recipient: "admin@example.test", code: "123456" },
      { info: (message: string) => entries.push(message) },
    );
    assert.deepEqual(JSON.parse(entries[0]), {
      service: "auth-service",
      event: "test_otp_trace",
      environment: "test",
      purpose: "admin-email-verification",
      recipient: "admin@example.test",
      recipient_aliases: [],
      test_otp_code: "123456",
      timestamp: JSON.parse(entries[0]).timestamp,
    });
  });

  it("preserves alias metadata for retrieval by email or phone", () => {
    const entries: string[] = [];
    traceTestOtp(
      { environment: "test", enabled: true },
      {
        purpose: "buyer-phone-verification",
        recipient: "+94760000000",
        recipientAliases: ["buyer@example.test", "+94760000000", "buyer@example.test", ""],
        code: "222222",
      },
      { info: (message: string) => entries.push(message) },
    );
    const payload = JSON.parse(entries[0]);
    assert.equal(Array.isArray(payload.recipient_aliases), true);
    assert.equal(payload.recipient_aliases.includes("buyer@example.test"), true);
    assert.equal(payload.recipient_aliases.includes("+94760000000"), true);
    assert.equal(payload.recipient_aliases.length, 3);
  });

  it("can append a compact event to a provided log file", () => {
    const file = join(tmpdir(), `otp-trace-${randomUUID()}.log`);
    writeFileSync(file, '{"event":"noise"}\n', "utf8");
    const before = readFileSync(file, "utf8");
    traceTestOtp(
      { environment: "test", enabled: true, logPath: file },
      {
        purpose: "admin-email-verification",
        recipient: "admin@example.test",
        code: "333333",
      },
    );
    const after = readFileSync(file, "utf8");
    assert.notEqual(after, before);
    const lines = after.trim().split("\n");
    const lastLine = lines.at(-1);
    assert.equal(JSON.parse(lastLine!).purpose, "admin-email-verification");
    unlinkSync(file);
  });

  it("does not log when disabled", () => {
    const entries: string[] = [];
    traceTestOtp(
      { environment: "test", enabled: false },
      { purpose: "buyer-phone-verification", recipient: "+94770000000", code: "123456" },
      { info: (message: string) => entries.push(message) },
    );
    assert.equal(entries.length, 0);
  });

  it("refuses to expose codes in production even if enabled", () => {
    assert.throws(
      () =>
        traceTestOtp(
          { environment: "production", enabled: true },
          {
            purpose: "super-admin-email-verification",
            recipient: "root@example.test",
            code: "123456",
          },
        ),
      /forbidden in production/,
    );
  });
});
