import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const temporaryParent = resolve(repositoryRoot, "tmp");
mkdirSync(temporaryParent, { recursive: true });
const temporaryRoot = mkdtempSync(resolve(temporaryParent, "agent-tooling-"));
const packageManager = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

function expectFailure(command, args, label) {
  try {
    execFileSync(command, args, {
      cwd: repositoryRoot,
      env: process.env,
      stdio: "pipe",
    });
  } catch (error) {
    if (error?.status !== 0) {
      return;
    }
    throw new Error(`${label} unexpectedly succeeded`, { cause: error });
  }

  throw new Error(`${label} unexpectedly succeeded`);
}

try {
  const eslintFixture = resolve(temporaryRoot, "unused.ts");
  writeFileSync(eslintFixture, "const intentionallyUnused = 1;\n", "utf8");
  expectFailure(
    packageManager,
    ["exec", "eslint", "--config", "eslint.config.mjs", eslintFixture],
    "ESLint intentional violation",
  );

  const ruffFixture = resolve(temporaryRoot, "unused.py");
  writeFileSync(ruffFixture, "import os\n", "utf8");
  expectFailure(
    "ruff",
    ["check", "--isolated", "--select", "F401", ruffFixture],
    "Ruff intentional violation",
  );

  console.log("Agent tooling violation checks passed.");
} finally {
  rmSync(temporaryRoot, { recursive: true, force: true });
}
