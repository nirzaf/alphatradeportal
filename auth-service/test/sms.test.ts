import assert from "node:assert/strict";
import test from "node:test";

process.env.AUTH_BASE_URL = "http://localhost:3000";
process.env.AUTH_DATABASE_URL = "postgres://localhost/test";
process.env.AUTH_JWT_ISSUER = "http://localhost:3000";

const { SmsUnavailableError, TextLkSmsGateway } = await import("../src/sms.js");

test("Text.lk sends an OTP through the OAuth endpoint without exposing the token in the URL", async () => {
  let requestUrl = "";
  let requestInit: RequestInit | undefined;
  const diagnostics: string[] = [];
  const logger = {
    info(...values: unknown[]) {
      diagnostics.push(JSON.stringify(values));
    },
    warn(...values: unknown[]) {
      diagnostics.push(JSON.stringify(values));
    },
  };
  const gateway = new TextLkSmsGateway(
    "secret-token",
    "AlphaTrade",
    "https://app.text.lk/api/v3/",
    5_000,
    async (input, init) => {
      requestUrl = String(input);
      requestInit = init;
      return new Response(JSON.stringify({ status: true, message: "SMS queued successfully" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
    logger,
  );

  await gateway.sendOtp("+94771234567", "123456", "phone-verification");

  assert.equal(requestUrl, "https://app.text.lk/api/v3/sms/send");
  assert.equal(requestUrl.includes("secret-token"), false);
  assert.equal(requestInit?.method, "POST");
  assert.equal(
    (requestInit?.headers as Record<string, string>).Authorization,
    "Bearer secret-token",
  );
  assert.deepEqual(JSON.parse(String(requestInit?.body)), {
    recipient: "94771234567",
    sender_id: "AlphaTrade",
    type: "plain",
    message:
      "ALPHA TRADE CENTRE verification code: 123456. Expires in 5 minutes. Do not share this code.",
  });
  const renderedDiagnostics = diagnostics.join(" ");
  assert.match(renderedDiagnostics, /SMS delivery accepted/);
  assert.match(renderedDiagnostics, /\+9477\*\*\*\*67/);
  assert.equal(renderedDiagnostics.includes("secret-token"), false);
  assert.equal(renderedDiagnostics.includes("123456"), false);
  assert.equal(renderedDiagnostics.includes("+94771234567"), false);
});

test("Text.lk gateway rejects provider-level failures even when HTTP succeeds", async () => {
  const diagnostics: string[] = [];
  const gateway = new TextLkSmsGateway(
    "secret-token",
    "AlphaTrade",
    "https://app.text.lk/api/v3/",
    5_000,
    async () =>
      new Response(JSON.stringify({ status: "error", message: "Rejected" }), { status: 200 }),
    {
      info() {},
      warn(value: string) {
        diagnostics.push(value);
      },
    },
  );

  await assert.rejects(
    gateway.sendOtp("+94771234567", "123456", "phone-verification"),
    SmsUnavailableError,
  );
  assert.match(diagnostics.join(" "), /SMS delivery rejected/);
  assert.match(diagnostics.join(" "), /"providerStatus":"error"/);
});

test("Text.lk gateway rejects malformed successful responses", async () => {
  const gateway = new TextLkSmsGateway(
    "secret-token",
    "AlphaTrade",
    "https://app.text.lk/api/v3/",
    5_000,
    async () => new Response("not-json", { status: 200 }),
    { info() {}, warn() {} },
  );

  await assert.rejects(
    gateway.sendOtp("+94771234567", "123456", "phone-verification"),
    SmsUnavailableError,
  );
});

test("Text.lk gateway converts transport failures into a safe availability error", async () => {
  const gateway = new TextLkSmsGateway(
    "secret-token",
    "AlphaTrade",
    "https://app.text.lk/api/v3/",
    5_000,
    async () => {
      throw new Error("network contains provider details");
    },
    { info() {}, warn() {} },
  );

  await assert.rejects(
    gateway.sendOtp("+94771234567", "123456", "password-reset"),
    (error: unknown) => error instanceof SmsUnavailableError && error.message === "SMS_UNAVAILABLE",
  );
});

test("Text.lk gateway constructor rejects sender IDs with spaces or invalid formats", () => {
  assert.throws(
    () => new TextLkSmsGateway("secret-token", "Alpha Trade", "https://app.text.lk/api/v3/"),
    /TEXTLK_SENDER_ID must be an approved sender ID/,
  );
  assert.throws(
    () => new TextLkSmsGateway("secret-token", "AB", "https://app.text.lk/api/v3/"),
    /TEXTLK_SENDER_ID must be an approved sender ID/,
  );
  assert.throws(
    () => new TextLkSmsGateway("secret-token", "TOOLONGSENDERID123", "https://app.text.lk/api/v3/"),
    /TEXTLK_SENDER_ID must be an approved sender ID/,
  );
});

test("Text.lk gateway sendMessage sends transactional message payload", async () => {
  let requestInit: RequestInit | undefined;
  const gateway = new TextLkSmsGateway(
    "secret-token",
    "AlphaTrade",
    "https://app.text.lk/api/v3/",
    5_000,
    async (_input, init) => {
      requestInit = init;
      return new Response(JSON.stringify({ status: true, message: "SMS queued successfully" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
    { info() {}, warn() {} },
  );

  const customMessage =
    "Alpha Trade: Your order #AT-1234 is approved! Download invoice: https://alphatrade.lk/invoices/xyz";
  await gateway.sendMessage("+94771234567", customMessage, "order-approval");

  assert.deepEqual(JSON.parse(String(requestInit?.body)), {
    recipient: "94771234567",
    sender_id: "AlphaTrade",
    type: "plain",
    message: customMessage,
  });
});
