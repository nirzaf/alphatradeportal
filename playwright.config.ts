import { defineConfig, devices } from "@playwright/test";

const requestedBrowsers = (process.env.E2E_BROWSERS ?? "chromium")
  .split(",")
  .map((browser) => browser.trim())
  .filter(Boolean);

const forceViteDeps =
  process.env.E2E_FORCE_VITE_DEPS?.trim().toLowerCase() === "true" ? "--force" : "";
const includeMobile = process.env.E2E_MOBILE?.trim().toLowerCase() !== "false";
const responsiveOnly = process.env.E2E_RESPONSIVE_ONLY?.trim().toLowerCase() === "true";
const suite = process.env.E2E_SUITE?.trim().toLowerCase() ?? "all";
const parallelizeResponsiveProjects =
  suite !== "navigation" && includeMobile && requestedBrowsers.length === 1;
const supportedSuites = new Set(["all", "blocking", "quarantine", "navigation"]);
if (suite && !supportedSuites.has(suite)) {
  throw new Error(`Unsupported E2E_SUITE: ${suite}`);
}
if (responsiveOnly && !includeMobile) {
  throw new Error("E2E_RESPONSIVE_ONLY requires E2E_MOBILE=true");
}
const stabilityMode = process.env.E2E_STABILITY?.trim().toLowerCase() ?? "";
if (stabilityMode && stabilityMode !== "critical") {
  throw new Error(`Unsupported E2E_STABILITY mode: ${stabilityMode}`);
}
const requestedRetries = process.env.E2E_RETRIES?.trim();
const defaultRetries = process.env.CI ? 1 : 0;
const retries = requestedRetries === undefined ? defaultRetries : Number(requestedRetries);
if (!Number.isInteger(retries) || retries < 0 || retries > 2) {
  throw new Error("E2E_RETRIES must be an integer between 0 and 2");
}
const apiProxyTarget = process.env.TEST_APP_URL ?? "http://127.0.0.1:8000";
const authProxyTarget = process.env.TEST_AUTH_URL ?? "http://127.0.0.1:3000";
const viteServerEnvironment = {
  API_PROXY_TARGET: apiProxyTarget,
  AUTH_PROXY_TARGET: authProxyTarget,
  VITE_BASE_DOMAIN: process.env.VITE_BASE_DOMAIN || "localhost",
};

function viteWebServer(directory: string, port: number) {
  return {
    command:
      `cd ${directory} && exec node node_modules/vite/bin/vite.js --host 127.0.0.1 ${forceViteDeps}`.trim(),
    env: viteServerEnvironment,
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: !process.env.CI,
  };
}

const browserDevices = {
  chromium: devices["Desktop Chrome"],
  firefox: devices["Desktop Firefox"],
  webkit: devices["Desktop Safari"],
} as const;

type DeviceMapKey = keyof typeof browserDevices;

const mobileProfiles = [
  {
    name: "iphone-se",
    device: devices["iPhone SE"],
    compatibleBrowsers: ["chromium", "webkit"] as DeviceMapKey[],
  },
  {
    name: "pixel-7",
    device: {
      ...devices["Desktop Chrome"],
      viewport: { width: 412, height: 915 },
      userAgent:
        "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36",
      deviceScaleFactor: 2.625,
      isMobile: true,
      hasTouch: true,
    },
    compatibleBrowsers: ["chromium", "firefox"] as DeviceMapKey[],
  },
  {
    name: "ipad-mini",
    device: devices["iPad Mini"],
    compatibleBrowsers: ["chromium", "webkit", "firefox"] as DeviceMapKey[],
  },
] as const;

const repeatableProjectTests = /mobile-responsive\.spec\.ts/;
const navigationProjectTests = /navigation-regressions\.spec\.ts/;
const projectTestMatch = suite === "navigation" ? navigationProjectTests : repeatableProjectTests;

const projects = requestedBrowsers.flatMap((name, browserIndex) => {
  const browser = name as DeviceMapKey;
  // Full Chromium avoids the headless-shell native new-tab regression:
  // https://github.com/microsoft/playwright/issues/42142
  const browserUse = {
    ...(browserDevices[browser] ?? browserDevices.chromium),
    ...(browser === "chromium" ? { channel: "chromium" } : {}),
  };
  const desktop = {
    name,
    use: browserUse,
    workers: 1,
    // Stateful end-to-end journeys share one intentionally realistic test
    // database and therefore run once. Additional browser projects exercise
    // the stateless responsive matrix without replaying privileged mutations.
    ...(browserIndex > 0 || suite === "navigation" ? { testMatch: projectTestMatch } : {}),
  };
  if (!includeMobile) return [desktop];
  const mobile = mobileProfiles
    .filter((profile) => profile.compatibleBrowsers.includes(browser))
    .map((profile) => {
      // Device descriptors carry their own default browser type (for example,
      // iPhones default to WebKit). Preserve the requested project browser so
      // `E2E_BROWSERS=chromium` never depends on an unrelated browser binary.
      const { defaultBrowserType: _defaultBrowserType, ...device } = profile.device;
      return {
        name: `${name}-${profile.name}`,
        testMatch: projectTestMatch,
        ...(parallelizeResponsiveProjects
          ? {
              ...(responsiveOnly ? {} : { dependencies: [name] }),
              fullyParallel: true,
              workers: 2,
            }
          : responsiveOnly
            ? { fullyParallel: true, workers: 2 }
            : {}),
        use: {
          ...browserUse,
          ...device,
        },
      };
    });
  return responsiveOnly ? mobile : [desktop, ...mobile];
});

export default defineConfig({
  testDir: "./e2e",
  testIgnore: "**/pwa.spec.ts",
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  // Keep every stateful desktop journey serial. The additional device projects
  // are viewport-only and run after their desktop project with two workers.
  workers: parallelizeResponsiveProjects ? 2 : 1,
  retries,
  failOnFlakyTests: suite === "blocking" || suite === "navigation",
  reporter: [["list"], ["html", { outputFolder: "playwright-report", open: "never" }]],
  outputDir: "test-results",
  grepInvert: suite === "blocking" || suite === "navigation" ? /@quarantine/ : undefined,
  grep:
    suite === "navigation"
      ? /@navigation/
      : suite === "quarantine"
        ? /@quarantine/
        : stabilityMode === "critical"
          ? /@agent-critical/
          : undefined,
  use: {
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects,
  webServer: [
    viteWebServer("buyers-frontend", 5173),
    viteWebServer("admin-frontend", 5174),
    viteWebServer("super-admin-frontend", 5175),
  ],
});
