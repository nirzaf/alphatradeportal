import assert from "node:assert/strict";
import test from "node:test";

import { analyzeSource } from "./check-ui-feedback.mjs";

test("detects caught exception text sent to state and JSX", () => {
  const findings = analyzeSource(`
    async function submit() {
      try { await save(); } catch (error) {
        setFormError(error.message);
        return <p>{error.message}</p>;
      }
    }
  `);
  assert.equal(findings.filter(({ rule }) => rule === "raw-error-ui").length, 2);
});

test("detects caught message aliases passed to toast sinks", () => {
  const findings = analyzeSource(`
    try { await save(); } catch (cause) {
      const detail = cause.message;
      toast.error(detail);
    }
  `);
  assert.deepEqual(
    findings.map(({ rule }) => rule),
    ["raw-error-ui"],
  );
});

test("detects raw exception text in promise rejection handlers", () => {
  const findings = analyzeSource(`
    void save().catch((error) => setError(error.message));
  `);
  assert.deepEqual(
    findings.map(({ rule }) => rule),
    ["raw-error-ui"],
  );
});

test("does not flag diagnostic-only message reads when the suppression is explained", () => {
  const findings = analyzeSource(`
    // ui-feedback-ignore: analytics is optional and must not block the user flow
    try { await sendAnalytics(); } catch (error) {
      logger.warn(error.message);
    }
  `);
  assert.deepEqual(findings, []);
});

test("flags diagnostics without a user outcome or an explicit suppression reason", () => {
  const findings = analyzeSource(`
    try { await submit(); } catch (error) {
      logger.error(error.message);
    }
  `);
  assert.deepEqual(
    findings.map(({ rule }) => rule),
    ["diagnostic-only-catch"],
  );
});

test("flags empty catches but permits an explicitly explained optional cleanup", () => {
  const findings = analyzeSource(`
    try { await save(); } catch {}
    // ui-feedback-ignore: cleanup is durable and retried by the next worker pass
    try { await cleanup(); } catch {}
  `);
  assert.deepEqual(
    findings.map(({ rule }) => rule),
    ["empty-catch"],
  );
});

test("flags a bare return that hides a caught user-action failure", () => {
  const findings = analyzeSource(`
    try { await submit(); } catch {
      return;
    }
  `);
  assert.deepEqual(
    findings.map(({ rule }) => rule),
    ["silent-catch"],
  );
});

test("does not treat an abort guard as sufficient failure feedback", () => {
  const findings = analyzeSource(`
    try { await load(); } catch {
      if (signal.aborted) return;
    }
  `);
  assert.deepEqual(
    findings.map(({ rule }) => rule),
    ["cancellation-only-catch"],
  );
});

test("flags empty promise catches and permits cancelled reads", () => {
  const findings = analyzeSource(`
    void save().catch(() => {});
    void load().catch((error) => {
      if (signal.aborted) return;
      setLoadError(safeMessage(error));
    });
  `);
  assert.deepEqual(
    findings.map(({ rule }) => rule),
    ["empty-promise-catch"],
  );
});

test("flags newly added sinks without re-reporting unchanged source lines", () => {
  const source = `
    try { await read(); } catch (error) { setError(error.message); }
    const current = true;
  `;
  assert.deepEqual(analyzeSource(source, "fixture.tsx", new Set([3])), []);
  assert.deepEqual(
    analyzeSource(source, "fixture.tsx", new Set([2])).map(({ rule }) => rule),
    ["raw-error-ui"],
  );
});
