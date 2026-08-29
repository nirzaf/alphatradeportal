import { afterEach, describe, expect, it } from "vitest";
import { resolvePortalUrl } from "../src/portal-urls";

describe("resolvePortalUrl", () => {
  const originalLocation = window.location;

  afterEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: originalLocation,
    });
  });

  it("uses local development ports for localhost portals", () => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { hostname: "localhost", protocol: "http:" },
    });

    expect(resolvePortalUrl("buyer")).toBe("http://localhost:5173");
    expect(resolvePortalUrl("admin")).toBe("http://localhost:5174");
    expect(resolvePortalUrl("superAdmin")).toBe("http://localhost:5175");
  });

  it("uses the configured production base domain", () => {
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { hostname: "superadmin.example.test", protocol: "https:" },
    });

    expect(resolvePortalUrl("buyer", "https://example.test/")).toBe("https://example.test");
    expect(resolvePortalUrl("admin", "example.test")).toBe("https://admin.example.test");
    expect(resolvePortalUrl("superAdmin", "example.test")).toBe("https://superadmin.example.test");
  });
});
