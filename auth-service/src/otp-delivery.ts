import { APIError } from "better-auth";
import type { SmsGateway } from "./sms.js";

export type BuyerOtpMailSender = (email: string, code: string) => Promise<void>;

export class OtpDeliveryUnavailableError extends APIError {
  readonly name = "OtpDeliveryUnavailableError";

  constructor() {
    super("SERVICE_UNAVAILABLE", { message: "OTP_DELIVERY_UNAVAILABLE" });
  }
}

export type BuyerOtpDeliveryResult = {
  smsDelivered: boolean;
  emailDelivered: boolean;
};

export async function deliverBuyerVerificationOtp(input: {
  phoneNumber: string;
  code: string;
  email: string | null;
  smsGateway: SmsGateway;
  sendEmailOtp: BuyerOtpMailSender;
}): Promise<BuyerOtpDeliveryResult> {
  const smsDelivery = input.smsGateway.sendOtp(input.phoneNumber, input.code, "phone-verification");
  const emailDelivery = input.email
    ? input.sendEmailOtp(input.email, input.code)
    : Promise.reject(new Error("EMAIL_NOT_PROVIDED"));
  const [smsResult, emailResult] = await Promise.allSettled([smsDelivery, emailDelivery]);
  const deliveryResult = {
    smsDelivered: smsResult.status === "fulfilled",
    emailDelivered: emailResult.status === "fulfilled",
  };

  // A buyer's phone is the authentication identity, so email may duplicate
  // the code but must never hide a failed SMS delivery.
  if (!deliveryResult.smsDelivered) {
    throw new OtpDeliveryUnavailableError();
  }
  return deliveryResult;
}
