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

    for (const width of [320, 360, 390, 430]) {
      await page.setViewportSize({ width, height: 740 });
      await page.evaluate(() => window.scrollTo(0, 0));
      await expect(
        page.getByRole("heading", {
          name: new RegExp(copy.stockBusiness.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
        }),
      ).toBeHidden();
      const cards = page.locator(".productCard");
      const first = await cards.first().boundingBox();
      expect(first).not.toBeNull();
      expect(first!.y, `products start in the initial viewport at ${width}px`).toBeLessThan(360);
      const second = await cards.nth(1).boundingBox();
      expect(second).not.toBeNull();
      if (width >= 360) expect(Math.abs(first!.y - second!.y)).toBeLessThan(1);
      else expect(second!.y).toBeGreaterThan(first!.y);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(1);
      const filters = await page
        .getByRole("button", { name: copy.openFilters, exact: true })
        .boundingBox();
      const sort = await page.getByLabel(copy.sortBy, { exact: true }).boundingBox();
      expect(Math.abs(filters!.y - sort!.y)).toBeLessThan(2);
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
    }
    await page.screenshot({ path: testInfo.outputPath(`catalog-mobile-${language}.png`) });
    await page.getByRole("button", { name: copy.openFilters, exact: true }).click();
    await expect(page.getByRole("button", { name: copy.closeFilters, exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: copy.closeFilters, exact: true })).toBeHidden();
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

    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.getByText(copy.stockBusiness, { exact: false }).first()).toBeVisible();
    const image = await page
      .locator(".productCard")
      .first()
      .getByRole("button", { name: new RegExp(copy.viewDetails) })
      .boundingBox();
    expect(image!.height).toBe(208);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(1);
    await page.screenshot({ path: testInfo.outputPath(`catalog-desktop-${language}.png`) });
  });
}
