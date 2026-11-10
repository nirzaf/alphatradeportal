import { describe, expect, it } from "vitest";
import { isAuthServiceUnavailable } from "../src/auth/auth-feedback";

describe("auth service feedback classification", () => {
  it.each([
    new TypeError("Failed to fetch"),
    new TypeError("fetch failed"),
    Object.assign(new Error("transport failed"), { code: "AUTH_TRANSPORT_FAILED" }),
    Object.assign(new Error("request failed"), { status: 0 }),
    Object.assign(new Error("request aborted"), { name: "AbortError" }),
  ])("classifies transport failures without exposing their message", (cause) => {
    expect(isAuthServiceUnavailable(cause)).toBe(true);
  });

  it.each([
    new Error("INVALID_CREDENTIALS"),
    { status: 401 },
    null,
    "Failed to fetch",
    new TypeError("Cannot read properties of undefined"),
  ])("keeps application and credential errors separate from transport failures", (cause) => {
    expect(isAuthServiceUnavailable(cause)).toBe(false);
  });
});
