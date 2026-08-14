import { describe, expect, it } from "vitest";
import { normalizeSriLankanMobile } from "../src/auth/phone";

describe("normalizeSriLankanMobile", () => {
  it("supports international dialing and formatted input", () => {
    expect(normalizeSriLankanMobile("0094 77 123 4567")).toBe("+94771234567");
  });

  it("rejects unsupported operator prefixes", () => {
    expect(normalizeSriLankanMobile("0791234567")).toBeNull();
  });
});
