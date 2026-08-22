import { expect, test } from "@playwright/test";

const portals = [
  { name: "buyer", url: process.env.BUYER_URL ?? "http://127.0.0.1:5173" },
  { name: "admin", url: process.env.ADMIN_URL ?? "http://127.0.0.1:5174" },
  {
    name: "super admin",
    url: process.env.SUPER_ADMIN_URL ?? "http://127.0.0.1:5175",
  },
] as const;

const widths = [320, 360, 375, 390, 412, 430, 480, 768, 1024, 1280, 1440, 1920];

for (const portal of portals) {
  test.describe(`${portal.name} public responsive shell`, () => {
    for (const width of widths) {
      test(`@regression fits ${width}px without horizontal overflow`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await page.goto(portal.url);
        await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
          "content",
          /width=device-width/,
        );
        await expect
          .poll(() =>
            page.evaluate(
              () =>
                document.documentElement.scrollWidth -
                document.documentElement.clientWidth,
            ),
          )
          .toBeLessThanOrEqual(1);

        const visibleControls = page.locator(
          "button:visible, input:visible, select:visible, textarea:visible",
        );
        for (
          let index = 0;
          index < (await visibleControls.count());
          index += 1
        ) {
          const box = await visibleControls.nth(index).boundingBox();
          if (!box) continue;
          expect(
            box.x,
            `${portal.name} control left edge at ${width}px`,
          ).toBeGreaterThanOrEqual(-1);
          expect(
            box.x + box.width,
            `${portal.name} control right edge at ${width}px`,
          ).toBeLessThanOrEqual(width + 1);
        }
      });
    }
  });
}
