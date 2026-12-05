#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const command = process.platform === "win32" ? "bun.exe" : "bun";
execFileSync(command, ["run", "--cwd", "packages/shared", "vitest", "run", "test/i18n.test.ts"], {
  cwd: fileURLToPath(new URL("..", import.meta.url)),
  shell: process.platform === "win32",
  stdio: "inherit",
});
