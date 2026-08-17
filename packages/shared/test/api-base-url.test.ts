import { describe, expect, it } from "vitest";

import { resolveApiBaseURL } from "../src/api/base-url";

describe("resolveApiBaseURL", () => {
  it("uses an explicit API URL after removing trailing slashes", () => {
    expect(resolveApiBaseURL("https://gateway.example.com/api///", "example.com"))
      .toBe("https://gateway.example.com/api");
  });

  it("derives the production API hostname from the configurable base domain", () => {
    expect(resolveApiBaseURL("", "example.com")).toBe("https://api.example.com/api");
    expect(resolveApiBaseURL("", "https://www.example.com/path"))
      .toBe("https://api.example.com/api");
  });

  it("retains the local same-origin proxy for development", () => {
    expect(resolveApiBaseURL("", "localhost")).toBe("/api");
    expect(resolveApiBaseURL("", "")).toBe("/api");
  });

  it("accepts the production same-origin proxy as an explicit build value", () => {
    expect(resolveApiBaseURL("/api///", "example.com")).toBe("/api");
  });
});
