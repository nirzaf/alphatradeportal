import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function run(command, args) {
  execFileSync(command, args, {
    cwd: repositoryRoot,
    env: process.env,
    stdio: "inherit",
  });
}

const packageManifest = JSON.parse(readFileSync(resolve(repositoryRoot, "package.json"), "utf8"));
const requiredScripts = [
  "check:agent",
  "check:phase",
  "lint:ts",
  "lint:py",
  "typecheck:py",
  "test:agent-tooling",
  "check:migrations",
  "test:migration-safety",
  "test:quality-ratchet",
  "test:affected:unit",
  "test:docs-tooling",
  "check:navigation-architecture",
  "check:navigation-requirements",
  "check:navigation",
  "test:navigation:tooling",
  "test:navigation:unit",
  "test:e2e:navigation",
  "test:e2e:navigation:cross-browser",
  "test:navigation",
];
const missingScripts = requiredScripts.filter(
  (scriptName) => !packageManifest.scripts?.[scriptName],
);

if (missingScripts.length > 0) {
  throw new Error(`Missing required agent scripts: ${missingScripts.join(", ")}`);
}

run(process.execPath, ["--check", "scripts/check-agent.mjs"]);
run(process.execPath, ["--check", "scripts/check-ci-public-pr-security.mjs"]);
run(process.execPath, ["--check", "scripts/test-agent-tooling.mjs"]);
run(process.execPath, ["--check", "scripts/check-ui-feedback.mjs"]);
run(process.execPath, ["--check", "scripts/check-ui-feedback.test.mjs"]);
run(process.execPath, ["--check", "scripts/lint-ts.mjs"]);
run("bun", ["run", "test:agent-tooling"]);
run(process.execPath, ["scripts/check-ci-public-pr-security.mjs"]);
run(process.execPath, ["scripts/check-ui-feedback.mjs"]);
run(process.execPath, ["--test", "scripts/check-ui-feedback.test.mjs"]);
run("bun", ["run", "test:quality-ratchet"]);
run("bun", ["run", "test:affected:unit"]);
run("bun", ["run", "test:docs-tooling"]);
run("bun", ["run", "check:navigation"]);
run("bun", ["run", "test:navigation:tooling"]);
run("bun", ["run", "test:migration-safety"]);
run("git", ["diff", "--check"]);
run("python3", ["-m", "py_compile", "scripts/check_migration_safety.py"]);
run("python3", ["-m", "compileall", "-q", "backend/app", "scripts/seed-db.py"]);
run("bunx", ["tsc", "-p", "tsconfig.e2e.json", "--noEmit"]);

console.log("Agent fast checks passed.");
