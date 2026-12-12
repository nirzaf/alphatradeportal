import { expect, test } from "@playwright/test";
import { BUYER_URL, browserSignIn } from "./helpers";

const names = [
  "STATIONARY",
  "KITCHEN UTENSILS",
  "TOYS",
  "PACKAGING",
  "PERSONAL CARE & HYGIENE",
  "GENERAL HOUSEHOLDS",
  "POWER ACCESSORIES",
  "CLEANING ITEMS",
  "EVENTS GOODS",
  "GLASSWARES",
  "HARDWARE ITEMS",
  "SPORTS EQUIPMENTS",
  "DISPOSABLE PRODUCT",
  "PLASTICWARES",
  "MELAMINE WARES",
];
test("@regression Buyer category illustrations keep their accessible names and navigation", async ({
  page,
}, testInfo) => {
  await page.route(/\/api\/v1\/(buyer\/dashboard|portal)$/, async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    await route.fulfill({
      response,
      json: {
        ...(await response.json()),
        categories: names,
        categoryHierarchy: names.map((name, i) => ({
          id: i + 1,
          name,
          parentId: null,
          depth: 0,
          path: [name],
        })),
      },
    });
  });
  await page.route("**/api/v1/catalog/v2?**", async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const data = await response.json();
    await route.fulfill({
      response,
      json: {
        ...data,
        facets: {
          ...data.facets,
          categoryCounts: Object.fromEntries(names.map((name, i) => [name, 50 - i])),
        },
      },
    });
  });
  await browserSignIn(page, BUYER_URL, "buyer@e2e.example.com");
  const region = page.locator('section[aria-labelledby="catalog-categories-title"]');
  const icons = region.locator("svg[data-category-icon]");
  await expect(icons).toHaveCount(names.length);
  expect(await icons.evaluateAll((nodes) => new Set(nodes.map((n) => n.innerHTML)).size)).toBe(
    names.length,
  );
  for (const name of names) {
    const tile = region.getByRole("button", { name, exact: true });
    await expect(tile.locator("svg")).toHaveAttribute("aria-hidden", "true");
  }
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await region.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    expect(
      await region
        .locator("li button")
        .evaluateAll((buttons) =>
          buttons.every((b) => b.scrollWidth <= b.clientWidth && b.clientHeight >= 44),
        ),
    ).toBe(true);
    await region.screenshot({
      path: testInfo.outputPath("categories-" + width + ".png"),
      animations: "disabled",
    });
  }
  const last = region.getByRole("button", { name: "MELAMINE WARES" });
  await last.focus();
  await expect(last).toBeInViewport({ ratio: 0.95 });
  await region.screenshot({
    path: testInfo.outputPath("categories-end.png"),
    animations: "disabled",
  });
  await region.getByRole("button", { name: "GENERAL HOUSEHOLDS" }).press("Enter");
  await expect
    .poll(() => new URL(page.url()).searchParams.get("category"))
    .toBe("GENERAL HOUSEHOLDS");
});
