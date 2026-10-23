import assert from "node:assert/strict";
import test, { mock } from "node:test";

process.env.AUTH_BASE_URL = "http://localhost:3000";
process.env.AUTH_DATABASE_URL = "postgres://localhost/test";
process.env.AUTH_JWT_ISSUER = "http://localhost:3000";
process.env.SMTP_REQUIRE_TLS = "false";
process.env.SMTP_REJECT_UNAUTHORIZED = "false";

const {
  mailTransportOptions,
  resendMessagePayload,
  usesendMessagePayload,
  resetMailerForTests,
  sendTemplateMail,
  verifyMailer,
} = await import("../src/mailer.js");
const { config } = await import("../src/config.js");
const { MAIL_LOGO_CID } = await import("../src/templates.js");

test("test SMTP policy can disable TLS while production defaults remain strict", () => {
  const options = mailTransportOptions();
  assert.equal(options.requireTLS, false);
  assert.equal(options.tls.rejectUnauthorized, false);
  assert.equal(options.secure, false);
});

test("SMTP authentication mail composes its OTP and inline logo with the installed Nodemailer", async (t) => {
  const nodemailer = (await import("nodemailer")).default;
  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true });
  const sendMail = t.mock.method(transport, "sendMail");
  t.mock.method(nodemailer, "createTransport", () => transport as never);
  const originalProvider = config.mail.provider;
  config.mail.provider = "smtp";
  resetMailerForTests();
  t.after(() => {
    transport.close();
    config.mail.provider = originalProvider;
    resetMailerForTests();
  });

  await sendTemplateMail("admin-otp", "admin@example.com", { name: "Admin", code: "123456" });

  assert.equal(sendMail.mock.calls.length, 1);
  const result = await sendMail.mock.calls[0].result;
  const message = result.message.toString();
  assert.deepEqual(result.envelope.to, ["admin@example.com"]);
  assert.match(message, /123456/);
  assert.match(message, /^X-Priority: 1/m);
  assert.match(message, /Content-Type: image\/png/);
  assert.match(message, new RegExp(`Content-ID: <${MAIL_LOGO_CID}>`));
  assert.match(message, /Content-Disposition: inline/);
});

test("authentication mail is marked high priority", async () => {
  const sendMail = mock.method(
    (await import("nodemailer")).default,
    "createTransport",
    () =>
      ({
        sendMail: mock.fn(async () => ({ accepted: ["admin@example.com"] })),
      }) as never,
  );

  await sendTemplateMail("admin-otp", "admin@example.com", { name: "Admin", code: "123456" });

  const transport = sendMail.mock.calls[0]?.result as unknown as {
    sendMail: { mock: { calls: Array<{ arguments: Array<Record<string, unknown>> }> } };
  };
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
  const payload = resendMessagePayload(
    "buyer@example.com",
    "OTP",
    "Code: 123456",
    "<p>Code: 123456</p>",
    Buffer.from("official-logo"),
  );

  assert.equal(payload.from, "Alpha Trade Centre <mail@alphatradecentre.com>");
  assert.deepEqual(payload.to, ["buyer@example.com"]);
  assert.deepEqual(payload.headers, { "X-Priority": "1", Importance: "high" });
  assert.deepEqual(payload.attachments, [
    {
      content: Buffer.from("official-logo").toString("base64"),
      filename: "alpha-trade-centre-logo.png",
      content_id: MAIL_LOGO_CID,
    },
  ]);
});

test("provider payloads include a diagnostic JSON attachment", () => {
  const payload = resendMessagePayload(
    "ops@example.com",
    "Feedback",
    "Feedback",
    "<p>Feedback</p>",
    Buffer.from("official-logo"),
    [
      {
        filename: "feedback-42-diagnostics.json",
        contentType: "application/json",
        content: Buffer.from('{"events":[]}'),
      },
    ],
  );

  assert.equal(payload.attachments[1]?.filename, "feedback-42-diagnostics.json");
  assert.equal(payload.attachments[1]?.content_type, "application/json");
  assert.equal(payload.attachments[1]?.content, Buffer.from('{"events":[]}').toString("base64"));
});

test("UseSend payload uses the approved mailbox and Base64 inline logo attachment", () => {
  const payload = usesendMessagePayload(
    "buyer@example.com",
    "OTP",
    "Code: 123456",
    "<p>Code: 123456</p>",
    Buffer.from("official-logo"),
  );

  assert.equal(payload.from, "mail@alphatradecentre.com");
  assert.deepEqual(payload.to, ["buyer@example.com"]);
  assert.equal(payload.attachments[0].content, Buffer.from("official-logo").toString("base64"));
  assert.equal(payload.attachments[0].filename, "alpha-trade-centre-logo.png");
  assert.deepEqual(payload.metadata, {});
});

test("UseSend delivery sends the durable idempotency key", async (t) => {
  const originalProvider = config.mail.provider;
  const originalFallback = config.mail.fallbackProvider;
  const originalKey = config.mail.usesendApiKey;
  config.mail.provider = "usesend";
  config.mail.fallbackProvider = "disabled";
  config.mail.usesendApiKey = "test-usesend-key";
  const originalFetch = globalThis.fetch;
  const fetchMock = mock.fn(
    async () => new Response(JSON.stringify({ id: "email-id" }), { status: 200 }),
  );
  globalThis.fetch = fetchMock;
  t.after(() => {
    globalThis.fetch = originalFetch;
    config.mail.provider = originalProvider;
    config.mail.fallbackProvider = originalFallback;
    config.mail.usesendApiKey = originalKey;
  });

  await sendTemplateMail(
    "order-confirmation",
    "buyer@example.com",
    { orderNumber: "AT-123" },
    { deliveryKey: "email-outbox:usesend-42", correlationId: "corr-mail-42" },
  );
  const request = fetchMock.mock.calls[0]?.arguments[1] as RequestInit;
  assert.equal(
    (request.headers as Record<string, string>)["Authorization"],
    "Bearer test-usesend-key",
  );
  assert.equal(
    (request.headers as Record<string, string>)["Idempotency-Key"],
    "email-outbox:usesend-42",
  );
  const body = JSON.parse(String(request.body));
  assert.equal(body.from, "mail@alphatradecentre.com");
  assert.deepEqual(body.metadata, {
    alphatradeDeliveryKey: "email-outbox:usesend-42",
    alphatradeTemplate: "order-confirmation",
    alphatradeCorrelationId: "corr-mail-42",
  });
});

test("UseSend delivery falls back to Resend", async (t) => {
  const originalProvider = config.mail.provider;
  const originalFallback = config.mail.fallbackProvider;
  const originalUseSendKey = config.mail.usesendApiKey;
  const originalResendKey = config.mail.resendApiKey;
  config.mail.provider = "usesend";
  config.mail.fallbackProvider = "resend";
  config.mail.usesendApiKey = "test-usesend-key";
  config.mail.resendApiKey = "test-resend-key";
  const originalFetch = globalThis.fetch;
  const fetchMock = mock.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    return url.includes("mailserver.quadrate.lk")
      ? new Response(JSON.stringify({ message: "primary unavailable" }), { status: 503 })
      : new Response(JSON.stringify({ id: "resend-id" }), { status: 200 });
  });
  globalThis.fetch = fetchMock;
  t.after(() => {
    globalThis.fetch = originalFetch;
    config.mail.provider = originalProvider;
    config.mail.fallbackProvider = originalFallback;
    config.mail.usesendApiKey = originalUseSendKey;
    config.mail.resendApiKey = originalResendKey;
  });

  await sendTemplateMail(
    "admin-otp",
    "admin@example.com",
    { name: "Admin", code: "123456" },
    { deliveryKey: "email-outbox:fallback-42" },
  );
  assert.equal(fetchMock.mock.calls.length, 2);
  const resendRequest = fetchMock.mock.calls[1]?.arguments[1] as RequestInit;
  assert.equal(
    (resendRequest.headers as Record<string, string>)["Idempotency-Key"],
    "email-outbox:fallback-42",
  );
});

test("UseSend classifies provider rate limits", async (t) => {
  const originalProvider = config.mail.provider;
  const originalFallback = config.mail.fallbackProvider;
  const originalKey = config.mail.usesendApiKey;
  config.mail.provider = "usesend";
  config.mail.fallbackProvider = "disabled";
  config.mail.usesendApiKey = "test-usesend-key";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock.fn(
    async () => new Response(JSON.stringify({ message: "private" }), { status: 429 }),
  );
  t.after(() => {
    globalThis.fetch = originalFetch;
    config.mail.provider = originalProvider;
    config.mail.fallbackProvider = originalFallback;
    config.mail.usesendApiKey = originalKey;
  });

  await assert.rejects(
    sendTemplateMail("admin-otp", "admin@example.com", { name: "Admin", code: "123456" }),
    (error: unknown) => error instanceof Error && error.message === "MAIL_PROVIDER_RATE_LIMITED",
  );
});

test("UseSend fallback failures are reported safely", async (t) => {
  const originalProvider = config.mail.provider;
  const originalFallback = config.mail.fallbackProvider;
  const originalUseSendKey = config.mail.usesendApiKey;
  const originalResendKey = config.mail.resendApiKey;
  config.mail.provider = "usesend";
  config.mail.fallbackProvider = "resend";
  config.mail.usesendApiKey = "test-usesend-key";
  config.mail.resendApiKey = "test-resend-key";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock.fn(
    async () => new Response(JSON.stringify({ message: "private" }), { status: 503 }),
  );
  t.after(() => {
    globalThis.fetch = originalFetch;
    config.mail.provider = originalProvider;
    config.mail.fallbackProvider = originalFallback;
    config.mail.usesendApiKey = originalUseSendKey;
    config.mail.resendApiKey = originalResendKey;
  });

  await assert.rejects(
    sendTemplateMail("admin-otp", "admin@example.com", { name: "Admin", code: "123456" }),
    (error: unknown) => error instanceof Error && error.message === "MAIL_DELIVERY_UNAVAILABLE",
  );
});

test("UseSend can fall back to SMTP", async (t) => {
  const originalProvider = config.mail.provider;
  const originalFallback = config.mail.fallbackProvider;
  const originalKey = config.mail.usesendApiKey;
  config.mail.provider = "usesend";
  config.mail.fallbackProvider = "smtp";
  config.mail.usesendApiKey = "test-usesend-key";
  resetMailerForTests();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock.fn(
    async () => new Response(JSON.stringify({ message: "private" }), { status: 503 }),
  );
  const smtpSend = mock.fn(async () => ({ accepted: ["admin@example.com"] }));
  const createTransport = mock.method(
    (await import("nodemailer")).default,
    "createTransport",
    () => ({ sendMail: smtpSend }) as never,
  );
  t.after(() => {
    globalThis.fetch = originalFetch;
    createTransport.mock.restore();
    config.mail.provider = originalProvider;
    config.mail.fallbackProvider = originalFallback;
    config.mail.usesendApiKey = originalKey;
    resetMailerForTests();
  });

  await sendTemplateMail("admin-otp", "admin@example.com", { name: "Admin", code: "123456" });
  assert.equal(smtpSend.mock.calls.length, 1);
});

test("UseSend reports SMTP fallback failure safely", async (t) => {
  const originalProvider = config.mail.provider;
  const originalFallback = config.mail.fallbackProvider;
  const originalKey = config.mail.usesendApiKey;
  config.mail.provider = "usesend";
  config.mail.fallbackProvider = "smtp";
  config.mail.usesendApiKey = "test-usesend-key";
  resetMailerForTests();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock.fn(
    async () => new Response(JSON.stringify({ message: "private" }), { status: 503 }),
  );
  const createTransport = mock.method(
    (await import("nodemailer")).default,
    "createTransport",
    () =>
      ({
        sendMail: mock.fn(async () => {
          throw new Error("smtp unavailable");
        }),
      }) as never,
  );
  t.after(() => {
    globalThis.fetch = originalFetch;
    createTransport.mock.restore();
    config.mail.provider = originalProvider;
    config.mail.fallbackProvider = originalFallback;
    config.mail.usesendApiKey = originalKey;
    resetMailerForTests();
  });

  await assert.rejects(
    sendTemplateMail("admin-otp", "admin@example.com", { name: "Admin", code: "123456" }),
    (error: unknown) => error instanceof Error && error.message === "MAIL_DELIVERY_UNAVAILABLE",
  );
});

test("UseSend disabled fallback preserves the primary error", async (t) => {
  const originalProvider = config.mail.provider;
  const originalFallback = config.mail.fallbackProvider;
  const originalKey = config.mail.usesendApiKey;
  config.mail.provider = "usesend";
  config.mail.fallbackProvider = "disabled";
  config.mail.usesendApiKey = "test-usesend-key";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mock.fn(
    async () => new Response(JSON.stringify({ message: "private" }), { status: 400 }),
  );
  t.after(() => {
    globalThis.fetch = originalFetch;
    config.mail.provider = originalProvider;
    config.mail.fallbackProvider = originalFallback;
    config.mail.usesendApiKey = originalKey;
  });

  await assert.rejects(
    sendTemplateMail("admin-otp", "admin@example.com", { name: "Admin", code: "123456" }),
    (error: unknown) => error instanceof Error && error.message === "MAIL_DELIVERY_REJECTED",
  );
});

test("verifyMailer validates UseSend without sending mail", async (t) => {
  const originalProvider = config.mail.provider;
  const originalKey = config.mail.usesendApiKey;
  const originalFrom = config.mail.usesendFrom;
  config.mail.provider = "usesend";
  config.mail.usesendApiKey = "test-usesend-key";
  config.mail.usesendFrom = "invalid-mailbox";
  t.after(() => {
    config.mail.provider = originalProvider;
    config.mail.usesendApiKey = originalKey;
    config.mail.usesendFrom = originalFrom;
  });

  await assert.rejects(verifyMailer(), /USESEND_FROM must be a valid mailbox/);
  config.mail.usesendFrom = "mail@alphatradecentre.com";
  await verifyMailer();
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
  const fetchMock = mock.fn(
    async () => new Response(JSON.stringify({ message: "temporary outage" }), { status: 503 }),
  );
  globalThis.fetch = fetchMock;
  const smtpSend = mock.fn(async () => ({ accepted: ["admin@example.com"] }));
  const createTransport = mock.method(
    (await import("nodemailer")).default,
    "createTransport",
    () =>
      ({
        sendMail: smtpSend,
      }) as never,
  );
  t.after(() => {
    globalThis.fetch = originalFetch;
    createTransport.mock.restore();
    config.mail.provider = originalProvider;
    config.mail.fallbackProvider = originalFallback;
    config.mail.resendApiKey = originalKey;
    resetMailerForTests();
  });

  await sendTemplateMail("admin-otp", "admin@example.com", { name: "Admin", code: "123456" });
  assert.equal(fetchMock.mock.calls.length, 1);
  assert.equal(smtpSend.mock.calls.length, 1);
  assert.equal(smtpSend.mock.calls[0]?.arguments[0].to, "admin@example.com");
});

test("Resend receives the durable outbox idempotency key", async (t) => {
  const originalProvider = config.mail.provider;
  const originalKey = config.mail.resendApiKey;
  config.mail.provider = "resend";
  config.mail.resendApiKey = "test-resend-key";
  const originalFetch = globalThis.fetch;
  const fetchMock = mock.fn(
    async () => new Response(JSON.stringify({ id: "email-id" }), { status: 200 }),
  );
  globalThis.fetch = fetchMock;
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

  const request = fetchMock.mock.calls[0]?.arguments[1] as RequestInit;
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
  globalThis.fetch = mock.fn(
    async () =>
      new Response(JSON.stringify({ message: "provider detail must stay private" }), {
        status: 429,
      }),
  );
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
