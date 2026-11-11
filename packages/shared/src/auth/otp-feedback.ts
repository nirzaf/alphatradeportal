import { RequestError } from "../api/request-error";

export type OtpFeedbackKey =
  | "otpSendFailed"
  | "otpVerifyFailed"
  | "otpDeliveryUnavailable"
  | "otpInvalid"
  | "otpRateLimited"
  | "authOtpSessionExpired";

export function otpFeedback(
  cause: unknown,
  operation: "send" | "verify",
  requiresSession = false,
): { key: OtpFeedbackKey; retryAfterSeconds: number | null } {
  if (!(cause instanceof RequestError)) {
    return {
      key: operation === "send" ? "otpSendFailed" : "otpVerifyFailed",
      retryAfterSeconds: null,
    };
  }
  if (requiresSession && cause.status === 401)
    return { key: "authOtpSessionExpired", retryAfterSeconds: null };
  if (cause.status === 429)
    return { key: "otpRateLimited", retryAfterSeconds: cause.retryAfterSeconds };
  if (operation === "send" && cause.code === "OTP_DELIVERY_UNAVAILABLE")
    return { key: "otpDeliveryUnavailable", retryAfterSeconds: null };
  if (
    operation === "verify" &&
    ["OTP_INVALID", "INVALID_OTP", "OTP_EXPIRED"].includes(cause.code ?? "")
  )
    return { key: "otpInvalid", retryAfterSeconds: null };
  if (operation === "verify" && [403, 422].includes(cause.status))
    return { key: "otpInvalid", retryAfterSeconds: null };
  return {
    key: operation === "send" ? "otpSendFailed" : "otpVerifyFailed",
    retryAfterSeconds: null,
  };
}
