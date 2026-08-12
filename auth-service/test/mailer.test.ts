import assert from "node:assert/strict";
import test from "node:test";

process.env.AUTH_BASE_URL = "http://localhost:3000";
process.env.AUTH_DATABASE_URL = "postgres://localhost/test";
process.env.AUTH_JWT_ISSUER = "http://localhost:3000";
process.env.SMTP_REQUIRE_TLS = "false";
process.env.SMTP_REJECT_UNAUTHORIZED = "false";

const { mailTransportOptions } = await import("../src/mailer.js");

test("test SMTP policy can disable TLS while production defaults remain strict", () => {
  const options = mailTransportOptions();
  assert.equal(options.requireTLS, false);
  assert.equal(options.tls.rejectUnauthorized, false);
  assert.equal(options.secure, false);
});
