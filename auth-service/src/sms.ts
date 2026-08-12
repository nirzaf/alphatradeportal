import { config } from "./config.js";
import { maskPhoneNumber } from "./phone.js";
import { APIError } from "better-auth";

export type SmsPurpose = "phone-verification" | "password-reset";

export class SmsUnavailableError extends APIError {
  constructor() {
    super("SERVICE_UNAVAILABLE", { message: "SMS_UNAVAILABLE" });
    this.name = "SmsUnavailableError";
  }
}

export interface SmsGateway {
  readonly available: boolean;
  sendOtp(phoneNumber: string, code: string, purpose: SmsPurpose): Promise<void>;
}

type SmsFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

type TextLkResponse = {
  status?: boolean | string;
  message?: string;
};

type SmsLogger = Pick<Console, "info" | "warn">;

class DisabledSmsGateway implements SmsGateway {
  readonly available = false;

  async sendOtp(): Promise<void> {
    throw new SmsUnavailableError();
  }
}

class ConsoleSmsGateway implements SmsGateway {
  readonly available = true;

  async sendOtp(phoneNumber: string, _code: string, purpose: SmsPurpose): Promise<void> {
    console.info("Simulated SMS delivery accepted", {
      provider: "console",
      purpose,
      recipient: maskPhoneNumber(phoneNumber),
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
    if (!/^[A-Za-z0-9 _-]{3,11}$/.test(senderId)) {
      throw new Error("TEXTLK_SENDER_ID must be an approved sender ID of 3 to 11 letters, numbers, spaces, hyphens, or underscores");
    }
    if (!Number.isFinite(requestTimeoutMs) || requestTimeoutMs < 1_000 || requestTimeoutMs > 30_000) {
      throw new Error("SMS_REQUEST_TIMEOUT_MS must be between 1000 and 30000");
    }
  }

  async sendOtp(phoneNumber: string, code: string, purpose: SmsPurpose): Promise<void> {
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
          message: otpMessage(code, purpose),
        }),
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => null) as TextLkResponse | null;
      const accepted = payload?.status === true || payload?.status === "success";
      const diagnostic = {
        provider: "textlk",
        purpose,
        recipient: maskPhoneNumber(phoneNumber),
        httpStatus: response.status,
        providerStatus: payload?.status ?? "missing",
      };
      if (!response.ok || !accepted) {
        this.logger.warn("SMS delivery rejected", diagnostic);
        throw new SmsUnavailableError();
      }
      this.logger.info("SMS delivery accepted", diagnostic);
    } catch (error) {
      if (error instanceof SmsUnavailableError) throw error;
      this.logger.warn("SMS delivery transport failure", {
        provider: "textlk",
        purpose,
        recipient: maskPhoneNumber(phoneNumber),
        failure: error instanceof DOMException && error.name === "AbortError" ? "timeout" : "transport",
      });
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
