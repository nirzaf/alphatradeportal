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

  it("[NAV-ADMIN-008] opens Quick Publish directly and keeps legacy history links read-only", () => {
    for (const suffix of ["", "&marketingTab=promotions", "&marketingTab=templates"]) {
      const params = new URLSearchParams("section=business-content&marketingProductId=42" + suffix);
      expect(readAdminQuery(params)).toMatchObject({
        marketingTab: "quick-publish",
        marketingProductId: 42,
      });
    }
    const revision = "01234567-89ab-cdef-0123-456789abcdef";
    expect(
      readAdminQuery(
        new URLSearchParams(
          `section=business-content&marketingTab=promotions&marketingRevisionId=${revision}`,
        ),
      ),
    ).toMatchObject({
      marketingTab: "history",
      marketingRevisionId: revision,
    });
    const overview = updateAdminQuery(
      "section=business-content&marketingTab=calendar&marketingView=campaigns",
      { marketingTab: "overview" },
    );
    expect(overview).toBe("section=business-content&marketingTab=overview");
    expect(readAdminQuery(new URLSearchParams(overview)).marketingTab).toBe("overview");
  });

  it("[NAV-ADMIN-008] validates Marketing Hub tabs, identity, language, filters, and UTC dates", () => {
    const query = readAdminQuery(
      new URLSearchParams(
        "section=business-content&marketingTab=history&marketingProductId=42&marketingRevisionId=01234567-89ab-cdef-0123-456789abcdef&marketingLanguage=ta&marketingHistoryStatus=unknown&marketingHistoryPageId=98765432101234567890&marketingHistoryProductId=43&marketingHistoryLanguage=si&marketingHistoryFrom=2026-12-01T12%3A00%3A00%2B03%3A00&marketingHistoryTo=2026-12-08T12%3A00%3A00Z&marketingHistorySearch=%20torch%20",
      ),
    );

    expect(query).toMatchObject({
      section: "business-content",
      marketingTab: "history",
      marketingProductId: 42,
      marketingRevisionId: "01234567-89ab-cdef-0123-456789abcdef",
      marketingLanguage: "ta",
      marketingHistoryStatus: "unknown",
      marketingHistoryPageId: "98765432101234567890",
      marketingHistoryProductId: 43,
      marketingHistoryLanguage: "si",
      marketingHistoryFrom: "2026-12-01T09:00:00.000Z",
      marketingHistoryTo: "2026-12-08T12:00:00.000Z",
      marketingHistorySearch: "torch",
    });
  });

  it("[NAV-ADMIN-008] rejects malformed Marketing Hub state and strips it when leaving the hub", () => {
    const query = readAdminQuery(
      new URLSearchParams(
        "section=business-content&marketingTab=not-a-tab&marketingProductId=0&marketingRevisionId=bad&marketingLanguage=fr&marketingHistoryPageId=1.5&marketingHistoryFrom=2026-12-10T12%3A00%3A00Z&marketingHistoryTo=2026-12-01T12%3A00%3A00Z&marketingHistorySearch=%00secret",
      ),
    );

    expect(query).toMatchObject({
      marketingTab: "overview",
      marketingProductId: null,
      marketingRevisionId: null,
      marketingLanguage: "en",
      marketingHistoryPageId: null,
      marketingHistoryFrom: undefined,
      marketingHistoryTo: undefined,
      marketingHistorySearch: "secret",
    });
    expect(
      updateAdminQuery(
        "?section=business-content&marketingTab=history&marketingHistoryPageId=123&marketingHistorySearch=lamp",
        { section: "catalog" },
      ),
    ).toBe("section=catalog");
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

it("[NAV-ADMIN-008] owns WhatsApp campaign selection and pagination in the URL", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const base = "section=business-content&marketingTab=whatsapp";
  const campaign = updateAdminQuery(base, {
    whatsappView: "campaigns",
    whatsappCampaignPage: 300,
    whatsappCampaignId: id,
  });
  expect(readAdminQuery(new URLSearchParams(campaign))).toMatchObject({
    whatsappView: "campaigns",
    whatsappCampaignPage: 201,
    whatsappCampaignId: id,
  });
  expect(updateAdminQuery(campaign, { whatsappView: "inbox", whatsappConversationId: id })).toBe(
    `${base}&whatsappView=inbox&whatsappConversationId=${id}`,
  );
  expect(updateAdminQuery(campaign, { section: "catalog" })).toBe("section=catalog");
  expect(readAdminQuery(new URLSearchParams(`${base}&whatsappView=invalid`)).whatsappView).toBe(
    "overview",
  );
});

it("[NAV-ADMIN-008] keeps assignment filters only in the WhatsApp inbox", () => {
  const base = "section=business-content&marketingTab=whatsapp&whatsappView=inbox";
  expect(
    readAdminQuery(new URLSearchParams(`${base}&whatsappAssignment=mine`)).whatsappAssignment,
  ).toBe("mine");
  expect(
    readAdminQuery(new URLSearchParams(`${base}&whatsappAssignment=anyone`)).whatsappAssignment,
  ).toBeUndefined();
  expect(
    updateAdminQuery(`${base}&whatsappAssignment=unassigned`, { whatsappView: "templates" }),
  ).not.toContain("whatsappAssignment");
});
