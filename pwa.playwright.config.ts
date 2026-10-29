import { defineConfig } from "@playwright/test";
const ports: number[] = JSON.parse(process.env.PWA_TEST_PORTS ?? "[4273,4274,4275]");
export default defineConfig({
  testDir: "./e2e",
  testMatch: "pwa.spec.ts",
  workers: 1,
  retries: 0,
  timeout: 60000,
  expect: { timeout: 15000 },
  outputDir: "test-results/pwa",
  reporter: "list",
  use: { browserName: "chromium", serviceWorkers: "allow", trace: "retain-on-failure" },
  webServer: {
    command: "node scripts/pwa-test-server.mjs",
    url: `http://127.0.0.1:${ports[0]}`,
    reuseExistingServer: false,
  },
});
