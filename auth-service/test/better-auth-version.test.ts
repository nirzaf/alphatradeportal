import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

type Manifest = {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

function manifest(relativePath: string): Manifest {
  return JSON.parse(readFileSync(new URL(relativePath, import.meta.url), "utf8")) as Manifest;
}

test("Better Auth runtime, browser client, and migration CLI share one exact version", () => {
  const authService = manifest("../package.json");
  const shared = manifest("../../packages/shared/package.json");
  const cliVersion = authService.devDependencies?.auth ?? "";

  // `auth:migrate` must generate the schema the running server expects, so a
  // caret range on either side could split them on a lockfile refresh.
  assert.match(cliVersion, /^\d+\.\d+\.\d+$/);
  assert.equal(authService.dependencies?.["better-auth"], cliVersion);
  assert.equal(shared.dependencies?.["better-auth"], cliVersion);
});
