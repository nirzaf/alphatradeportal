import assert from "node:assert/strict";
import test from "node:test";

process.env.AUTH_BASE_URL = "http://localhost:3000";
process.env.AUTH_DATABASE_URL = "postgres://localhost/test";
process.env.AUTH_JWT_ISSUER = "http://localhost:3000";

const { SmsUnavailableError, TextLkSmsGateway } = await import("../src/sms.js");

test("Text.lk sends an OTP through the OAuth endpoint without exposing the token in the URL", async () => {
  let requestUrl = "";
  let requestInit: RequestInit | undefined;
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
  );

  await gateway.sendOtp("+94771234567", "123456", "phone-verification");

  assert.equal(requestUrl, "https://app.text.lk/api/v3/sms/send");
  assert.equal(requestUrl.includes("secret-token"), false);
  assert.equal(requestInit?.method, "POST");
  assert.equal((requestInit?.headers as Record<string, string>).Authorization, "Bearer secret-token");
  assert.deepEqual(JSON.parse(String(requestInit?.body)), {
    recipient: "94771234567",
    sender_id: "AlphaTrade",
    type: "plain",
    message: "ALPHA TRADE CENTRE verification code: 123456. Expires in 5 minutes. Do not share this code.",
  });
});

test("Text.lk gateway rejects provider-level failures even when HTTP succeeds", async () => {
  const gateway = new TextLkSmsGateway(
    "secret-token",
    "AlphaTrade",
    "https://app.text.lk/api/v3/",
    5_000,
    async () => new Response(JSON.stringify({ status: "error", message: "Rejected" }), { status: 200 }),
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
    async () => { throw new Error("network contains provider details"); },
  );

  await assert.rejects(
    gateway.sendOtp("+94771234567", "123456", "password-reset"),
    (error: unknown) => error instanceof SmsUnavailableError && error.message === "SMS_UNAVAILABLE",
  );
});
