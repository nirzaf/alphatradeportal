import { createHmac } from "node:crypto";

export const INTERNAL_PHONE_EMAIL_DOMAIN = "phone.invalid";

export function normalizeSriLankanMobile(value: string): string | null {
  const compact = value.trim().replace(/[\s()-]/g, "");
  let nationalNumber = compact;
  if (compact.startsWith("+94")) nationalNumber = `0${compact.slice(3)}`;
  else if (compact.startsWith("94")) nationalNumber = `0${compact.slice(2)}`;
  if (!/^07\d{8}$/.test(nationalNumber)) return null;
  return `+94${nationalNumber.slice(1)}`;
}

export function maskPhoneNumber(phoneNumber: string): string {
  return `${phoneNumber.slice(0, 5)}****${phoneNumber.slice(-2)}`;
}

export function syntheticEmailForPhone(phoneNumber: string, secret: string): string {
  const identifier = createHmac("sha256", secret).update(phoneNumber).digest("hex").slice(0, 32);
  return `phone-${identifier}@${INTERNAL_PHONE_EMAIL_DOMAIN}`;
}

export function isSyntheticPhoneEmail(email: string): boolean {
  return email.toLowerCase().endsWith(`@${INTERNAL_PHONE_EMAIL_DOMAIN}`);
}
