import { test, expect, type Page } from "@playwright/test";
const ports: number[] = JSON.parse(process.env.PWA_TEST_PORTS ?? "[4273,4274,4275]");
const portals = [
  { port: ports[0], name: "Alpha Trade Centre" },
  { port: ports[1], name: "Alpha Trade Centre — Admin" },
  { port: ports[2], name: "Alpha Trade Centre — Super Admin" },
];
async function controlled(page: Page, origin: string) {
  await page.goto(origin);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
    .toBe(true);
  await expect(page.locator('[data-release="pwa-test-a"]')).toBeVisible();
}
async function change(page: Page, origin: string, version: string) {
  await page.request.post(`${origin}/__pwa-test/version?value=${version}`);
  await page.evaluate(async () => (await navigator.serviceWorker.ready).update());
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeVisible();
}
for (const portal of portals) {
  const origin = `http://127.0.0.1:${portal.port}`;
  test.describe(portal.name, () => {
    test.beforeEach(async ({ request }) => {
      await request.post(`${origin}/__pwa-test/version?value=a`);
    });
    if (portal.name === "Alpha Trade Centre") {
      test("saved public delivery guide stays separate from offline business actions", async ({
        page,
        context,
      }) => {
        await controlled(page, origin);
        await expect
          .poll(() => page.evaluate(() => localStorage.getItem("atc:public-offline-guide:v1")))
          .not.toBeNull();
        const snapshot = await page.evaluate(() =>
          localStorage.getItem("atc:public-offline-guide:v1")!,
        );
        expect(snapshot).toContain("Islandwide wholesale delivery");
        expect(snapshot).not.toContain("Islandwide wholesale logistics");
        expect(JSON.parse(snapshot).content.localized.delivery_headline).toEqual({
          en: "Islandwide wholesale delivery",
          ta: "இலங்கை முழுவதும் மொத்த விநியோகம்",
          si: "දිවයින පුරා තොග බෙදාහැරීම",
        });
        for (const forbidden of ["support_mobile", "private@example.test", "99999", "promo_banner"])
          expect(snapshot).not.toContain(forbidden);
        await context.setOffline(true);
        await page.reload();
        await expect(page.getByRole("heading", { name: "Connection required" })).toBeVisible();
        await page.getByRole("button", { name: "Read saved delivery guide" }).click();
        await expect(
          page.getByRole("heading", { name: "Islandwide wholesale delivery" }),
        ).toBeVisible();
        await expect(page.getByText(/may be out of date/i)).toBeVisible();
        await expect(page.locator('[data-release="pwa-test-a"]')).toBeHidden();
        await page.getByRole("button", { name: "Close delivery guide" }).click();
        await expect(page.getByRole("button", { name: "Read saved delivery guide" })).toBeFocused();
        await context.setOffline(false);
        await expect(page.getByRole("heading", { name: "Connection required" })).toBeVisible();
        const cached = await page.evaluate(async () => {
          const keys = await Promise.all(
            (await caches.keys()).map(async (name) =>
              (await (await caches.open(name)).keys()).map((request) => request.url),
            ),
          );
          return keys.flat();
        });
        expect(cached.some((url) => new URL(url).pathname.startsWith("/api/"))).toBe(false);
      });
    }
    test("manifest, static cache, offline cold launch and no API/mutation replay", async ({
      page,
      context,
    }) => {
      await controlled(page, origin);
      expect(await page.locator('link[rel="manifest"]').count()).toBe(1);
      const manifest = await (await page.request.get(`${origin}/manifest.webmanifest`)).json();
      expect((await page.request.get(`${origin}/api/auth/token`)).status()).toBe(401);
      expect(manifest).toMatchObject({
        name: portal.name,
        scope: "/",
        start_url: "/",
        id: "/",
        display: "standalone",
      });
      for (const icon of manifest.icons) {
        expect((await page.request.get(origin + icon.src)).headers()["content-type"]).toBe(
          "image/png",
        );
      }
      expect(await page.evaluate(async () => (await fetch("/api/v1/pwa-probe")).json())).toEqual({
        synthetic: "private-not-cacheable",
      });
      const otherPort = ports.find((port) => port !== portal.port)!;
      await page.evaluate(async (port) => {
        await fetch(`http://127.0.0.1:${port}/api/v1/pwa-probe`, { mode: "no-cors" });
      }, otherPort);
      const cached = await page.evaluate(async () => {
        const names = await caches.keys();
        const keys = await Promise.all(
          names.map(async (name) => (await (await caches.open(name)).keys()).map((req) => req.url)),
        );
        return keys.flat();
      });
      expect(cached.length).toBeGreaterThan(10);
      for (const url of cached) {
        expect(new URL(url).origin).toBe(origin);
        expect(new URL(url).pathname).toMatch(
          /^\/(?:assets\/[^/]+\.(?:js|css)|index\.html|manifest\.webmanifest|pwa-[^/]+\.png|apple-touch-icon\.png|atc-logo-transparent\.png)$/,
        );
      }
      await context.setOffline(true);
      await page.reload();
      await expect(page.getByRole("heading", { name: "Connection required" })).toBeVisible();
      expect(
        await page.evaluate(async () =>
          fetch("/api/v1/pwa-probe", { method: "POST", body: "no replay" }).then(
            () => "unexpected response",
            () => "network failure",
          ),
        ),
      ).toBe("network failure");
      for (const path of [
        "/api/auth/get-session",
        "/api?probe=1",
        "/health?probe=1",
        "/invoices?token=private-test-token",
        "/.well-known?probe=1",
        "/api/v1/invoices/private-test-token",
        "/health",
        "/invoices/private-test-token",
      ]) {
        const denied = await context.newPage();
        await expect(denied.goto(origin + path)).rejects.toThrow();
        await denied.close();
      }
      await page.goto(origin + "/?category=STATIONARY");
      await expect(page.getByRole("heading", { name: "Connection required" })).toBeVisible();
      await context.setOffline(false);
      await expect(page.getByRole("heading", { name: "Connection required" })).toBeVisible();
      await page.getByRole("button", { name: "Retry connection" }).click();
      await expect(page.getByRole("heading", { name: "Connection required" })).toBeHidden();
      expect(await (await page.request.get(origin + "/__pwa-test/mutations")).text()).toBe("0");
    });
    test("the compact top update notice is dismissible and preserves unfinished work", async ({
      page,
    }) => {
      await controlled(page, origin);
      await page.evaluate(() => {
        const input = document.createElement("input");
        input.setAttribute("aria-label", "PWA draft fixture");
        document.querySelector("[data-release]")!.append(input);
      });
      await page.getByLabel("PWA draft fixture").fill("unfinished work");
      await change(page, origin, "b");
      await page.setViewportSize({ width: 360, height: 740 });
      const notice = page.getByRole("region", { name: "Update ready" });
      const box = await notice.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.y).toBeLessThan(80);
      expect(box!.height).toBeLessThanOrEqual(60);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.getByRole("button", { name: "Close update notice" }).click();
      await expect(notice).toBeHidden();
      await expect(page.getByLabel("PWA draft fixture")).toHaveValue("unfinished work");
      await page.locator('aside[aria-label="App options"] summary').click();
      await page.getByRole("button", { name: "Update ready", exact: true }).click();
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await expect(page.getByText(/This page or another app window is still in use/)).toBeVisible();
      await expect(page.locator('[data-release="pwa-test-a"]')).toBeVisible();
      await expect(page.getByLabel("PWA draft fixture")).toHaveValue("unfinished work");
    });
    test("other tabs defer activation; safe explicit upgrade and rollback work", async ({
      page,
      context,
    }) => {
      await controlled(page, origin);
      await page.evaluate(() => history.replaceState({}, "", "/?source=catalog"));
      const other = await context.newPage();
      await other.goto(origin);
      await expect(other.locator('[data-release="pwa-test-a"]')).toBeVisible();
      await change(page, origin, "b");
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await expect(page.getByText(/This page or another app window is still in use/)).toBeVisible();
      await expect(other.locator('[data-release="pwa-test-a"]')).toBeVisible();
      await other.close();
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await expect(page.locator('[data-release="pwa-test-b"]')).toBeVisible();
      await expect.poll(() => page.evaluate(() => location.search)).toBe("?source=catalog");
      await change(page, origin, "a");
      await page.getByRole("button", { name: "Refresh", exact: true }).click();
      await expect(page.locator('[data-release="pwa-test-a"]')).toBeVisible();
    });
    test("install guidance and connection controls reflow and remain keyboard reachable", async ({
      page,
      context,
    }, testInfo) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await controlled(page, origin);
      await page.emulateMedia({ reducedMotion: "reduce" });
      for (const width of [360, 768, 1440]) {
        await page.setViewportSize({ width, height: 800 });
        const summary = page.locator('aside[aria-label="App options"] summary');
        await summary.focus();
        await page.keyboard.press("Enter");
        const options = page.getByRole("complementary", { name: "App options" });
        await expect(
          options.getByText(
            portal.name === "Alpha Trade Centre"
              ? /Offline access includes the app shell/
              : /Offline access is limited/,
          ),
        ).toBeVisible();
        const box = await options.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(width);
        // Read both rectangles in one frame: responsive font/layout changes can
        // otherwise scroll the document between two boundingBox() requests.
        await expect
          .poll(() =>
            page.evaluate(() => {
              const content = document.querySelector("[data-release]")!.getBoundingClientRect();
              const options = document
                .querySelector('aside[aria-label="App options"]')!
                .getBoundingClientRect();
              return options.top >= content.bottom;
            }),
          )
          .toBe(true);
        await summary.press("Enter");
      }
      await page.setViewportSize({ width: 360, height: 740 });
      await context.setOffline(true);
      await expect(page.getByRole("heading", { name: "Connection required" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Retry connection" })).toBeDisabled();
      await page.screenshot({ path: testInfo.outputPath("offline-mobile.png") });
      expect(errors).toEqual([]);
    });
    test("same-path emergency worker unregisters and clears caches", async ({ page }) => {
      await controlled(page, origin);
      await page.request.post(`${origin}/__pwa-test/version?value=remove`);
      await page.evaluate(async () => (await navigator.serviceWorker.ready).update());
      await expect
        .poll(() =>
          page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length),
        )
        .toBe(0);
      await expect.poll(() => page.evaluate(async () => (await caches.keys()).length)).toBe(0);
    });
  });
}
