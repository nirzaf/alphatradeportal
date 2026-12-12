import { expect, test } from "@playwright/test";
import { translations } from "../packages/shared/src/i18n/translations";
import { BUYER_URL, browserSignIn } from "./helpers";

for (const language of ["en", "ta", "si"] as const) {
  test(`@regression ${language} mobile catalog prioritizes products and retains purchasing controls`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const copy = translations[language];
    // These layout journeys share a buyer with stateful persistence tests.
    // Give each journey its own draft version; auth and catalog remain real.
    let draft = { items: [] as Array<{ productId: number; quantity: number }>, version: 0 };
    await page.route(/\/api\/v1\/buyer\/draft-cart$/, async (route) => {
      if (route.request().method() === "PUT") {
        const body = route.request().postDataJSON() as typeof draft & { expectedVersion: number };
        draft = { items: body.items, version: body.expectedVersion + 1 };
      }
      await route.fulfill({ json: draft });
    });
    await browserSignIn(page, BUYER_URL, "buyer@e2e.example.com");
    await expect(page.locator(".productCard").first()).toBeVisible();
    // Keep the seeded buyer's preference unchanged for later journeys.
    await page.route(/\/api\/v1\/users\/me\/profile$/, async (route) => {
      if (route.request().method() !== "PATCH") return route.fallback();
      const response = await page.request.get(`${BUYER_URL}/api/v1/users/me`, {
        headers: { authorization: route.request().headers().authorization ?? "" },
      });
      expect(response.ok()).toBe(true);
      await route.fulfill({ json: { ...(await response.json()), language_preference: language } });
    });
    await page.getByRole("combobox", { name: /^Language:/ }).selectOption(language);
    await expect(page.locator("html")).toHaveAttribute("lang", `${language}-LK`);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));

    for (const width of [320, 360, 390, 430]) {
      await page.setViewportSize({ width, height: 740 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(
        page.getByRole("searchbox", { name: copy.searchProducts, exact: true }),
      ).toBeVisible();
      await expect(page.locator("main h1")).toHaveCount(1);
      const cards = page.locator(".productCard");
      const first = await cards.first().boundingBox();
      expect(first).not.toBeNull();
      expect(first!.y, `results follow merchandising at ${width}px`).toBeGreaterThan(0);
      const second = await cards.nth(1).boundingBox();
      expect(second).not.toBeNull();
      expect(Math.abs(first!.y - second!.y)).toBeLessThan(1);
      const overflow = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth - innerWidth,
        elements: [...document.querySelectorAll<HTMLElement>("body *")]
          .filter((element) => element.getBoundingClientRect().right > innerWidth + 1)
          .filter((element) => !element.closest(".overflow-x-auto"))
          .map((element) => `${element.tagName} ${element.getAttribute("class")}`)
          .slice(0, 12),
      }));
      expect(overflow.width, `${width}px: ${overflow.elements.join(", ")}`).toBeLessThanOrEqual(1);
      const [filters, sort] = await Promise.all([
        page.getByRole("button", { name: copy.openFilters, exact: true }).elementHandle(),
        page.getByRole("combobox", { name: copy.sortBy, exact: true }).elementHandle(),
      ]);
      const controlOffset = await page.evaluate(
        ([filterButton, sortSelect]) => {
          const filterBox = filterButton.getBoundingClientRect();
          const sortBox = sortSelect.getBoundingClientRect();
          return Math.abs(filterBox.y + filterBox.height / 2 - (sortBox.y + sortBox.height / 2));
        },
        [filters, sort] as const,
      );
      expect(controlOffset, `filters and sort share a row at ${width}px`).toBeLessThan(2);
      for (const control of [
        cards.first().getByRole("textbox"),
        ...(await cards.first().getByRole("group").getByRole("button").all()),
        cards.first().getByRole("button", { name: copy.addToCart, exact: true }),
      ]) {
        const box = await control.boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(44);
        expect(box!.width).toBeGreaterThanOrEqual(44);
        expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      }
      if (language === "en" && width !== 430) {
        await page.screenshot({ path: testInfo.outputPath(`catalog-${width}.png`) });
      }
    }
    await page.screenshot({ path: testInfo.outputPath(`catalog-mobile-${language}.png`) });
    await page.getByRole("button", { name: copy.openFilters, exact: true }).click();
    await expect(page.getByRole("button", { name: copy.closeFilters, exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: copy.closeFilters, exact: true })).toBeHidden();
    await expect(page.getByRole("button", { name: copy.openFilters, exact: true })).toBeFocused();
    await page
      .locator(".productCard")
      .first()
      .getByRole("button", { name: copy.addToCart, exact: true })
      .click();
    const navigation = page
      .getByRole("navigation", { name: copy.portalNavigation, exact: true })
      .filter({ visible: true });
    await navigation.getByRole("button", { name: new RegExp(copy.cart) }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();

    for (const width of [768, 1024, 1200, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.evaluate(() => window.scrollTo(0, 0));
      const tracks = await page
        .locator(".productGrid")
        .evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(" ").length);
      expect(tracks).toBe(width >= 1200 ? 6 : 4);
      const masthead = page.locator("header");
      const logo = await masthead.getByRole("link", { name: "ALPHA TRADE CENTRE" }).boundingBox();
      const search = await masthead.getByRole("searchbox").boundingBox();
      const cart = await masthead.getByRole("button", { name: copy.shoppingCart }).boundingBox();
      expect(Math.abs(logo!.y + logo!.height / 2 - (search!.y + search!.height / 2))).toBeLessThan(
        2,
      );
      expect(logo!.x + logo!.width).toBeLessThan(search!.x);
      expect(search!.x + search!.width).toBeLessThan(cart!.x);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(1);
      if (language === "en")
        await page.screenshot({ path: testInfo.outputPath(`catalog-${width}.png`) });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.getByText(copy.stockBusiness, { exact: false }).first()).toBeVisible();
    const image = await page
      .locator(".productCard")
      .first()
      .getByRole("button", { name: new RegExp(copy.viewDetails) })
      .boundingBox();
    expect(Math.abs(image!.height - image!.width)).toBeLessThanOrEqual(2);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath(`catalog-desktop-${language}.png`) });
  });
}

test("@regression storefront search and category discovery keep focus and URL state", async ({
  page,
}, testInfo) => {
  const copy = translations.en;
  const search = page.getByRole("searchbox", { name: copy.searchProducts, exact: true });
  const discovery = page.getByRole("region", { name: copy.categories, exact: true });
  const resultsHeading = page.locator("#catalog-results-heading");
  const cards = page.locator(".productCard");
  await page.goto(`${BUYER_URL}/?q=tea`);
  await expect(page.getByRole("link", { name: "Sign in to portal" }).first()).toBeVisible();
  await expect(search).toHaveCount(0);
  await expect(cards).toHaveCount(0);
  const denied = await page.request.get(`${BUYER_URL}/api/v1/catalog/v2?limit=1`);
  expect(denied.status()).toBe(401);

  await browserSignIn(page, BUYER_URL, "buyer@e2e.example.com");
  await page.setViewportSize({ width: 1440, height: 980 });
  await expect(cards.first()).toBeVisible();
  await search.fill("tea");
  await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe("tea");
  await expect(search).toBeFocused();
  await expect(discovery).toHaveCount(0);
  await search.press("Enter");
  await expect(resultsHeading).toBeFocused();
  await expect(cards.first()).toContainText("E2E Ceylon Tea");
  await page.reload();
  await expect(search).toHaveValue("tea");
  await expect(cards.first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("catalog-deep-linked-search.png") });

  await search.fill("storefront-no-result-7T8G");
  await expect(page.getByRole("heading", { name: copy.noProducts })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("catalog-no-match.png") });
  await page.getByRole("button", { name: copy.clearSearch, exact: true }).click();
  await expect(search).toBeFocused();
  await expect(discovery).toBeVisible();
  await page.goto(`${BUYER_URL}/?q=storefront-no-result-7T8G&offers=1`);
  await expect(page.getByRole("heading", { name: copy.catalogNoOffersMatch })).toBeVisible();
  await page.getByRole("button", { name: copy.clearFilters, exact: true }).click();
  await expect(discovery).toBeVisible();
  await discovery.getByRole("button", { name: copy.allCategories, exact: true }).click();
  await expect(page.getByRole("searchbox", { name: copy.searchCategories })).toBeFocused();
  await discovery.getByRole("button", { name: "GENERAL HOUSEHOLDS", exact: true }).click();
  await expect(resultsHeading).toBeFocused();
  await expect
    .poll(() => new URL(page.url()).searchParams.get("category"))
    .toBe("GENERAL HOUSEHOLDS");
  await expect(discovery).toHaveCount(0);
  const sort = page.getByRole("combobox", { name: copy.sortBy });
  await sort.selectOption("Price: high to low");
  await expect.poll(() => new URL(page.url()).searchParams.get("sort")).toBe("Price: high to low");
  const product = cards.first().getByRole("button", { name: new RegExp(copy.viewDetails) });
  await product.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(product).toBeFocused();
  await page.getByRole("button", { name: copy.collapseFilters }).click();
  await expect(page.getByRole("button", { name: copy.expandFilters })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: copy.expandFilters })).toBeVisible();
  await expect(sort).toHaveValue("Price: high to low");
  await page.screenshot({ path: testInfo.outputPath("catalog-category-collapsed.png") });
});

test("@regression storefront shows one mobile campaign, previews a loaded offer, and falls back on image failure", async ({
  page,
}, testInfo) => {
  const copy = translations.en;
  let bannerActive = true;
  const impressions: string[] = [];
  // A successful stream handshake refreshes all active stock readers independently.
  // Measure the initial campaign render first, then allow the normal stream to connect.
  let connectStream!: () => void;
  const stream = new Promise<void>((resolve) => {
    connectStream = resolve;
  });
  await page.route(
    "**/api/v1/notifications/stream*",
    async (route) => {
      await stream;
      await route.continue();
    },
    { times: 1 },
  );
  let catalogueReads = 0;
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path === "/api/v1/catalog/v2") catalogueReads += 1;
    if (path === "/api/v1/analytics/events" && request.method() === "POST") {
      const { events } = request.postDataJSON() as { events: Array<{ eventType: string }> };
      impressions.push(...events.map((event) => event.eventType));
    }
  });
  await page.route("**/api/v1/business-content", async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: {
        content: {
          ...body.content,
          campaign_type: "promotional_offers",
          promo_banner_active: bannerActive,
          promo_banner_url: "/storefront-e2e-campaign.png",
          promoBannerUrl: "/storefront-e2e-campaign.png",
          promo_banner_link_url: "/?offers=1",
          promo_banner_next_change_at: null,
        },
      },
    });
  });
  const bannerImage = "**/storefront-e2e-campaign.png";
  await page.route(bannerImage, (route) =>
    route.fulfill({ path: "buyers-frontend/public/pwa-512x512.png", contentType: "image/png" }),
  );
  await page.route("**/api/v1/catalog/v2?**", async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const body = await response.json();
    // Exercise the preview with an offer fixture on a real seeded product.
    const products = body.products as Array<{ price: number; oldPrice?: number }>;
    if (products.length) products[0].oldPrice = Number(products[0].price) + 20;
    await route.fulfill({ response, json: body });
  });
  await page.setViewportSize({ width: 390, height: 840 });
  await browserSignIn(page, BUYER_URL, "buyer@e2e.example.com");
  const campaign = page.getByRole("region", { name: copy.specialPromotion });
  const offers = page.getByRole("region", { name: copy.specialOffers, exact: true });
  await expect(campaign).toHaveCount(1);
  await expect(campaign.locator("img")).toBeVisible();
  await expect(
    offers.getByRole("button", { name: new RegExp(`^${copy.catalogViewOfferProduct}:`) }).first(),
  ).toBeVisible();
  expect(catalogueReads).toBe(1);
  connectStream();
  await expect
    .poll(() => impressions.filter((event) => event === "promo_impression"))
    .toHaveLength(1);
  await page.screenshot({ path: testInfo.outputPath("catalog-campaign-active.png") });
  const preview = offers
    .getByRole("button", { name: new RegExp(`^${copy.catalogViewOfferProduct}:`) })
    .first();
  await preview.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(preview).toBeFocused();
  await campaign.getByRole("link", { name: new RegExp(copy.shopNow) }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("offers")).toBe("1");
  await expect(campaign).toHaveCount(0);
  await expect(offers).toHaveCount(0);
  await page.goBack();
  await expect(campaign).toBeVisible();

  await page.unroute(bannerImage);
  await page.route(bannerImage, (route) => route.fulfill({ status: 404 }));
  await page.reload();
  const hero = page.getByRole("heading", { name: new RegExp(copy.stockBusiness) });
  const firstProduct = page.locator(".productCard").first();
  await expect(hero).toBeVisible();
  await expect(firstProduct).toBeVisible();
  await expect(campaign).toHaveCount(0);
  await expect(page.getByRole("button", { name: copy.deliveryPolicy, exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("catalog-campaign-image-missing.png") });
  bannerActive = false;
  await page.reload();
  await expect(hero).toBeVisible();
  await expect(firstProduct).toBeVisible();
  await expect(campaign).toHaveCount(0);
  expect(impressions.filter((event) => event === "promo_impression")).toHaveLength(1);
  await page.screenshot({ path: testInfo.outputPath("catalog-campaign-disabled.png") });
  await page.unrouteAll({ behavior: "wait" });
});

test("@regression Buyer highlights, menu and phone navigation reuse the same shopping state", async ({
  page,
}, testInfo) => {
  const copy = translations.en;
  const images = [
    "nano-banana-chips-pack",
    "roasted-cashew-nuts",
    "nano-banana-fresh",
    "nano-banana-flour-pack",
    "nano-banana-tray",
  ];
  const names = [
    "Banana chips",
    "Roasted cashews",
    "Fresh bananas",
    "Banana flour",
    "Banana selection",
  ];
  // A successful SSE handshake independently invalidates all active catalogue
  // reads. Isolate this navigation request budget from the background refresh.
  await page.route("**/api/v1/notifications/stream*", (route) =>
    route.fulfill({ status: 401, body: "" }),
  );
  let reads = 0;
  await page.route("**/store-test/*.jpg", async (route) => {
    const filename = new URL(route.request().url()).pathname.split("/").pop();
    if (!images.some((name) => filename === name + ".jpg")) return route.abort();
    await route.fulfill({ path: "products/" + filename, contentType: "image/jpeg" });
  });
  await page.route("**/api/v1/catalog/v2?**", async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const body = await response.json();
    reads++;
    const products = Array.from({ length: 12 }, (_, index) => {
      const slot = index % images.length;
      return {
        ...body.products[0],
        id: 910000 + index,
        name: names[slot],
        localized: null,
        sku: "STORE-" + index,
        images: ["/store-test/" + images[slot] + ".jpg"],
        imageSources: [],
        pack: "Case of 12",
        merchandisingBadge: null,
        price: 320 + index * 35,
        oldPrice: index < 6 ? 450 + index * 35 : null,
        discountPercent: null,
        asOfUtc: "2026-12-12T00:00:00Z",
        offerEndsAt: index === 0 ? "2026-12-13T00:00:00Z" : null,
      };
    });
    await route.fulfill({
      response,
      json: {
        ...body,
        products,
        totalCount: products.length,
        hasMore: false,
        nextCursor: null,
        facets: { ...body.facets, totalCount: products.length, offerCount: 6 },
      },
    });
  });
  await page.setViewportSize({ width: 1440, height: 980 });
  await browserSignIn(page, BUYER_URL, "buyer@e2e.example.com");
  await expect(page.locator(".productCard")).toHaveCount(12);
  const menu = page.getByRole("button", { name: copy.storeBrowseCategories });
  await menu.press("Enter");
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  const hero = page.getByRole("region", { name: copy.wholesaleMarketplace });
  const next = hero.getByRole("button", { name: copy.storeNextSlide });
  await next.press("ArrowRight");
  await expect(hero.getByRole("heading", { name: names[0] })).toBeVisible();
  await expect(hero.locator("img")).toHaveJSProperty("complete", true);
  await expect(page.getByText(copy.storeFlashDeal, { exact: true })).toHaveCount(1);
  await page.screenshot({
    path: testInfo.outputPath("featured-desktop.png"),
    animations: "disabled",
  });
  await next.press("ArrowLeft");
  await expect(hero.getByRole("heading")).toContainText(copy.stockBusiness);
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: width > 500 ? 960 : 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.locator("main h1")).toHaveCount(1);
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
      .toBeLessThanOrEqual(1);
    await page.screenshot({
      path: testInfo.outputPath(`shop-${width}.png`),
      animations: "disabled",
    });
    await hero.getByRole("button", { name: copy.shopNow }).click();
    await expect(page.locator("#catalog-results-heading")).toBeFocused();
    await expect(page.getByRole("searchbox", { name: copy.searchProducts })).toBeInViewport({
      ratio: 0.95,
    });
    const cards = page.locator(".productCard");
    const count = width >= 1200 ? 6 : width >= 768 ? 4 : 2;
    // Read one layout frame so scrolling cannot shift the viewport between samples.
    const [first, last, secondRow] = await cards.evaluateAll(
      (nodes, columns) => [0, columns - 1, columns].map((i) => nodes[i]!.getBoundingClientRect().y),
      count,
    );
    expect(last).toBeCloseTo(first!, 0);
    expect(secondRow).toBeGreaterThan(first!);
    await expect(cards.first().locator("img")).toHaveJSProperty("complete", true);
    expect(
      await cards
        .first()
        .locator("img")
        .evaluate((img) => (img instanceof HTMLImageElement ? img.naturalWidth : 0)),
    ).toBeGreaterThan(0);
    await page.screenshot({
      path: testInfo.outputPath(`results-${width}.png`),
      animations: "disabled",
    });
  }
  const nav = page
    .getByRole("navigation", { name: copy.portalNavigation })
    .filter({ visible: true });
  const categories = nav.getByRole("button", { name: copy.categories, exact: true });
  await categories.click();
  await expect(page.getByRole("dialog", { name: copy.categories })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(categories).toBeFocused();
  expect(reads).toBe(1);
  await nav.getByRole("link", { name: copy.storeAccount }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("view")).toBe("buyer");
});
