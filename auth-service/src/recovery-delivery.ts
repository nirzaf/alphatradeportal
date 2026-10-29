/** Better Auth intentionally masks recovery delivery errors from public callers.
 * Internal sponsored actions need an honest receipt without changing that public
 * anti-enumeration contract. Store only an outcome, never recipients or tokens.
 */
import { AsyncLocalStorage } from "node:async_hooks";

type DeliveryOutcome = "unconfirmed" | "accepted" | "failed";
const receipt = new AsyncLocalStorage<{ outcome: DeliveryOutcome }>();

export async function recordRecoveryDelivery(operation: () => Promise<void>): Promise<void> {
  const active = receipt.getStore();
  try {
    await operation();
    if (active) active.outcome = "accepted";
  } catch (error) {
    if (active) active.outcome = "failed";
    throw error;
  }
}

export async function observeRecoveryDelivery(operation: () => Promise<unknown>) {
  const state: { outcome: DeliveryOutcome } = { outcome: "unconfirmed" };
  return receipt.run(state, async () => {
    await operation();
    return state.outcome;
  });
}
