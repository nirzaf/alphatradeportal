import { describe, expect, it } from "vitest";
import { readAdminQuery, updateAdminQuery } from "@/components/dashboard/adminDashboardQuery";

describe("Admin dashboard deep-link state", () => {
  it("[NAV-ADMIN-001] preserves a media asset target from a notification route", () => {
    const query = readAdminQuery(new URLSearchParams("section=media&mediaAssetId=42"));

    expect(query.section).toBe("media");
    expect(query.mediaAssetId).toBe(42);
  });

  it("[NAV-ADMIN-001] parses filters, pagination, and review intent without changing legacy defaults", () => {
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

  it("[NAV-ADMIN-007] omits default query values while preserving unrelated deep-link state", () => {
    const query = updateAdminQuery("?section=catalog&productId=7&catalogPage=3", {
      section: "overview",
      catalogPage: 1,
      catalogActivity: "active",
      catalogStock: false,
      buyerSearch: "shop",
    });

    expect(query).toBe("productId=7&buyerSearch=shop");
  });

  it("[NAV-ADMIN-001] falls back for invalid pagination, IDs, and catalog activity values", () => {
    const query = readAdminQuery(
      new URLSearchParams(
        "buyerPage=0&orderPage=-2&catalogPage=2.5&productId=NaN&mediaAssetId=Infinity&reviewImageId=3.5&catalogActivity=unknown",
      ),
    );

    expect(query).toMatchObject({
      buyerPage: 1,
      orderPage: 1,
      catalogPage: 1,
      productId: null,
      mediaAssetId: null,
      reviewImageId: null,
      catalogActivity: "active",
    });
  });

  it("[NAV-ADMIN-001] owns the overdue task filter in the URL", () => {
    expect(readAdminQuery(new URLSearchParams("section=tasks&taskOverdue=true")).taskOverdue).toBe(
      true,
    );
    expect(
      updateAdminQuery("?section=tasks&taskOverdue=true&taskId=17", { taskOverdue: undefined }),
    ).toBe("section=tasks&taskId=17");
  });
});
