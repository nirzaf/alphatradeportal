#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const command = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
execFileSync(
  command,
  ["--filter", "@alphatrade/shared", "exec", "vitest", "run", "test/i18n.test.ts"],
  {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    shell: process.platform === "win32",
    stdio: "inherit",
  },
);
