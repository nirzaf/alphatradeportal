import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  compareQualitySnapshots,
  compareSnapshot,
  parseQualityToolResult,
} from "./check-quality-ratchet.mjs";

const snapshot = (warningCount, warningEntries = {}) => ({
  warningCount,
  errorCount: 0,
  warningEntries,
});

describe("quality warning ratchet", () => {
  it("accepts reductions while rejecting new or increased warning debt", () => {
    const baseline = {
      eslint: snapshot(2, { "src/a.ts::rule-a": 2 }),
      pyright: snapshot(1, { "backend/a.py::rule-a": 1 }),
    };
    const reduced = {
      eslint: snapshot(1, { "src/a.ts::rule-a": 1 }),
      pyright: snapshot(0),
    };
    assert.deepEqual(compareQualitySnapshots(baseline, reduced), []);
    assert.deepEqual(compareQualitySnapshots(baseline, reduced, { requireBaselineSync: true }), [
      "ESLint: warning baseline must be lowered from 2 to 1",
      "Pyright: warning baseline must be lowered from 1 to 0",
    ]);

    const increased = {
      eslint: snapshot(3, { "src/a.ts::rule-a": 2, "src/b.ts::rule-b": 1 }),
      pyright: snapshot(2, { "backend/a.py::rule-a": 2 }),
    };
    assert.deepEqual(compareQualitySnapshots(baseline, increased), [
      "ESLint: warning count increased from 2 to 3",
      "ESLint: new warning category/file src/b.ts::rule-b",
      "Pyright: warning count increased from 1 to 2",
      "Pyright: backend/a.py::rule-a increased from 1 to 2",
    ]);
  });

  it("always rejects type or lint errors", () => {
    const baseline = {
      eslint: snapshot(0),
      pyright: snapshot(0),
    };
    const current = {
      eslint: { ...snapshot(0), errorCount: 1 },
      pyright: { ...snapshot(0), errorCount: 2 },
    };
    assert.deepEqual(compareQualitySnapshots(baseline, current), [
      "ESLint: 1 errors are blocking",
      "Pyright: 2 errors are blocking",
    ]);
  });

  it("rejects failed analyzers even when their JSON contains no errors", () => {
    assert.throws(
      () => parseQualityToolResult("ESLint", { status: 2, stdout: "[]" }),
      /ESLint failed/,
    );
    assert.throws(
      () =>
        parseQualityToolResult("Pyright", {
          status: null,
          signal: "SIGTERM",
          stdout: '{"generalDiagnostics":[]}',
        }),
      /SIGTERM/,
    );
    assert.throws(
      () => parseQualityToolResult("Pyright", { status: 0, stdout: "{}" }),
      /invalid diagnostic report/,
    );
  });

  it("rejects warning debt in a previously clean file and accepts reductions", () => {
    const baseline = snapshot(2, { "src/a.ts::rule-a": 2 });
    const cleanFileWarning = snapshot(1, { "src/new.ts::rule-b": 1 });

    assert.deepEqual(compareSnapshot("ESLint", baseline, cleanFileWarning), [
      "ESLint: warning baseline must be lowered from 2 to 1",
      "ESLint: new warning category/file src/new.ts::rule-b",
    ]);
    assert.deepEqual(
      compareSnapshot("ESLint", baseline, snapshot(1, { "src/a.ts::rule-a": 1 }), {
        requireBaselineSync: false,
      }),
      [],
    );
  });

  it("keeps lint warning enforcement in the canonical ratchet script", () => {
    const packageManifest = JSON.parse(readFileSync("package.json", "utf8"));
    assert.equal(packageManifest.scripts["lint:ts"], "node scripts/lint-ts.mjs");
    assert.equal(/--max-warnings(?:=|\s)/.test(packageManifest.scripts["lint:ts"]), false);
    const phase = packageManifest.scripts["check:phase"].split(" && ");
    assert.ok(phase.includes("pnpm run check:quality-ratchet"));
    assert.ok(!phase.includes("pnpm run lint:ts"));
    assert.ok(!phase.includes("pnpm run typecheck:py"));
  });
});
