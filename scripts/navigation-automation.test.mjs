import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function read(relativePath) {
  return readFileSync(resolve(repositoryRoot, relativePath), "utf8");
}

function jobBlock(workflow, jobId) {
  const start = workflow.indexOf(`\n  ${jobId}:\n`);
  assert.notEqual(start, -1, `workflow is missing job ${jobId}`);
  const body = workflow.slice(start + 1);
  const headerLength = `  ${jobId}:\n`.length;
  const nextJob = body.slice(headerLength).search(/\n {2}[A-Za-z0-9_-]+:\n/);
  return nextJob === -1 ? body : body.slice(0, headerLength + nextJob);
}

describe("navigation automation", () => {
  it("[NAV-CI-001] exposes deterministic navigation scripts without dependency changes", () => {
    const manifest = JSON.parse(read("package.json"));
    const scripts = manifest.scripts;
    const expected = {
      "check:navigation-architecture": "node scripts/check-navigation-architecture.mjs",
      "check:navigation-requirements": "node scripts/check-navigation-requirements.mjs",
      "check:navigation":
        "bun run check:navigation-architecture && bun run check:navigation-requirements",
      "test:navigation:tooling":
        "node --test scripts/check-navigation-architecture.test.mjs scripts/check-navigation-requirements.test.mjs scripts/navigation-automation.test.mjs",
      "test:e2e:navigation":
        "E2E_SUITE=navigation E2E_BROWSERS=${E2E_BROWSERS:-chromium} E2E_MOBILE=false bash scripts/run-e2e-tests.sh",
      "test:e2e:navigation:cross-browser":
        "E2E_SUITE=navigation E2E_BROWSERS=chromium,firefox,webkit E2E_MOBILE=false E2E_RETRIES=2 bash scripts/run-e2e-tests.sh",
    };

    for (const [name, value] of Object.entries(expected)) assert.equal(scripts[name], value);
    assert.match(
      scripts["test:navigation"],
      /bun run check:navigation.*bun run test:navigation:tooling.*bun run test:navigation:unit.*bun run test:e2e:navigation/,
    );
    assert.match(scripts["test:navigation:unit"], /NotificationMenu\.test\.tsx/);
    assert.match(scripts["test:navigation:unit"], /navigation-regressions\.test\.tsx/);
    assert.equal(manifest.packageManager, "bun@1.4.5");
    assert.equal(manifest.engines.node, ">=26.13.0 <27");
    assert.equal(read(".nvmrc").trim(), "26.13.0");
    for (const [name, value] of Object.entries(scripts)) {
      if (name.startsWith("check:navigation") || name.startsWith("test:navigation")) {
        assert.doesNotMatch(value, /(bun|pnpm) (add|remove|update|install)|npm (install|update)/);
        assert.doesNotMatch(value, /bun\.lock|pnpm-lock\.yaml|package\.json/);
      }
    }
  });

  it("[NAV-CI-003] makes the pull-request navigation job mandatory and isolated", () => {
    const navigationJob = jobBlock(read(".github/workflows/ci.yml"), "navigation");
    assert.match(navigationJob, /name: Navigation regression gate/);
    assert.match(navigationJob, /needs: \[prepare-source, quality\]/);
    assert.match(navigationJob, /runs-on: ubuntu-latest/);
    assert.match(navigationJob, /permissions: \{\}/);
    assert.match(navigationJob, /timeout-minutes: 60/);
    assert.match(navigationJob, /actions\/download-artifact@[0-9a-f]{40}/);
    assert.match(
      navigationJob,
      /COMPOSE_PROJECT_NAME: alphatrade-ci-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}-\$\{\{ github\.job \}\}/,
    );
    assert.match(navigationJob, /bun run test:e2e:navigation/);
    assert.match(navigationJob, /actions\/upload-artifact@[0-9a-f]{40}/);
    assert.match(navigationJob, /if: failure\(\)/);
    assert.match(navigationJob, /continue-on-error: true/);
    assert.match(navigationJob, /if-no-files-found: ignore/);
    assert.match(navigationJob, /retention-days: 3/);
    assert.match(navigationJob, /playwright-report\//);
    assert.match(navigationJob, /test-results\//);
    assert.match(navigationJob, /test-artifacts\//);
    assert.match(navigationJob, /if: always\(\)/);
    assert.match(navigationJob, /scripts\/cleanup-ci-run\.sh/);
  });

  it("[NAV-CI-004] keeps navigation in the blocking suite and rejects quarantine tags", () => {
    const navigationTests = read("e2e/navigation-regressions.spec.ts");
    const titles = [...navigationTests.matchAll(/^test\(\s*["'`]([^"'`]*)["'`]/gm)].map(
      (match) => match[1],
    );
    assert.ok(titles.length > 0);
    for (const title of titles) {
      assert.match(title, /@navigation/);
      assert.doesNotMatch(title, /@quarantine/);
    }

    const playwright = read("playwright.config.ts");
    assert.match(playwright, /suite === "navigation"\s*\n\s*\? \/@navigation\//);
    assert.match(playwright, /failOnFlakyTests: suite === "blocking" \|\| suite === "navigation"/);
    assert.match(
      playwright,
      /grepInvert: suite === "blocking" \|\| suite === "navigation" \? \/@quarantine\//,
    );
    assert.doesNotMatch(playwright, /grepInvert:[^\n]*\/@navigation\//);
  });

  it("[NAV-CI-005] schedules cross-browser navigation stability with failure artifacts only", () => {
    const workflow = read(".github/workflows/navigation-stability.yml");
    assert.match(workflow, /^name: Navigation Stability$/m);
    assert.match(workflow, /schedule:\s*\n\s*- cron: "17 2 \* \* \*"/);
    assert.match(workflow, /workflow_dispatch:/);
    const navigationJob = jobBlock(workflow, "navigation-stability");
    assert.match(navigationJob, /name: Cross-browser navigation stability/);
    assert.match(navigationJob, /runs-on: \[self-hosted, linux, alphatrade-ci\]/);
    assert.match(
      navigationJob,
      /if: github\.event_name != 'workflow_dispatch' \|\| github\.ref == 'refs\/heads\/main'/,
    );
    assert.match(navigationJob, /timeout-minutes: 90/);
    assert.match(
      navigationJob,
      /COMPOSE_PROJECT_NAME: alphatrade-ci-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}-\$\{\{ github\.job \}\}/,
    );
    assert.match(navigationJob, /bun run test:e2e:navigation:cross-browser/);
    assert.match(navigationJob, /actions\/upload-artifact@[0-9a-f]{40}/);
    assert.match(navigationJob, /if: failure\(\)/);
    assert.match(navigationJob, /continue-on-error: true/);
    assert.match(navigationJob, /if-no-files-found: ignore/);
    assert.match(navigationJob, /retention-days: 3/);
    assert.match(navigationJob, /if: always\(\)/);
    assert.match(navigationJob, /scripts\/cleanup-ci-run\.sh/);
    assert.doesNotMatch(navigationJob, /\brun:.*\bdeploy\b/i);
  });
});
