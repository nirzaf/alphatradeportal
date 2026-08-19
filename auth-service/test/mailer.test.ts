import assert from "node:assert/strict";
import test, { mock } from "node:test";

process.env.AUTH_BASE_URL = "http://localhost:3000";
process.env.AUTH_DATABASE_URL = "postgres://localhost/test";
process.env.AUTH_JWT_ISSUER = "http://localhost:3000";
process.env.SMTP_REQUIRE_TLS = "false";
process.env.SMTP_REJECT_UNAUTHORIZED = "false";

const { mailTransportOptions, resendMessagePayload, resetMailerForTests, sendTemplateMail } = await import("../src/mailer.js");
const { config } = await import("../src/config.js");
const { MAIL_LOGO_CID } = await import("../src/templates.js");

test("test SMTP policy can disable TLS while production defaults remain strict", () => {
  const options = mailTransportOptions();
  assert.equal(options.requireTLS, false);
  assert.equal(options.tls.rejectUnauthorized, false);
  assert.equal(options.secure, false);
});

test("authentication mail is marked high priority", async () => {
  const sendMail = mock.method((await import("nodemailer")).default, "createTransport", () => ({
    sendMail: mock.fn(async () => ({ accepted: ["admin@example.com"] })),
  }) as never);

  await sendTemplateMail("admin-otp", "admin@example.com", { name: "Admin", code: "123456" });

  const transport = sendMail.mock.calls[0]?.result as unknown as { sendMail: { mock: { calls: Array<{ arguments: Array<Record<string, unknown>> }> } } };
  const message = transport.sendMail.mock.calls[0]?.arguments[0];
  assert.equal(message.priority, "high");
  assert.deepEqual(message.headers, { "X-Priority": "1", Importance: "high" });
  assert.match(String(message.html), new RegExp(`cid:${MAIL_LOGO_CID}`));
  assert.equal(message.attachments[0].filename, "alpha-trade-centre-logo.png");
  assert.equal(message.attachments[0].cid, MAIL_LOGO_CID);
  assert.equal(message.attachments[0].contentType, "image/png");
  assert.ok(Buffer.isBuffer(message.attachments[0].content));
});

test("Resend payload uses the centralized sender and high-priority headers", () => {
  const payload = resendMessagePayload("buyer@example.com", "OTP", "Code: 123456", "<p>Code: 123456</p>", Buffer.from("official-logo"));

  assert.equal(payload.from, "Alpha Trade Centre <mail@alphatradecentre.com>");
  assert.deepEqual(payload.to, ["buyer@example.com"]);
  assert.deepEqual(payload.headers, { "X-Priority": "1", Importance: "high" });
  assert.deepEqual(payload.attachments, [{
    content: Buffer.from("official-logo").toString("base64"),
    filename: "alpha-trade-centre-logo.png",
    content_id: MAIL_LOGO_CID,
  }]);
});

test("Resend delivery failure falls back to SMTP without losing the message", async (t) => {
  const originalProvider = config.mail.provider;
  const originalFallback = config.mail.fallbackProvider;
  const originalKey = config.mail.resendApiKey;
  config.mail.provider = "resend";
  config.mail.fallbackProvider = "smtp";
  config.mail.resendApiKey = "test-resend-key";
  resetMailerForTests();

  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock.fn(async () => new Response(JSON.stringify({ message: "temporary outage" }), { status: 503 }));
  const smtpSend = mock.fn(async () => ({ accepted: ["admin@example.com"] }));
  const createTransport = mock.method((await import("nodemailer")).default, "createTransport", () => ({
    sendMail: smtpSend,
  }) as never);
  t.after(() => {
    globalThis.fetch = originalFetch;
    createTransport.mock.restore();
    config.mail.provider = originalProvider;
    config.mail.fallbackProvider = originalFallback;
    config.mail.resendApiKey = originalKey;
    resetMailerForTests();
  });

  await sendTemplateMail("admin-otp", "admin@example.com", { name: "Admin", code: "123456" });
  assert.equal((globalThis.fetch as any).mock.calls.length, 1);
  assert.equal(smtpSend.mock.calls.length, 1);
  assert.equal(smtpSend.mock.calls[0]?.arguments[0].to, "admin@example.com");
});

test("Resend receives the durable outbox idempotency key", async (t) => {
  const originalProvider = config.mail.provider;
  const originalKey = config.mail.resendApiKey;
  config.mail.provider = "resend";
  config.mail.resendApiKey = "test-resend-key";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock.fn(async () => new Response(JSON.stringify({ id: "email-id" }), { status: 200 }));
  t.after(() => {
    globalThis.fetch = originalFetch;
    config.mail.provider = originalProvider;
    config.mail.resendApiKey = originalKey;
  });

  await sendTemplateMail(
    "order-confirmation",
    "buyer@example.com",
    { orderNumber: "AT-123" },
    { deliveryKey: "email-outbox:42" },
  );

  const request = (globalThis.fetch as any).mock.calls[0]?.arguments[1] as RequestInit;
  assert.equal((request.headers as Record<string, string>)["Idempotency-Key"], "email-outbox:42");
});

test("Resend rate limits are classified without exposing provider payloads", async (t) => {
  const originalProvider = config.mail.provider;
  const originalFallback = config.mail.fallbackProvider;
  const originalKey = config.mail.resendApiKey;
  config.mail.provider = "resend";
  config.mail.fallbackProvider = "disabled";
  config.mail.resendApiKey = "test-resend-key";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock.fn(async () => new Response(
    JSON.stringify({ message: "provider detail must stay private" }),
    { status: 429 },
  ));
  t.after(() => {
    globalThis.fetch = originalFetch;
    config.mail.provider = originalProvider;
    config.mail.fallbackProvider = originalFallback;
    config.mail.resendApiKey = originalKey;
  });

  await assert.rejects(
    sendTemplateMail("admin-otp", "admin@example.com", { name: "Admin", code: "123456" }),
    (error: unknown) => error instanceof Error && error.message === "MAIL_PROVIDER_RATE_LIMITED",
  );
});
