import assert from "node:assert/strict";
import test from "node:test";
import { observeRecoveryDelivery, recordRecoveryDelivery } from "../src/recovery-delivery.js";

test("internal recovery observes failures masked by the native anti-enumeration response", async () => {
  const outcome = await observeRecoveryDelivery(async () => {
    await recordRecoveryDelivery(async () => {
      throw new Error("synthetic provider failure");
    }).catch(() => undefined);
    return { status: true };
  });
  assert.equal(outcome, "failed");
  assert.equal(await observeRecoveryDelivery(async () => ({ status: true })), "unconfirmed");
});

test("simultaneous reset deliveries retain independent request outcomes", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const failed = observeRecoveryDelivery(async () => {
    await recordRecoveryDelivery(async () => {
      await gate;
      throw new Error("synthetic failure");
    }).catch(() => undefined);
  });
  const accepted = await observeRecoveryDelivery(async () => {
    await recordRecoveryDelivery(async () => {});
    release();
  });
  assert.equal(accepted, "accepted");
  assert.equal(await failed, "failed");
  assert.equal(await observeRecoveryDelivery(async () => undefined), "unconfirmed");
});
