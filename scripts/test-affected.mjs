import { execFileSync, spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

const rootValidationFiles = new Set([
  "package.json",
  "bun.lock",
  "bunfig.toml",
  "tsconfig.json",
  "tsconfig.e2e.json",
  "eslint.config.mjs",
  "pyrightconfig.json",
]);

const navigationSensitivePrefixes = [
  "buyers-frontend/src/components/layout/",
  "buyers-frontend/src/components/catalog/",
  "buyers-frontend/src/components/dashboard/buyer/",
  "admin-frontend/src/components/layout/",
  "admin-frontend/src/components/dashboard/",
  "packages/shared/src/query/",
];

const navigationSensitiveFiles = new Set([
  "buyers-frontend/src/App.tsx",
  "buyers-frontend/src/components/common/TrackingDrawer.tsx",
  "admin-frontend/src/App.tsx",
  "super-admin-frontend/src/App.tsx",
  "super-admin-frontend/src/components/SuperAdminNavigation.tsx",
  "super-admin-frontend/src/components/FeedbackPanel.tsx",
  "packages/shared/src/components/common/NotificationMenu.tsx",
  "packages/shared/src/hooks/useCatalogData.ts",
  "packages/shared/src/portal-urls.ts",
]);

const navigationAutomationFiles = new Set([
  "scripts/navigation-requirements.mjs",
  "scripts/check-navigation-requirements.mjs",
  "scripts/check-navigation-architecture.mjs",
  "scripts/navigation-automation.test.mjs",
  "playwright.config.ts",
  "e2e/navigation-regressions.spec.ts",
  "e2e/helpers.ts",
  ".github/workflows/ci.yml",
  ".github/workflows/navigation-stability.yml",
]);

export function isKnownPath(path) {
  return (
    path.startsWith("docs/") ||
    path === "README.md" ||
    path === "AGENTS.md" ||
    path.startsWith(".github/") ||
    path.startsWith("scripts/") ||
    path.startsWith("backend/") ||
    path.endsWith(".py") ||
    path.startsWith("packages/shared/") ||
    path.startsWith("buyers-frontend/") ||
    path.startsWith("admin-frontend/") ||
    path.startsWith("super-admin-frontend/") ||
    path.startsWith("auth-service/") ||
    path.startsWith("e2e/") ||
    path === "playwright.config.ts" ||
    path.startsWith("docker-compose") ||
    path.startsWith("nginx/") ||
    path.startsWith("infra/") ||
    rootValidationFiles.has(path)
  );
}

export function isNavigationSensitivePath(path) {
  return (
    navigationSensitiveFiles.has(path) ||
    navigationSensitivePrefixes.some((prefix) => path.startsWith(prefix))
  );
}

export function isNavigationAutomationPath(path) {
  return navigationAutomationFiles.has(path);
}

function addCheck(checks, command, reason) {
  const current = checks.get(command) ?? [];
  current.push(reason);
  checks.set(command, current);
}

function addFullValidation(checks, path, reason) {
  addCheck(checks, "bun run check:phase", reason);
  addCheck(checks, "bun run test:ci", `${path} requires the full release test gate`);
}

const commandOrder = [
  "bun run check:docs",
  "bun run check:agent",
  "bun run test:backend",
  "bun run lint:py",
  "bun run typecheck:py",
  "bun run test:integration",
  "bun --filter @alphatrade/shared typecheck",
  "bun --filter @alphatrade/shared test",
  "bun --filter alpha-trade-portal typecheck",
  "bun --filter alpha-trade-portal test",
  "bun --filter alpha-trade-admin typecheck",
  "bun --filter alpha-trade-admin test",
  "bun --filter alpha-trade-super-admin typecheck",
  "bun --filter alpha-trade-super-admin test",
  "bun --filter alpha-trade-auth-service typecheck",
  "bun --filter alpha-trade-auth-service test",
  "bun run check:navigation",
  "bun run test:navigation:tooling",
  "bun run test:navigation:unit",
  "bun run test:e2e:navigation",
  "bun run build:e2e",
  "bun run test:e2e:blocking",
  "bun run check:compose",
  "bun run build:infra",
  "bun run check:phase",
  "bun run test:ci",
];

function sortChecks(checks) {
  const rank = new Map(commandOrder.map((command, index) => [command, index]));
  return new Map(
    [...checks].sort(
      ([left], [right]) =>
        (rank.get(left) ?? commandOrder.length) - (rank.get(right) ?? commandOrder.length),
    ),
  );
}

export function selectAffectedChecks(changedFiles) {
  const checks = new Map();

  for (const path of changedFiles) {
    const reason = `${path} changes repository-owned validation scope`;

    if (path.startsWith("docs/") || path === "README.md" || path === "AGENTS.md") {
      addCheck(checks, "bun run check:docs", `${path} is documentation or agent guidance`);
    }
    if (path.startsWith(".github/") || path.startsWith("scripts/")) {
      addCheck(checks, "bun run check:agent", `${path} changes repository automation or tooling`);
    }
    if (path.startsWith("backend/") || path.endsWith(".py")) {
      addCheck(checks, "bun run test:backend", `${path} changes backend code or tests`);
      addCheck(checks, "bun run lint:py", `${path} changes Python code`);
      addCheck(checks, "bun run typecheck:py", `${path} changes Python code`);
    }
    if (path.startsWith("backend/app/migrations/") || path.includes("integration")) {
      addCheck(
        checks,
        "bun run test:integration",
        `${path} changes schema or integration behavior`,
      );
    }
    if (path.startsWith("packages/shared/")) {
      addCheck(
        checks,
        "bun --filter @alphatrade/shared typecheck",
        `${path} changes shared source`,
      );
      addCheck(
        checks,
        "bun --filter @alphatrade/shared test",
        `${path} changes shared source or tests`,
      );
    }
    if (path.startsWith("buyers-frontend/")) {
      addCheck(
        checks,
        "bun --filter alpha-trade-portal typecheck",
        `${path} changes the Buyer portal`,
      );
      addCheck(checks, "bun --filter alpha-trade-portal test", `${path} changes the Buyer portal`);
    }
    if (path.startsWith("admin-frontend/")) {
      addCheck(
        checks,
        "bun --filter alpha-trade-admin typecheck",
        `${path} changes the Admin portal`,
      );
      addCheck(checks, "bun --filter alpha-trade-admin test", `${path} changes the Admin portal`);
    }
    if (path.startsWith("super-admin-frontend/")) {
      addCheck(
        checks,
        "bun --filter alpha-trade-super-admin typecheck",
        `${path} changes the Super Admin portal`,
      );
      addCheck(
        checks,
        "bun --filter alpha-trade-super-admin test",
        `${path} changes the Super Admin portal`,
      );
    }
    if (path.startsWith("auth-service/")) {
      addCheck(
        checks,
        "bun --filter alpha-trade-auth-service typecheck",
        `${path} changes auth-service`,
      );
      addCheck(
        checks,
        "bun --filter alpha-trade-auth-service test",
        `${path} changes auth-service`,
      );
    }
    if (path.startsWith("e2e/") || path === "playwright.config.ts") {
      addCheck(checks, "bun run build:e2e", `${path} changes browser-test configuration`);
      addCheck(checks, "bun run test:e2e:blocking", `${path} changes blocking browser coverage`);
    }
    if (isNavigationSensitivePath(path)) {
      addCheck(checks, "bun run check:navigation", `${path} changes navigation-sensitive source`);
      addCheck(
        checks,
        "bun run test:navigation:unit",
        `${path} changes navigation-sensitive source`,
      );
      addCheck(
        checks,
        "bun run test:e2e:navigation",
        `${path} changes navigation-sensitive source`,
      );
    }
    if (isNavigationAutomationPath(path)) {
      addCheck(checks, "bun run test:navigation:tooling", `${path} changes navigation automation`);
      addCheck(checks, "bun run build:e2e", `${path} changes navigation automation`);
    }
    if (
      path.startsWith("docker-compose") ||
      path.startsWith("nginx/") ||
      path.startsWith("infra/")
    ) {
      addCheck(checks, "bun run check:compose", `${path} changes runtime topology`);
      addCheck(checks, "bun run build:infra", `${path} changes infrastructure automation`);
    }

    const requiresFullValidation =
      path.startsWith(".github/") ||
      path.startsWith("scripts/") ||
      path.startsWith("auth-service/") ||
      path.startsWith("packages/shared/src/auth/") ||
      path.startsWith("packages/shared/src/api/") ||
      path.startsWith("packages/shared/src/query/") ||
      path.startsWith("backend/app/migrations/") ||
      path.startsWith("docker-compose") ||
      path.startsWith("nginx/") ||
      path.startsWith("infra/") ||
      path === "playwright.config.ts" ||
      rootValidationFiles.has(path);
    if (requiresFullValidation) addFullValidation(checks, path, reason);
  }

  const unknownFiles = changedFiles.filter((path) => !isKnownPath(path));
  if (unknownFiles.length > 0) {
    addCheck(
      checks,
      "bun run check:phase",
      `unknown paths require the full quality gate: ${unknownFiles.join(", ")}`,
    );
    addCheck(
      checks,
      "bun run test:ci",
      `unknown paths require the full release test gate: ${unknownFiles.join(", ")}`,
    );
  }

  if (changedFiles.length === 0) {
    addCheck(
      checks,
      "bun run check:agent",
      "no changed files were detected; run the deterministic preflight",
    );
  }

  return sortChecks(checks);
}

function gitNames(...gitArgs) {
  return execFileSync("git", gitArgs, { cwd: repositoryRoot, encoding: "utf8" })
    .trim()
    .split("\n")
    .filter(Boolean);
}

function changedFilesFor(base) {
  return [
    ...gitNames("diff", "--name-only", `${base}...HEAD`),
    ...gitNames("diff", "--name-only"),
    ...gitNames("ls-files", "--others", "--exclude-standard"),
  ].filter((path, index, files) => files.indexOf(path) === index);
}

function parseArguments(args) {
  const dryRun = args.includes("--dry-run");
  const baseIndex = args.indexOf("--base");
  const base = baseIndex === -1 ? "HEAD" : args[baseIndex + 1];

  if (!base || base.startsWith("-") || !/^[A-Za-z0-9._/-]+$/.test(base)) {
    throw new Error("--base must be a simple Git ref or SHA");
  }
  return { base, dryRun };
}

export function main(args = process.argv.slice(2)) {
  const { base, dryRun } = parseArguments(args);
  const changedFiles = changedFilesFor(base);
  const checks = selectAffectedChecks(changedFiles);

  console.log(`Affected-test selection for base ${base}:`);
  for (const [command, reasons] of checks) {
    console.log(`- ${command}`);
    for (const reason of reasons) console.log(`  reason: ${reason}`);
  }
  console.log("This selection is advisory and never replaces the full release gate.");

  if (dryRun) return;
  for (const command of checks.keys()) {
    const commandParts = command.split(" ");
    const result = spawnSync(commandParts[0], commandParts.slice(1), {
      cwd: repositoryRoot,
      stdio: "inherit",
      shell: false,
    });
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
