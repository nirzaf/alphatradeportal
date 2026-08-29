import assert from "node:assert/strict";
import { test } from "node:test";

import { createGracefulShutdown } from "../src/server-lifecycle.js";

function lifecycleHarness() {
  let closeCallback: ((error?: Error) => void) | undefined;
  let timeoutCallback: (() => void) | undefined;
  let closeCalls = 0;
  let databaseEnds = 0;
  let cancelled = false;
  const exitCodes: number[] = [];
  const forcedExitCodes: number[] = [];
  const infoLogs: string[] = [];
  const errorLogs: string[] = [];
  const shutdown = createGracefulShutdown({
    server: {
      close: (callback) => {
        closeCalls += 1;
        closeCallback = callback;
      },
    },
    database: {
      end: async () => {
        databaseEnds += 1;
      },
    },
    environment: "test",
    timeoutMs: 25,
    scheduleTimeout: (callback, delayMs) => {
      assert.equal(delayMs, 25);
      timeoutCallback = callback;
      return {
        cancel: () => {
          cancelled = true;
        },
      };
    },
    terminate: (code) => {
      forcedExitCodes.push(code);
    },
    setExitCode: (code) => {
      exitCodes.push(code);
    },
    logInfo: (message) => {
      infoLogs.push(message);
    },
    logError: (message) => {
      errorLogs.push(message);
    },
  });
  return {
    shutdown,
    close: (error?: Error) => closeCallback?.(error),
    timeout: () => timeoutCallback?.(),
    state: () => ({
      closeCalls,
      databaseEnds,
      cancelled,
      exitCodes,
      forcedExitCodes,
      infoLogs,
      errorLogs,
    }),
  };
}

test("graceful shutdown closes once, drains the pool, and cancels forced exit", async () => {
  const harness = lifecycleHarness();
  harness.shutdown("SIGTERM");
  harness.shutdown("SIGINT");
  harness.close();
  await new Promise((resolve) => setImmediate(resolve));

  const state = harness.state();
  assert.equal(state.closeCalls, 1);
  assert.equal(state.databaseEnds, 1);
  assert.equal(state.cancelled, true);
  assert.deepEqual(state.exitCodes, [0]);
  assert.deepEqual(state.forcedExitCodes, []);
  assert.match(state.infoLogs[0], /server.shutdown_started/);
  assert.match(state.infoLogs[1], /server.shutdown_completed/);
});

test("graceful shutdown reports close errors without skipping pool cleanup", async () => {
  const harness = lifecycleHarness();
  harness.shutdown("SIGTERM");
  harness.close(new Error("close failed"));
  await new Promise((resolve) => setImmediate(resolve));

  const state = harness.state();
  assert.equal(state.databaseEnds, 1);
  assert.deepEqual(state.exitCodes, [1]);
  assert.match(state.infoLogs[1], /"outcome":"failure"/);
  assert.match(state.infoLogs[1], /"error_type":"Error"/);
});

test("graceful shutdown forces a bounded exit when close hangs", () => {
  const harness = lifecycleHarness();
  harness.shutdown("SIGTERM");
  harness.timeout();

  const state = harness.state();
  assert.deepEqual(state.forcedExitCodes, [1]);
  assert.match(state.errorLogs[0], /server.shutdown_timeout/);
});
