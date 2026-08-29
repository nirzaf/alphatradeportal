import { describe, expect, it } from "vitest";
import { readAdminQuery } from "@/components/dashboard/AdminDashboard";

describe("Admin dashboard deep-link state", () => {
  it("preserves a media asset target from a notification route", () => {
    const query = readAdminQuery(new URLSearchParams("section=media&mediaAssetId=42"));

    expect(query.section).toBe("media");
    expect(query.mediaAssetId).toBe(42);
  });
});
