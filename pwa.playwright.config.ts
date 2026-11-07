import { defineConfig } from "@playwright/test";
const ports: number[] = JSON.parse(process.env.PWA_TEST_PORTS ?? "[4273,4274,4275]");
type PwaBrowser = "chromium" | "firefox" | "webkit";
const browserNames = (process.env.PWA_BROWSERS ?? "chromium").split(",").map((value) => {
  const browser = value.trim();
  if (!["chromium", "firefox", "webkit"].includes(browser)) {
    throw new Error(`Unsupported PWA browser: ${browser}`);
  }
  return browser as PwaBrowser;
});
export default defineConfig({
  testDir: "./e2e",
  testMatch: "pwa.spec.ts",
  workers: 1,
  retries: 0,
  timeout: 60000,
  expect: { timeout: 15000 },
  outputDir: "test-results/pwa",
  reporter: "list",
  projects: browserNames.map((browserName) => ({
    name: browserName,
    use: { browserName },
  })),
  use: { serviceWorkers: "allow", trace: "retain-on-failure" },
  webServer: {
    command: "node scripts/pwa-test-server.mjs",
    url: `http://127.0.0.1:${ports[0]}`,
    reuseExistingServer: false,
  },
});
