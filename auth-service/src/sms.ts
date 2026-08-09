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

class DisabledSmsGateway implements SmsGateway {
  readonly available = false;

  async sendOtp(): Promise<void> {
    throw new SmsUnavailableError();
  }
}

class ConsoleSmsGateway implements SmsGateway {
  readonly available = true;

  async sendOtp(phoneNumber: string, code: string, purpose: SmsPurpose): Promise<void> {
    console.info(`[sms:${purpose}] ${maskPhoneNumber(phoneNumber)} OTP ${code}`);
  }
}

function createSmsGateway(): SmsGateway {
  if (config.sms.provider === "console") {
    if (config.environment.toLowerCase() === "production") {
      throw new Error("SMS_PROVIDER=console is not allowed in production");
    }
    return new ConsoleSmsGateway();
  }
  return new DisabledSmsGateway();
}

export const smsGateway = createSmsGateway();
