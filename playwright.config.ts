import { defineConfig, devices } from "@playwright/test";

const requestedBrowsers = (process.env.E2E_BROWSERS ?? "chromium")
  .split(",")
  .map(browser => browser.trim())
  .filter(Boolean);

const forceViteDeps = process.env.E2E_FORCE_VITE_DEPS?.trim().toLowerCase() === "true" ? "--force" : "";

const browserDevices = {
  chromium: devices["Desktop Chrome"],
  firefox: devices["Desktop Firefox"],
  webkit: devices["Desktop Safari"],
} as const;

export default defineConfig({
  testDir: "./e2e",
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { outputFolder: "playwright-report", open: "never" }]],
  outputDir: "test-results",
  use: {
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: requestedBrowsers.map(name => ({
    name,
    use: browserDevices[name as keyof typeof browserDevices] ?? browserDevices.chromium,
  })),
  webServer: [
    {
      command: `pnpm --filter alpha-trade-portal run dev --host 127.0.0.1 ${forceViteDeps}`.trim(),
      url: "http://127.0.0.1:5173",
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `pnpm --filter alpha-trade-admin run dev --host 127.0.0.1 ${forceViteDeps}`.trim(),
      url: "http://127.0.0.1:5174",
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `pnpm --filter alpha-trade-super-admin run dev --host 127.0.0.1 ${forceViteDeps}`.trim(),
      url: "http://127.0.0.1:5175",
      reuseExistingServer: !process.env.CI,
    },
  ],
});
