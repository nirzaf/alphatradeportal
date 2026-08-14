import assert from "node:assert/strict";
import test from "node:test";
import {
  isSyntheticPhoneEmail,
  maskPhoneNumber,
  normalizeSriLankanMobile,
  syntheticEmailForPhone,
} from "../src/phone.js";

test("normalizes supported Sri Lankan mobile formats", () => {
  for (const value of ["0771234567", "94771234567", "+94771234567", "0094 77 123 4567", "077 123 4567"]) {
    assert.equal(normalizeSriLankanMobile(value), "+94771234567");
  }
});

test("rejects non-mobile and malformed numbers", () => {
  for (const value of ["071234567", "0791234567", "+94112345678", "+447700900123", "07712345678", "hello"]) {
    assert.equal(normalizeSriLankanMobile(value), null);
  }
});

test("creates deterministic non-deliverable phone identities", () => {
  const first = syntheticEmailForPhone("+94771234567", "secret");
  assert.equal(first, syntheticEmailForPhone("+94771234567", "secret"));
  assert.notEqual(first, syntheticEmailForPhone("+94770000000", "secret"));
  assert.equal(isSyntheticPhoneEmail(first), true);
  assert.equal(maskPhoneNumber("+94771234567"), "+9477****67");
});
