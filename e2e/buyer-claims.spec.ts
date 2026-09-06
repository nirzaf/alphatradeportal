import { expect, test } from "@playwright/test";
import { browserSignIn, BUYER_URL } from "./helpers";

test("@regression buyer submits a delivered-order replacement claim", async ({ page }) => {
  await browserSignIn(page, BUYER_URL, "buyer@e2e.example.com");
  await expect(page.getByRole("heading", { name: "All products" })).toBeVisible();

  await page.getByRole("link", { name: "My orders", exact: true }).click();
  await expect(page.getByRole("heading", { name: "My orders", exact: true })).toBeVisible();

  const orderRow = page.getByRole("row").filter({ hasText: "E2E-RESTORE-001" });
  await expect(orderRow).toBeVisible();
  await orderRow.getByRole("button", { name: "Submit claim", exact: true }).click();

  await expect(page.getByLabel("Claim reason")).toBeVisible();
  await expect(page.getByText("#E2E-RESTORE-001", { exact: true }).last()).toBeVisible();
  await page.getByLabel("Claim notes").fill("E2E damaged-item claim");

  const claimResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().includes("/api/v1/orders/E2E-RESTORE-001/claims"),
  );
  await page.getByRole("button", { name: "Submit claim", exact: true }).last().click();

  const response = await claimResponse;
  expect(response.status()).toBe(201);
  await expect(page.getByText("Your claim was submitted.", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Claim reason")).toHaveCount(0);
});
