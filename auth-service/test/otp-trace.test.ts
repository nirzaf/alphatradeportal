import assert from "node:assert/strict";
import { describe, it } from "node:test";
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
      test_otp_code: "123456",
      timestamp: JSON.parse(entries[0]).timestamp,
    });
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
    assert.throws(() => traceTestOtp(
      { environment: "production", enabled: true },
      { purpose: "super-admin-email-verification", recipient: "root@example.test", code: "123456" },
    ), /forbidden in production/);
  });
});
