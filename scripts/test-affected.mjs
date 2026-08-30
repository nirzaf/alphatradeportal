import { execFileSync, spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));

const rootValidationFiles = new Set([
  "package.json",
  "pnpm-lock.yaml",
  "tsconfig.json",
  "tsconfig.e2e.json",
  "eslint.config.mjs",
  "pyrightconfig.json",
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

function addCheck(checks, command, reason) {
  const current = checks.get(command) ?? [];
  current.push(reason);
  checks.set(command, current);
}

function addFullValidation(checks, path, reason) {
  addCheck(checks, "pnpm run check:phase", reason);
  addCheck(checks, "pnpm run test:ci", `${path} requires the full release test gate`);
}

export function selectAffectedChecks(changedFiles) {
  const checks = new Map();

  for (const path of changedFiles) {
    const reason = `${path} changes repository-owned validation scope`;

    if (path.startsWith("docs/") || path === "README.md" || path === "AGENTS.md") {
      addCheck(checks, "pnpm run check:docs", `${path} is documentation or agent guidance`);
    }
    if (path.startsWith(".github/") || path.startsWith("scripts/")) {
      addCheck(checks, "pnpm run check:agent", `${path} changes repository automation or tooling`);
    }
    if (path.startsWith("backend/") || path.endsWith(".py")) {
      addCheck(checks, "pnpm run test:backend", `${path} changes backend code or tests`);
      addCheck(checks, "pnpm run lint:py", `${path} changes Python code`);
      addCheck(checks, "pnpm run typecheck:py", `${path} changes Python code`);
    }
    if (path.startsWith("backend/app/migrations/") || path.includes("integration")) {
      addCheck(
        checks,
        "pnpm run test:integration",
        `${path} changes schema or integration behavior`,
      );
    }
    if (path.startsWith("packages/shared/")) {
      addCheck(
        checks,
        "pnpm --filter @alphatrade/shared run typecheck",
        `${path} changes shared source`,
      );
      addCheck(
        checks,
        "pnpm --filter @alphatrade/shared run test",
        `${path} changes shared source or tests`,
      );
    }
    if (path.startsWith("buyers-frontend/")) {
      addCheck(
        checks,
        "pnpm --filter alpha-trade-portal run typecheck",
        `${path} changes the Buyer portal`,
      );
      addCheck(
        checks,
        "pnpm --filter alpha-trade-portal run test",
        `${path} changes the Buyer portal`,
      );
    }
    if (path.startsWith("admin-frontend/")) {
      addCheck(
        checks,
        "pnpm --filter alpha-trade-admin run typecheck",
        `${path} changes the Admin portal`,
      );
      addCheck(
        checks,
        "pnpm --filter alpha-trade-admin run test",
        `${path} changes the Admin portal`,
      );
    }
    if (path.startsWith("super-admin-frontend/")) {
      addCheck(
        checks,
        "pnpm --filter alpha-trade-super-admin run typecheck",
        `${path} changes the Super Admin portal`,
      );
      addCheck(
        checks,
        "pnpm --filter alpha-trade-super-admin run test",
        `${path} changes the Super Admin portal`,
      );
    }
    if (path.startsWith("auth-service/")) {
      addCheck(
        checks,
        "pnpm --filter alpha-trade-auth-service run typecheck",
        `${path} changes auth-service`,
      );
      addCheck(
        checks,
        "pnpm --filter alpha-trade-auth-service run test",
        `${path} changes auth-service`,
      );
    }
    if (path.startsWith("e2e/") || path === "playwright.config.ts") {
      addCheck(checks, "pnpm run build:e2e", `${path} changes browser-test configuration`);
      addCheck(checks, "pnpm run test:e2e:blocking", `${path} changes blocking browser coverage`);
    }
    if (
      path.startsWith("docker-compose") ||
      path.startsWith("nginx/") ||
      path.startsWith("infra/")
    ) {
      addCheck(checks, "pnpm run check:compose", `${path} changes runtime topology`);
      addCheck(checks, "pnpm run build:infra", `${path} changes infrastructure automation`);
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
      "pnpm run check:phase",
      `unknown paths require the full quality gate: ${unknownFiles.join(", ")}`,
    );
    addCheck(
      checks,
      "pnpm run test:ci",
      `unknown paths require the full release test gate: ${unknownFiles.join(", ")}`,
    );
  }

  if (changedFiles.length === 0) {
    addCheck(
      checks,
      "pnpm run check:agent",
      "no changed files were detected; run the deterministic preflight",
    );
  }

  return checks;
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
