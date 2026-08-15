import { createHmac } from "node:crypto";
import {
  INTERNAL_PHONE_EMAIL_DOMAIN,
  isSyntheticPhoneEmail,
  maskPhoneNumber,
  normalizeSriLankanMobile,
} from "@alphatrade/shared/auth/phone";

export { INTERNAL_PHONE_EMAIL_DOMAIN, isSyntheticPhoneEmail, maskPhoneNumber, normalizeSriLankanMobile } from "@alphatrade/shared/auth/phone";

export function syntheticEmailForPhone(phoneNumber: string, secret: string): string {
  const identifier = createHmac("sha256", secret).update(phoneNumber).digest("hex").slice(0, 32);
  return `phone-${identifier}@${INTERNAL_PHONE_EMAIL_DOMAIN}`;
}
