import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compareQualitySnapshots } from "./check-quality-ratchet.mjs";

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
    assert.deepEqual(compareQualitySnapshots(baseline, reduced), [
      "ESLint: warning baseline must be lowered from 2 to 1",
      "Pyright: warning baseline must be lowered from 1 to 0",
    ]);
    assert.deepEqual(
      compareQualitySnapshots(baseline, reduced, { requireBaselineSync: false }),
      [],
    );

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
});
