export const INTERNAL_PHONE_EMAIL_DOMAIN = "phone.invalid";

export function normalizeSriLankanMobile(value: string): string | null {
  const digits = value.trim().replace(/\D/g, "");
  let nationalNumber = digits;
  if (digits.startsWith("0094")) nationalNumber = `0${digits.slice(4)}`;
  else if (digits.startsWith("94")) nationalNumber = `0${digits.slice(2)}`;
  if (!/^07[0-8]\d{7}$/.test(nationalNumber)) return null;
  return `+94${nationalNumber.slice(1)}`;
}

export function maskPhoneNumber(phoneNumber: string): string {
  return `${phoneNumber.slice(0, 5)}****${phoneNumber.slice(-2)}`;
}

export function isSyntheticPhoneEmail(email: string): boolean {
  return email.trim().toLowerCase().endsWith(`@${INTERNAL_PHONE_EMAIL_DOMAIN}`);
}

export function isEmailIdentifier(value: string): boolean {
  return value.includes("@");
}
