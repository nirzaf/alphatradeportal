import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

const authServiceRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const configModuleUrl = pathToFileURL(join(authServiceRoot, "src/config.ts")).href;
const tsxLoaderPath = join(authServiceRoot, "node_modules/tsx/dist/loader.mjs");

const requiredValues = {
  ENVIRONMENT: "development",
  AUTH_DATABASE_URL: "postgres://localhost/test",
  AUTH_JWT_ISSUER: "https://issuer.example",
};

function runConfig(cwd: string, environment: Record<string, string> = {}) {
  const result = spawnSync(
    process.execPath,
    [
      "--import",
      tsxLoaderPath,
      "--input-type=module",
      "-e",
      `import(${JSON.stringify(configModuleUrl)}).then(({ config }) => {
        console.log(JSON.stringify({ baseUrl: config.baseUrl }));
      })`,
    ],
    {
      cwd,
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "", ...environment },
    },
  );
  return result;
}

function parseConfigOutput(stdout: string): { baseUrl: string } {
  return JSON.parse(stdout.trim()) as { baseUrl: string };
}

function withTempDirectory(run: (directory: string) => void): void {
  const directory = mkdtempSync(join(tmpdir(), "alpha-auth-config-"));
  try {
    run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("missing .env is optional and ordinary required validation still applies", () => {
  withTempDirectory((directory) => {
    const result = runConfig(directory, requiredValues);

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /AUTH_BASE_URL is required/);
    assert.doesNotMatch(result.stderr, /ENOENT/);
  });
});

test("loads AUTH_BASE_URL from an isolated .env file", () => {
  withTempDirectory((directory) => {
    writeFileSync(
      join(directory, ".env"),
      [
        "AUTH_BASE_URL=https://from-file.example",
        ...Object.entries(requiredValues).map(([name, value]) => `${name}=${value}`),
      ].join("\n"),
    );

    const result = runConfig(directory);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(parseConfigOutput(result.stdout).baseUrl, "https://from-file.example");
  });
});

test("process environment values remain authoritative over .env", () => {
  withTempDirectory((directory) => {
    writeFileSync(
      join(directory, ".env"),
      [
        "AUTH_BASE_URL=https://from-file.example",
        ...Object.entries(requiredValues).map(([name, value]) => `${name}=${value}`),
      ].join("\n"),
    );

    const result = runConfig(directory, {
      ...requiredValues,
      AUTH_BASE_URL: "https://explicit.example",
    });

    assert.equal(result.status, 0, result.stderr);
    assert.equal(parseConfigOutput(result.stdout).baseUrl, "https://explicit.example");
  });
});

test("rethrows non-ENOENT .env filesystem errors", () => {
  withTempDirectory((directory) => {
    mkdirSync(join(directory, ".env"));

    const result = runConfig(directory, {
      ...requiredValues,
      AUTH_BASE_URL: "https://explicit.example",
    });

    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}${result.stderr}`, /ERR_INVALID_ARG_TYPE/);
  });
});
