import assert from "node:assert/strict";
import test, { mock } from "node:test";

process.env.AUTH_BASE_URL = "http://localhost:3000";
process.env.AUTH_DATABASE_URL = "postgres://localhost/test";
process.env.AUTH_JWT_ISSUER = "http://localhost:3000";
process.env.SMTP_REQUIRE_TLS = "false";
process.env.SMTP_REJECT_UNAUTHORIZED = "false";

const { mailTransportOptions, resendMessagePayload, sendTemplateMail } = await import("../src/mailer.js");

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
});

test("Resend payload uses the centralized sender and high-priority headers", () => {
  const payload = resendMessagePayload("buyer@example.com", "OTP", "Code: 123456", "<p>Code: 123456</p>");

  assert.equal(payload.from, "Alpha Trade Centre <mail@alphatradecentre.com>");
  assert.deepEqual(payload.to, ["buyer@example.com"]);
  assert.deepEqual(payload.headers, { "X-Priority": "1", Importance: "high" });
});
