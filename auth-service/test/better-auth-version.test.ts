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

test("Better Auth 1.7.3+ keeps the legacy credential issuer nullable", () => {
  const migration = readFileSync(
    new URL("../src/migrate-account-identity.ts", import.meta.url),
    "utf8",
  );

  // Better Auth 1.7.3 stopped writing account.issuer. Keep the stored value for
  // repository queries, while allowing the version-matched adapter to omit it.
  assert.match(migration, /ALTER COLUMN issuer SET DEFAULT 'local:credential'/);
  assert.match(migration, /ALTER COLUMN issuer DROP NOT NULL/);
  assert.match(migration, /DROP INDEX IF EXISTS auth_accounts_issuer_account_id_uidx/);
  assert.doesNotMatch(migration, /ALTER COLUMN issuer SET NOT NULL/);
});
