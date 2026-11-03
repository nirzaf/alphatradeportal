import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { browserAdminSignIn } from "./helpers";

test("@regression admin can download the complete catalog", async ({ page }) => {
  await browserAdminSignIn(page, "admin@e2e.example.com");
  await page
    .getByLabel("ADMIN CONSOLE")
    .getByRole("button", { name: "Catalog", exact: true })
    .click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download catalog (CSV)" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("catalog.csv");
  const path = await download.path();
  expect(path).toBeTruthy();
  const csv = await readFile(path!, "utf8");
  expect(csv).toContain("sku,name,description");
  expect(csv.split("\n").length).toBeGreaterThan(2);
});
