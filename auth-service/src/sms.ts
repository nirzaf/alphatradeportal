import { config } from "./config.js";
import { maskPhoneNumber } from "./phone.js";
import { APIError } from "better-auth";

export type SmsPurpose =
  | "phone-verification"
  | "password-reset"
  | "order-approval"
  | "order-notification"
  | "transactional";

export class SmsUnavailableError extends APIError {
  readonly name = "SmsUnavailableError";

  constructor() {
    super("SERVICE_UNAVAILABLE", { message: "SMS_UNAVAILABLE" });
  }
}

export interface SmsGateway {
  readonly available: boolean;
  sendOtp(phoneNumber: string, code: string, purpose: SmsPurpose): Promise<void>;
  sendMessage(phoneNumber: string, message: string, purpose?: string): Promise<void>;
}

type SmsFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

type TextLkResponse = {
  status?: boolean | string;
  message?: string;
};

type SmsLogLevel = "info" | "warn";
type SmsLogger = Pick<Console, "info" | "warn">;

function emitSmsLog(
  level: SmsLogLevel,
  action: string,
  details: Record<string, unknown> = {},
  logger: SmsLogger = console,
): void {
  const statusCode =
    typeof details.status_code === "number" ? details.status_code : level === "info" ? 200 : 503;
  const payload = {
    timestamp: new Date().toISOString(),
    level: level.toUpperCase(),
    service: "auth-service",
    component: "sms",
    environment: config.environment,
    action,
    status: statusCode,
    status_code: statusCode,
    outcome: level === "info" ? "success" : "failure",
    path: "/api/auth/sms",
    ...details,
    message: details.message ?? action,
  };

  const payloadText = JSON.stringify(payload);
  if (level === "warn") {
    logger.warn(payloadText);
  } else {
    logger.info(payloadText);
  }
}

class DisabledSmsGateway implements SmsGateway {
  readonly available = false;

  async sendOtp(): Promise<void> {
    throw new SmsUnavailableError();
  }

  async sendMessage(): Promise<void> {
    throw new SmsUnavailableError();
  }
}

class ConsoleSmsGateway implements SmsGateway {
  readonly available = true;

  async sendOtp(phoneNumber: string, _code: string, purpose: SmsPurpose): Promise<void> {
    emitSmsLog("info", "sms.delivery.accepted", {
      provider: "console",
      purpose,
      recipient: maskPhoneNumber(phoneNumber),
      status_code: 200,
      http_status: 200,
      action: "sms.delivery.accepted",
      message: "Simulated SMS delivery accepted",
    });
  }

  async sendMessage(
    phoneNumber: string,
    message: string,
    purpose: string = "order-notification",
  ): Promise<void> {
    emitSmsLog("info", "sms.delivery.accepted", {
      provider: "console",
      purpose,
      recipient: maskPhoneNumber(phoneNumber),
      status_code: 200,
      http_status: 200,
      action: "sms.delivery.accepted",
      message: "Simulated SMS delivery accepted",
      message_size: message.length,
    });
  }
}

function otpMessage(code: string, purpose: SmsPurpose): string {
  const action = purpose === "password-reset" ? "password reset" : "verification";
  return `ALPHA TRADE CENTRE ${action} code: ${code}. Expires in 5 minutes. Do not share this code.`;
}

export class TextLkSmsGateway implements SmsGateway {
  readonly available = true;

  constructor(
    private readonly apiToken = config.sms.textLkApiToken,
    private readonly senderId = config.sms.textLkSenderId,
    private readonly apiBaseUrl = config.sms.textLkApiBaseUrl,
    private readonly requestTimeoutMs = config.sms.requestTimeoutMs,
    private readonly fetcher: SmsFetch = globalThis.fetch,
    private readonly logger: SmsLogger = console,
  ) {
    if (!apiToken || !senderId) throw new Error("Text.lk SMS credentials are not configured");
    if (!/^[A-Za-z0-9_-]{3,11}$/.test(senderId)) {
      throw new Error(
        "TEXTLK_SENDER_ID must be an approved sender ID of 3 to 11 letters, numbers, hyphens, or underscores without spaces",
      );
    }
    if (
      !Number.isFinite(requestTimeoutMs) ||
      requestTimeoutMs < 1_000 ||
      requestTimeoutMs > 30_000
    ) {
      throw new Error("SMS_REQUEST_TIMEOUT_MS must be between 1000 and 30000");
    }
  }

  async sendOtp(phoneNumber: string, code: string, purpose: SmsPurpose): Promise<void> {
    return this.sendMessage(phoneNumber, otpMessage(code, purpose), purpose);
  }

  async sendMessage(
    phoneNumber: string,
    message: string,
    purpose: string = "order-notification",
  ): Promise<void> {
    const recipient = phoneNumber.replace(/^\+/, "");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.requestTimeoutMs);
    try {
      const normalizedBaseUrl = `${this.apiBaseUrl.replace(/\/+$/, "")}/`;
      const response = await this.fetcher(new URL("sms/send", normalizedBaseUrl), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiToken}`,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          recipient,
          sender_id: this.senderId,
          type: "plain",
          message,
        }),
        signal: controller.signal,
      });
      const payload = (await response.json().catch(() => null)) as TextLkResponse | null;
      const accepted = payload?.status === true || payload?.status === "success";
      const diagnostic = {
        action: accepted ? "sms.delivery.accepted" : "sms.delivery.rejected",
        provider: "textlk",
        purpose,
        recipient: maskPhoneNumber(phoneNumber),
        http_status: response.status,
        providerStatus: payload?.status ?? "missing",
        status_code: response.status,
        status: response.status,
        message: accepted ? "SMS delivery accepted" : "SMS delivery rejected",
      };
      if (!response.ok || !accepted) {
        emitSmsLog("warn", diagnostic.action, diagnostic, this.logger);
        throw new SmsUnavailableError();
      }
      emitSmsLog("info", "sms.delivery.accepted", diagnostic, this.logger);
    } catch (error) {
      if (error instanceof SmsUnavailableError) throw error;
      emitSmsLog(
        "warn",
        "sms.delivery.transport_failure",
        {
          action: "sms.delivery.transport_failure",
          provider: "textlk",
          purpose,
          recipient: maskPhoneNumber(phoneNumber),
          failure:
            error instanceof DOMException && error.name === "AbortError" ? "timeout" : "transport",
          error_type:
            error instanceof DOMException && error.name === "AbortError"
              ? "TimeoutError"
              : "TransportError",
          status_code: 503,
          status: 503,
          message: "SMS delivery transport failure",
        },
        this.logger,
      );
      throw new SmsUnavailableError();
    } finally {
      clearTimeout(timeout);
    }
  }
}

function createSmsGateway(): SmsGateway {
  switch (config.sms.provider) {
    case "console":
      if (config.environment.toLowerCase() === "production") {
        throw new Error("SMS_PROVIDER=console is not allowed in production");
      }
      return new ConsoleSmsGateway();
    case "textlk":
      return new TextLkSmsGateway();
    case "disabled":
      return new DisabledSmsGateway();
    default:
      throw new Error(`Unsupported SMS_PROVIDER '${config.sms.provider}'`);
  }
}

export const smsGateway = createSmsGateway();
