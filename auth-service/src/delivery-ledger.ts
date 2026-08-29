export type DeliveryLedgerDatabase = {
  query: (text: string, values?: unknown[]) => Promise<unknown>;
};

export async function communicationAlreadyAccepted(
  db: DeliveryLedgerDatabase,
  deliveryKey: string,
): Promise<boolean> {
  try {
    const result = (await db.query(
      "SELECT 1 FROM communication_delivery_events WHERE delivery_key=$1 LIMIT 1",
      [deliveryKey],
    )) as { rows?: unknown[] };
    return Array.isArray(result.rows) && result.rows.length > 0;
  } catch (error) {
    console.warn(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "WARN",
        service: "auth-service",
        component: "communication-metrics",
        action: "communication.idempotency_check_failed",
        outcome: "failure",
        error_type: error instanceof Error ? error.name : "UnknownError",
      }),
    );
    throw new Error("DELIVERY_IDEMPOTENCY_UNAVAILABLE", { cause: error });
  }
}
