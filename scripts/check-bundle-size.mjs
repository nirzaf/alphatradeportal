#!/usr/bin/env node

import { checkPwaBuild } from "./pwa-build-checks.mjs";
import { gzipSync } from "node:zlib";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

const repositoryRoot = resolve(import.meta.dirname, "..");
const applications = [
  { directory: "buyers-frontend", entryBudget: 220 * 1024 },
  { directory: "admin-frontend", entryBudget: 250 * 1024 },
  { directory: "super-admin-frontend", entryBudget: 250 * 1024 },
];
const rawChunkBudget = 500_000;
const failures = [];

for (const application of applications) {
  checkPwaBuild(
    resolve(repositoryRoot, application.directory, "dist"),
    {
      "buyers-frontend": "Alpha Trade Centre",
      "admin-frontend": "Alpha Trade Centre — Admin",
      "super-admin-frontend": "Alpha Trade Centre — Super Admin",
    }[application.directory],
  );
  const assetsDirectory = resolve(repositoryRoot, application.directory, "dist", "assets");
  const javascriptFiles = readdirSync(assetsDirectory).filter((name) => name.endsWith(".js"));
  const entryFiles = javascriptFiles.filter((name) => name.startsWith("index-"));
  if (entryFiles.length !== 1) {
    failures.push(
      `${application.directory}: expected one index entry chunk, found ${entryFiles.length}`,
    );
    continue;
  }

  for (const filename of javascriptFiles) {
    const path = resolve(assetsDirectory, filename);
    const rawSize = statSync(path).size;
    if (rawSize > rawChunkBudget) {
      failures.push(
        `${application.directory}/${filename}: ${rawSize} raw bytes exceeds ${rawChunkBudget}`,
      );
    }
  }

  const entryPath = resolve(assetsDirectory, entryFiles[0]);
  const gzipSize = gzipSync(readFileSync(entryPath), { level: 9 }).byteLength;
  if (gzipSize > application.entryBudget) {
    failures.push(
      `${application.directory}/${entryFiles[0]}: ${gzipSize} gzip bytes exceeds ${application.entryBudget}`,
    );
  }
  console.log(
    `${application.directory}: entry ${gzipSize} gzip bytes, ${javascriptFiles.length} chunks`,
  );
}

if (failures.length) {
  console.error(`Bundle budget failed:\n${failures.map((failure) => `- ${failure}`).join("\n")}`);
  process.exit(1);
}

console.log("Bundle budgets passed.");
