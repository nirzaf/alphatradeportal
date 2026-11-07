import { afterEach, describe, expect, it } from "vitest";
import {
  beginUpdateWrite,
  getUpdateBlockers,
  isUpdateQuiescing,
  registerUpdateBlocker,
  releaseUpdateQuiescence,
  resolveUncertainUpdateWrite,
  setUpdateQuiescence,
} from "../src/pwa/update-registry";

afterEach(() => releaseUpdateQuiescence("test-operation"));

describe("PWA update blockers", () => {
  it("registers and disposes owner-managed work", () => {
    const release = registerUpdateBlocker({ kind: "dirty_form", owner: "product editor" });
    expect(getUpdateBlockers()).toContainEqual({ kind: "dirty_form", owner: "product editor" });
    release();
    expect(getUpdateBlockers()).not.toContainEqual({ kind: "dirty_form", owner: "product editor" });
  });

  it("prevents writes from entering after the prepare gate closes", async () => {
    expect(setUpdateQuiescence("test-operation")).toBe(true);
    let entered = false;
    const pendingWrite = beginUpdateWrite("POST", "/orders", "gate-test").then((work) => {
      entered = true;
      work.complete();
    });
    await Promise.resolve();
    expect(entered).toBe(false);
    expect(isUpdateQuiescing()).toBe(true);
    releaseUpdateQuiescence("test-operation");
    await pendingWrite;
    expect(entered).toBe(true);
  });

  it("keeps unknown idempotent writes blocked until a successful retry resolves them", async () => {
    const first = await beginUpdateWrite("POST", "/orders", "stable-update-test-key");
    first.outcomeUnknown();
    expect(getUpdateBlockers()).toContainEqual({ kind: "outcome_unknown", owner: "operation" });

    const retry = await beginUpdateWrite("POST", "/orders", "stable-update-test-key");
    retry.complete();
    expect(getUpdateBlockers()).not.toContainEqual({ kind: "outcome_unknown", owner: "operation" });
  });

  it("allows an owner recovery workflow to resolve an unknown operation", async () => {
    const key = "owner-recovery-test-key";
    const work = await beginUpdateWrite("PATCH", "/catalog/product", key);
    work.outcomeUnknown();
    resolveUncertainUpdateWrite(key);
    expect(getUpdateBlockers()).not.toContainEqual({ kind: "outcome_unknown", owner: "operation" });
  });
});
