import assert from "node:assert/strict";
import test from "node:test";
import {
  isSyntheticPhoneEmail,
  maskPhoneNumber,
  normalizeSriLankanMobile,
  syntheticEmailForPhone,
} from "../src/phone.js";
import {
  isSyntheticPhoneEmail as sharedIsSyntheticPhoneEmail,
  maskPhoneNumber as sharedMaskPhoneNumber,
  normalizeSriLankanMobile as sharedNormalizeSriLankanMobile,
} from "@alphatrade/shared/auth/phone";

test("normalizes supported Sri Lankan mobile formats", () => {
  for (const value of [
    "0771234567",
    "94771234567",
    "+94771234567",
    "0094 77 123 4567",
    "077 123 4567",
  ]) {
    assert.equal(normalizeSriLankanMobile(value), "+94771234567");
  }
});

test("rejects non-mobile and malformed numbers", () => {
  for (const value of [
    "071234567",
    "0791234567",
    "+94112345678",
    "+447700900123",
    "07712345678",
    "hello",
  ]) {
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

test("auth service and shared phone helpers stay in parity", () => {
  const prefixes = ["070", "071", "072", "074", "075", "076", "077", "078"];
  const inputs = prefixes.flatMap((prefix) => {
    const national = `${prefix}1234567`;
    const international = `+94${national.slice(1)}`;
    const spaced = `${prefix} 123 4567`;
    const dashed = `${prefix}-123-4567`;
    return [
      national,
      international,
      `0094 ${national.slice(1, 3)} ${national.slice(3)}`,
      spaced,
      dashed,
    ];
  });
  for (const input of inputs) {
    assert.equal(normalizeSriLankanMobile(input), sharedNormalizeSriLankanMobile(input));
  }
  for (const value of [
    "+94771234567",
    "+94781234567",
    "phone-example@phone.invalid",
    "person@example.com",
  ]) {
    assert.equal(isSyntheticPhoneEmail(value), sharedIsSyntheticPhoneEmail(value));
    assert.equal(maskPhoneNumber(value), sharedMaskPhoneNumber(value));
  }
});
