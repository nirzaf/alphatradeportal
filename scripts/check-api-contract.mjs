#!/usr/bin/env node

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const repositoryRoot = resolve(import.meta.dirname, "..");
const generatedPath = join(repositoryRoot, "packages/shared/src/api/generated.ts");
const temporaryDirectory = mkdtempSync(join(tmpdir(), "alphatrade-api-contract-"));
const temporaryPath = join(temporaryDirectory, "generated.ts");
const windowsCommand = `pnpm exec openapi-typescript docs/openapi.json -o "${temporaryPath}"`;

try {
  const result =
    process.platform === "win32"
      ? spawnSync(windowsCommand, { cwd: repositoryRoot, encoding: "utf8", shell: true })
      : spawnSync(
          "pnpm",
          ["exec", "openapi-typescript", "docs/openapi.json", "-o", temporaryPath],
          {
            cwd: repositoryRoot,
            encoding: "utf8",
          },
        );
  if (result.status !== 0) {
    process.stderr.write(result.stdout ?? "");
    process.stderr.write(result.stderr ?? "");
    process.exit(result.status ?? 1);
  }

  const committedContract = readFileSync(generatedPath);
  const expectedContract = readFileSync(temporaryPath);
  if (!committedContract.equals(expectedContract)) {
    process.stderr.write(
      "Generated API types are stale. Run `pnpm run generate:api` and include the result.\n",
    );
    process.exit(1);
  }
  process.stdout.write("Generated API types match docs/openapi.json.\n");
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true });
}
