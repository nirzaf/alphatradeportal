import assert from "node:assert/strict";
import test from "node:test";
import {
  openPendingBuyerRegistration,
  pendingBuyerRegistrationIdentifier,
  sealPendingBuyerRegistration,
} from "../src/pending-buyer-registration.js";

const secret = "integration-test-secret-with-at-least-32-characters";
const registration = {
  name: "Pending Buyer",
  email: "buyer@example.test",
  passwordHash: "scrypt$credential-hash-that-is-not-a-password",
};

test("pending buyer details are encrypted and recoverable only with the service secret", () => {
  const sealed = sealPendingBuyerRegistration(registration, secret);

  assert.notEqual(sealed, JSON.stringify(registration));
  assert.equal(sealed.includes(registration.name), false);
  assert.equal(sealed.includes(registration.email), false);
  assert.equal(sealed.includes(registration.passwordHash), false);
  assert.deepEqual(openPendingBuyerRegistration(sealed, secret), registration);
  assert.equal(
    openPendingBuyerRegistration(sealed, "different-test-secret-with-at-least-32-characters"),
    null,
  );
});

test("pending buyer records reject tampering and malformed payloads", () => {
  const sealed = sealPendingBuyerRegistration(registration, secret);
  const [version, nonce, tag, encrypted] = sealed.split(".");
  const encryptedBytes = Buffer.from(encrypted!, "base64url");
  encryptedBytes[0] ^= 1;
  const tampered = [version, nonce, tag, encryptedBytes.toString("base64url")].join(".");

  assert.equal(openPendingBuyerRegistration(tampered, secret), null);
  assert.equal(openPendingBuyerRegistration("not-a-record", secret), null);
  assert.equal(
    pendingBuyerRegistrationIdentifier("+94771234567"),
    "buyer-registration:+94771234567",
  );
});
