import { expect, test } from "@playwright/test";
import { browserSuperAdminSignIn } from "./helpers";

test("@regression Super Admin reviews WhatsApp status without saving or sending", async ({
  page,
}) => {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" && request.url().includes("/whatsapp"))
      writes.push(request.method());
  });
  await browserSuperAdminSignIn(page, "superadmin@e2e.example.com");
  await page.getByRole("link", { name: "System settings" }).click();
  const panel = page.getByRole("region", { name: "WhatsApp ordering" });
  await panel.getByRole("button", { name: "View channel status" }).click();
  await expect(panel.getByText(/Saved mode · disabled/)).toBeVisible();
  await expect(panel.getByText(/No receipt yet/)).toBeVisible();
  await expect(panel.getByRole("button", { name: /Activate live|Start restricted/ })).toHaveCount(
    0,
  );
  await panel.screenshot({ path: test.info().outputPath("whatsapp-status.png") });
  await panel.getByRole("button", { name: "Configure connection and templates" }).click();
  await expect(panel.getByLabel("System user access token")).toHaveAttribute("type", "password");
  await expect(panel.getByRole("button", { name: "Save disabled configuration" })).toBeDisabled();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel.getByLabel("Webhook verification token")).toBeVisible();
  expect(await panel.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await panel.getByLabel("Webhook verification token").click();
  await expect(panel.getByLabel("Webhook verification token")).toBeFocused();
  await panel.screenshot({
    path: test.info().outputPath("whatsapp-config-mobile.png"),
    animations: "disabled",
  });
  await panel.getByRole("button", { name: "Cancel" }).click();
  await expect(panel.getByLabel("Webhook verification token")).toHaveCount(0);
  expect(writes).toEqual([]);
});
