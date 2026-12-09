import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

export type PendingBuyerRegistration = {
  name: string;
  email: string;
  passwordHash: string;
  authUserId?: string;
};

export const BUYER_REGISTRATION_OTP_PROOF_HEADER = "x-alpha-buyer-registration-otp";

export function createBuyerRegistrationOtpProof(phoneNumber: string, secret: string): string {
  const timestamp = Date.now().toString();
  const nonce = randomBytes(16).toString("base64url");
  const signature = createHmac("sha256", secret)
    .update(`alphatrade:buyer-registration-otp:v1:${timestamp}:${nonce}:${phoneNumber}`)
    .digest("base64url");
  return `${timestamp}.${nonce}.${signature}`;
}

export function isBuyerRegistrationOtpFlow(
  phoneNumber: string,
  proof: string | null | undefined,
  secret: string,
): boolean {
  if (!proof || proof.length > 128) return false;
  const [timestampValue, nonce, signatureValue, extra] = proof.split(".");
  if (
    !timestampValue ||
    !nonce ||
    !signatureValue ||
    extra !== undefined ||
    !/^\d+$/.test(timestampValue) ||
    !/^[A-Za-z0-9_-]{22}$/.test(nonce)
  )
    return false;
  const timestamp = Number(timestampValue);
  if (!Number.isSafeInteger(timestamp) || Math.abs(Date.now() - timestamp) > 60_000) return false;
  const expected = createHmac("sha256", secret)
    .update(`alphatrade:buyer-registration-otp:v1:${timestampValue}:${nonce}:${phoneNumber}`)
    .digest();
  const supplied = Buffer.from(signatureValue, "base64url");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

export function isPendingBuyerRegistrationActive(record: { expiresAt: Date | string | number }) {
  const expiresAt =
    record.expiresAt instanceof Date
      ? record.expiresAt.getTime()
      : new Date(record.expiresAt).getTime();
  return Number.isFinite(expiresAt) && expiresAt > Date.now();
}

export function pendingBuyerRegistrationIdentifier(phoneNumber: string): string {
  return `buyer-registration:${phoneNumber}`;
}

export function sealPendingBuyerRegistration(
  registration: PendingBuyerRegistration,
  secret: string,
): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(secret), nonce);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(registration), "utf8"),
    cipher.final(),
  ]);
  return [
    "v1",
    nonce.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}

export function openPendingBuyerRegistration(
  value: string,
  secret: string,
): PendingBuyerRegistration | null {
  const [version, nonceValue, tagValue, encryptedValue, extra] = value.split(".");
  if (version !== "v1" || !nonceValue || !tagValue || !encryptedValue || extra !== undefined)
    return null;
  try {
    const nonce = Buffer.from(nonceValue, "base64url");
    const tag = Buffer.from(tagValue, "base64url");
    const encrypted = Buffer.from(encryptedValue, "base64url");
    if (nonce.length !== 12 || tag.length !== 16 || !encrypted.length) return null;
    const decipher = createDecipheriv("aes-256-gcm", encryptionKey(secret), nonce);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString(
      "utf8",
    );
    const registration: unknown = JSON.parse(plaintext);
    if (
      !registration ||
      typeof registration !== "object" ||
      typeof (registration as PendingBuyerRegistration).name !== "string" ||
      typeof (registration as PendingBuyerRegistration).email !== "string" ||
      typeof (registration as PendingBuyerRegistration).passwordHash !== "string" ||
      ((registration as PendingBuyerRegistration).authUserId !== undefined &&
        typeof (registration as PendingBuyerRegistration).authUserId !== "string")
    )
      return null;
    const pending = registration as PendingBuyerRegistration;
    if (
      pending.name.length < 1 ||
      pending.name.length > 120 ||
      pending.email.length > 320 ||
      pending.passwordHash.length < 16 ||
      pending.passwordHash.length > 512 ||
      (pending.authUserId !== undefined && pending.authUserId.length > 128)
    )
      return null;
    return pending;
  } catch {
    return null;
  }
}

function encryptionKey(secret: string): Buffer {
  return createHmac("sha256", secret).update("alphatrade:pending-buyer-registration:v1").digest();
}
