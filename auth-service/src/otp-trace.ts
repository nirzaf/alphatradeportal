export type OtpTracePurpose =
  | "buyer-phone-verification"
  | "buyer-password-reset"
  | "admin-email-verification"
  | "super-admin-email-verification";

type OtpTraceConfig = {
  environment: string;
  enabled: boolean;
};

type OtpTraceLogger = Pick<Console, "info">;

export function traceTestOtp(
  config: OtpTraceConfig,
  event: { purpose: OtpTracePurpose; recipient: string; code: string },
  logger: OtpTraceLogger = console,
): void {
  if (!config.enabled) return;
  const environment = config.environment.trim().toLowerCase();
  if (environment === "production") {
    throw new Error("OTP trace logging is forbidden in production");
  }
  logger.info(JSON.stringify({
    service: "auth-service",
    event: "test_otp_trace",
    environment,
    purpose: event.purpose,
    recipient: event.recipient,
    test_otp_code: event.code,
    timestamp: new Date().toISOString(),
  }));
}
