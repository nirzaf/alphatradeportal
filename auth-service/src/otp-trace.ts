import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type OtpTracePurpose =
  | "buyer-phone-verification"
  | "buyer-password-reset"
  | "admin-email-verification"
  | "super-admin-email-verification";

export type OtpTraceEvent = {
  purpose: OtpTracePurpose;
  recipient: string;
  code: string;
  recipientAliases?: string[];
};

type OtpTraceConfig = {
  environment: string;
  enabled: boolean;
  logPath?: string;
};

type OtpTraceLogger = Pick<Console, "info">;

export function traceTestOtp(
  config: OtpTraceConfig,
  event: OtpTraceEvent,
  logger: OtpTraceLogger = console,
): void {
  if (!config.enabled) return;
  const environment = config.environment.trim().toLowerCase();
  if (environment === "production" || environment === "prod") {
    throw new Error("OTP trace logging is forbidden in production");
  }
  const payload = {
    service: "auth-service",
    event: "test_otp_trace",
    environment,
    purpose: event.purpose,
    recipient: event.recipient,
    recipient_aliases: (event.recipientAliases ?? []).map((value) => value.trim()).filter(Boolean),
    test_otp_code: event.code,
    timestamp: new Date().toISOString(),
  };
  logger.info(JSON.stringify(payload));

  if (!config.logPath) return;

  try {
    mkdirSync(dirname(config.logPath), { recursive: true });
    appendFileSync(config.logPath, `${JSON.stringify(payload)}\n`, "utf8");
  } catch {
    // Keep tracing non-fatal so authentication remains usable when trace persistence fails.
  }
}
