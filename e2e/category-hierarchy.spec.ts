import { expect, test } from "@playwright/test";
import { ADMIN_URL, BUYER_URL, browserAdminSignIn, browserSignIn } from "./helpers";

test("@regression three-level category creation and Buyer deep-link navigation", async ({
  page,
  browser,
}) => {
  const suffix = Date.now();
  await browserAdminSignIn(page, "admin@e2e.example.com");
  await page.goto(`${ADMIN_URL}/?section=catalog`);
  await page.getByRole("button", { name: "Manage categories", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Manage categories", exact: true });
  let parentId: number | null = null;
  const names = [`Tree root ${suffix}`, `Tree child ${suffix}`, `Tree leaf ${suffix}`];
  for (const name of names) {
    await dialog
      .getByRole("combobox", { name: "Parent category", exact: true })
      .selectOption(parentId == null ? "" : String(parentId));
    await dialog.getByPlaceholder("Enter category name", { exact: true }).fill(name);
    const response = page.waitForResponse(
      (response) =>
        response.url().endsWith("/admin/categories") && response.request().method() === "POST",
    );
    await dialog.getByRole("button", { name: "Add category", exact: true }).click();
    const saved = await response;
    expect(saved.status()).toBe(201);
    const category = (await saved.json()).category;
    expect(category.parentId).toBe(parentId);
    parentId = category.id;
    await expect(dialog.getByPlaceholder("Enter category name", { exact: true })).toHaveValue("");
  }
  await expect(
    dialog
      .getByRole("combobox", { name: "Parent category", exact: true })
      .getByRole("option", { name: names.join(" › "), exact: true }),
  ).toHaveCount(0);
  const context = await browser.newContext();
  try {
    const buyer = await context.newPage();
    await browserSignIn(buyer, BUYER_URL, "buyer@e2e.example.com");
    await expect(buyer.getByRole("heading", { name: "All products", exact: true })).toBeVisible();
    await buyer.goto(`${BUYER_URL}/?category=${encodeURIComponent(names[2])}`);
    await expect(
      buyer.getByRole("button", { name: `Expand or collapse ${names[0]}`, exact: true }),
    ).toHaveAttribute("aria-expanded", "true");
    await expect(
      buyer.getByRole("button", { name: `Expand or collapse ${names[1]}`, exact: true }),
    ).toHaveAttribute("aria-expanded", "true");
    await buyer.setViewportSize({ width: 390, height: 844 });
    await buyer.getByRole("button", { name: "Open filters", exact: true }).click();
    await expect(
      buyer.getByRole("dialog").getByRole("button", { name: new RegExp(names[2]) }),
    ).toBeVisible();
  } finally {
    await context.close();
  }
});
