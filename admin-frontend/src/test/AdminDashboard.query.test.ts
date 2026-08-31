import { describe, expect, it } from "vitest";
import { readAdminQuery, updateAdminQuery } from "@/components/dashboard/adminDashboardQuery";

describe("Admin dashboard deep-link state", () => {
  it("preserves a media asset target from a notification route", () => {
    const query = readAdminQuery(new URLSearchParams("section=media&mediaAssetId=42"));

    expect(query.section).toBe("media");
    expect(query.mediaAssetId).toBe(42);
  });

  it("parses filters, pagination, and review intent without changing legacy defaults", () => {
    const query = readAdminQuery(
      new URLSearchParams(
        "section=catalog&buyerPage=2&orderPage=3&catalogPage=4&catalogStock=in&catalogActivity=archived&productId=11&reviewImageId=12&reviewIntent=approve",
      ),
    );

    expect(query).toMatchObject({
      section: "catalog",
      buyerPage: 2,
      orderPage: 3,
      catalogPage: 4,
      catalogStock: true,
      catalogActivity: "archived",
      productId: 11,
      reviewImageId: 12,
      reviewIntent: "approve",
    });
    expect(
      readAdminQuery(new URLSearchParams("section=unknown&reviewIntent=unknown")),
    ).toMatchObject({
      section: "overview",
      reviewIntent: null,
    });
  });

  it("omits default query values while preserving unrelated deep-link state", () => {
    const query = updateAdminQuery("?section=catalog&productId=7&catalogPage=3", {
      section: "overview",
      catalogPage: 1,
      catalogActivity: "active",
      catalogStock: false,
      buyerSearch: "shop",
    });

    expect(query).toBe("productId=7&buyerSearch=shop");
  });
});
