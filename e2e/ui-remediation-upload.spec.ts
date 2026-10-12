import { expect, test } from "@playwright/test";
import { ADMIN_URL, browserSignIn, latestOtp } from "./helpers";

test("@regression media picker opens the file chooser with Enter and Space", async ({ page }) => {
  await browserSignIn(page, ADMIN_URL, "admin@e2e.example.com");
  const requestedAfter = Date.now() - 1_000;
  const sendCode = page.getByRole("button", { name: /Send verification code/i });
  if (await sendCode.isVisible().catch(() => false)) await sendCode.click();
  const code = await latestOtp("admin@e2e.example.com", requestedAfter, "admin-email-verification");
  await page.getByLabel("Verification code", { exact: true }).fill(code);
  await page.getByRole("button", { name: /Verify and continue/i }).click();
  await expect(page.getByRole("heading", { name: "Platform overview" })).toBeVisible();
  await page
    .getByLabel("ADMIN CONSOLE")
    .getByRole("button", { name: "Catalog", exact: true })
    .click();
  await page.getByRole("button", { name: "Add product" }).first().click();
  await page
    .getByRole("dialog", { name: "Add to catalog" })
    .getByRole("button", { name: "Pick from library" })
    .click();
  const picker = page.getByRole("dialog", { name: "Choose from Media Library" });
  await picker.getByRole("button", { name: "Upload / Camera" }).click();
  const upload = picker.getByRole("button", { name: "Upload Files" });
  await picker.getByRole("button", { name: "Upload / Camera" }).focus();
  await page.keyboard.press("Tab");
  await expect(upload).toBeFocused();
  for (const key of ["Enter", "Space"]) {
    const opened = page.waitForEvent("filechooser");
    await upload.press(key);
    const chooser = await opened;
    expect(chooser.isMultiple()).toBe(true);
    expect(await chooser.element().getAttribute("accept")).toBe(
      "image/jpeg,image/png,image/webp,image/avif",
    );
    await chooser.setFiles([]);
  }
});
