import { describe, expect, it } from "vitest";
import { resolveAuthBaseURL } from "../src/auth/base-url";

describe("resolveAuthBaseURL", () => {
  it("maps the versioned API base to the same-origin auth mount", () => {
    expect(resolveAuthBaseURL("/api/v1", "http://127.0.0.1:5173")).toBe(
      "http://127.0.0.1:5173/api/auth",
    );
  });

  it("maps an absolute versioned API URL to the auth mount", () => {
    expect(resolveAuthBaseURL("https://api.example.com/api/v1/")).toBe(
      "https://api.example.com/api/auth",
    );
  });

  it("preserves the supported unversioned API base", () => {
    expect(resolveAuthBaseURL("/api", "http://localhost:5173")).toBe(
      "http://localhost:5173/api/auth",
    );
  });
});
