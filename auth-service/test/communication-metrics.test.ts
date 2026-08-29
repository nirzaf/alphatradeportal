import assert from "node:assert/strict";
import test from "node:test";
import type { SmsPurpose } from "../src/sms.js";

process.env.AUTH_BASE_URL = "http://localhost:3000";
process.env.AUTH_DATABASE_URL = "postgres://localhost/test";
process.env.AUTH_JWT_ISSUER = "http://localhost:3000";

const { createTrackedMailSender, createTrackedSmsGateway, recordCommunicationEvent } =
  await import("../src/communication-metrics.js");
const { communicationAlreadyAccepted } = await import("../src/delivery-ledger.js");

test("delivery replay checks fail closed when their ledger is unavailable", async () => {
  await assert.rejects(
    () =>
      communicationAlreadyAccepted(
        {
          query: async () => {
            throw new Error("db down");
          },
        },
        "email-outbox:42",
      ),
    /DELIVERY_IDEMPOTENCY_UNAVAILABLE/,
  );
});

test("delivery replay checks identify an already accepted key", async () => {
  const accepted = await communicationAlreadyAccepted(
    {
      query: async () => ({ rows: [{ present: 1 }] }),
    },
    "email-outbox:42",
  );
  assert.equal(accepted, true);
});

type DatabasePool = {
  query: (text: string, values?: unknown[]) => Promise<unknown>;
};
type SmsGateway = {
  readonly available: boolean;
  sendOtp(phoneNumber: string, code: string, purpose: SmsPurpose): Promise<void>;
  sendMessage(phoneNumber: string, message: string, purpose?: string): Promise<void>;
};

test("records communication events in database", async () => {
  const queries: Array<{ text: string; values?: unknown[] }> = [];
  const db: DatabasePool = {
    async query(text, values) {
      queries.push({ text, values });
      return { rowCount: 1 };
    },
  };

  await recordCommunicationEvent(db, "email", { template: "test-template", provider: "resend" });
  await recordCommunicationEvent(db, "sms", { purpose: "test-purpose", provider: "textlk" });

  assert.equal(queries.length, 2);
  assert.equal(queries[0].values?.[1], "email");
  assert.equal(queries[0].values?.[5], "test-template");
  assert.equal(queries[1].values?.[1], "sms");
  assert.equal(queries[1].values?.[4], "test-purpose");
});

test("does not throw if metric database persistence fails", async () => {
  const db: DatabasePool = {
    async query() {
      throw new Error("DB_WRITE_FAILED");
    },
  };

  await assert.doesNotReject(async () => {
    await recordCommunicationEvent(db, "email", { template: "test" });
  });
});

test("uses the same delivery key for backend retries and stores only safe metadata", async () => {
  const queries: Array<{ text: string; values?: unknown[] }> = [];
  const db: DatabasePool = {
    async query(text, values) {
      queries.push({ text, values });
      return { rowCount: 1 };
    },
  };

  await recordCommunicationEvent(
    db,
    "email",
    { template: "order-confirmation", provider: "resend" },
    { deliveryKey: "email-outbox:42", source: "backend", correlationId: "corr-a1b2c3d4" },
  );
  await recordCommunicationEvent(
    db,
    "email",
    { template: "order-confirmation", provider: "resend" },
    { deliveryKey: "email-outbox:42", source: "backend", correlationId: "corr-a1b2c3d4" },
  );

  assert.equal(queries[0].values?.[0], "email-outbox:42");
  assert.equal(queries[0].values?.[3], "backend");
  assert.equal(queries[0].values?.[6], "corr-a1b2c3d4");
  assert.equal(queries[0].text.includes("ON CONFLICT (delivery_key) DO NOTHING"), true);
  assert.equal(String(queries[0].values).includes("@"), false);
  assert.equal(String(queries[0].values).includes("order-confirmation"), true);
});

test("records email sent metric only when email delivery succeeds", async () => {
  const queries: Array<{ text: string; values?: unknown[] }> = [];
  const db: DatabasePool = {
    async query(text, values) {
      queries.push({ text, values });
      return { rowCount: 1 };
    },
  };

  const mockSendMail: Parameters<typeof createTrackedMailSender>[0] = async (
    _template,
    _to,
    data,
  ) => {
    if (data.code === "fail") throw new Error("MAIL_FAILED");
  };

  const trackedMail = createTrackedMailSender(mockSendMail, db);

  await trackedMail("buyer-verification-otp", "test@example.com", { code: "123456" });
  assert.equal(queries.length, 1);
  assert.equal(queries[0].values?.[1], "email");
  assert.equal(queries[0].values?.[5], "buyer-verification-otp");

  await assert.rejects(async () => {
    await trackedMail("buyer-verification-otp", "test@example.com", { code: "fail" });
  }, /MAIL_FAILED/);
  assert.equal(queries.length, 1);
});

test("provider success is not retried when communication ledger persistence fails", async () => {
  let providerCalls = 0;
  const db: DatabasePool = {
    async query() {
      throw new Error("LEDGER_WRITE_FAILED");
    },
  };
  const trackedMail = createTrackedMailSender(async () => {
    providerCalls += 1;
  }, db);

  await assert.doesNotReject(() => trackedMail("order-confirmation", "buyer@example.com", {}));
  assert.equal(providerCalls, 1);
});

test("records SMS sent metric only when SMS delivery succeeds and prevents double counting for OTP", async () => {
  const queries: Array<{ text: string; values?: unknown[] }> = [];
  const db: DatabasePool = {
    async query(text, values) {
      queries.push({ text, values });
      return { rowCount: 1 };
    },
  };

  class MockGateway implements SmsGateway {
    available = true;
    async sendOtp(phoneNumber: string, _code: string, purpose: SmsPurpose): Promise<void> {
      // Simulates provider gateways that call sendMessage internally
      await this.sendMessage(phoneNumber, "OTP message", purpose);
    }
    async sendMessage(_phoneNumber: string, _message: string, _purpose?: string): Promise<void> {
      return;
    }
  }

  const trackedSms = createTrackedSmsGateway(new MockGateway(), db);

  await trackedSms.sendOtp("+94771234567", "654321", "phone-verification");
  // Crucial check: sendOtp internal call to sendMessage must record exactly ONE SMS event, not two
  assert.equal(queries.length, 1);
  assert.equal(queries[0].values?.[1], "sms");
  assert.equal(queries[0].values?.[4], "phone-verification");

  await trackedSms.sendMessage("+94771234567", "Order shipped", "order-notification");
  assert.equal(queries.length, 2);
  assert.equal(queries[1].values?.[1], "sms");
  assert.equal(queries[1].values?.[4], "order-notification");
});
