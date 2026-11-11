import { describe, expect, it } from "vitest";
import { RequestError } from "../src/api/request-error";
import { otpFeedback } from "../src/auth/otp-feedback";

describe("OTP feedback normalization", () => {
  it("maps invalid and expired verification attempts without exposing server text", () => {
    for (const code of ["OTP_INVALID", "INVALID_OTP", "OTP_EXPIRED"]) {
      expect(
        otpFeedback(new RequestError("sensitive provider detail", 403, code), "verify"),
      ).toEqual({
        key: "otpInvalid",
        retryAfterSeconds: null,
      });
    }
  });

  it("uses server retry metadata only when a valid delay exists", () => {
    expect(otpFeedback(new RequestError("throttled", 429, null, null, null, 17), "send")).toEqual({
      key: "otpRateLimited",
      retryAfterSeconds: 17,
    });
    expect(otpFeedback(new RequestError("throttled", 429), "send").retryAfterSeconds).toBeNull();
  });

  it("distinguishes expired sessions and safe provider/service failures", () => {
    expect(otpFeedback(new RequestError("expired", 401), "verify", true).key).toBe(
      "authOtpSessionExpired",
    );
    expect(
      otpFeedback(new RequestError("provider detail", 503, "OTP_DELIVERY_UNAVAILABLE"), "send").key,
    ).toBe("otpDeliveryUnavailable");
    expect(otpFeedback(new Error("raw OTP code 123456"), "verify").key).toBe("otpVerifyFailed");
  });
});
