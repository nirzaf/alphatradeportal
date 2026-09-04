import assert from "node:assert/strict";
import test from "node:test";

test("production mail configuration rejects invalid providers and missing credentials", async () => {
  const saved = { ...process.env };
  process.env.ENVIRONMENT = "production";
  process.env.AUTH_BASE_URL = "https://api.example.com";
  process.env.AUTH_DATABASE_URL = "postgres://localhost/test";
  process.env.AUTH_JWT_ISSUER = "https://api.example.com";
  process.env.BETTER_AUTH_SECRET = "production-secret";
  process.env.INTERNAL_MAIL_TOKEN = "mail-token";
  process.env.INTERNAL_AUTH_ADMIN_TOKEN = "admin-token";
  process.env.MAIL_PROVIDER = "usesend";
  process.env.MAIL_FALLBACK_PROVIDER = "disabled";
  delete process.env.USESEND_API_KEY;
  delete process.env.RESEND_API_KEY;

  try {
    const { config, assertProductionSecrets } =
      await import("../src/config.js?production-coverage");
    assert.throws(assertProductionSecrets, /USESEND_API_KEY is required/);
    config.mail.usesendApiKey = "test-usesend-key";
    config.mail.usesendFrom = "invalid-mailbox";
    assert.throws(assertProductionSecrets, /USESEND_FROM must be a valid mailbox/);
    config.mail.usesendFrom = "mail@alphatradecentre.com";
    config.mail.provider = "invalid";
    assert.throws(assertProductionSecrets, /MAIL_PROVIDER must be smtp, resend, or usesend/);
    config.mail.provider = "usesend";
    config.mail.fallbackProvider = "invalid";
    assert.throws(
      assertProductionSecrets,
      /MAIL_FALLBACK_PROVIDER must be disabled, smtp, or resend/,
    );
    config.mail.fallbackProvider = "resend";
    assert.throws(
      assertProductionSecrets,
      /RESEND_API_KEY is required when MAIL_FALLBACK_PROVIDER=resend/,
    );
    config.mail.resendApiKey = "test-resend-key";
    config.mail.usesendApiBaseUrl = "not-a-url";
    assert.throws(assertProductionSecrets, /USESEND_API_BASE_URL must be a valid URL/);
    config.mail.usesendApiBaseUrl = "http://mail.example.com/api/v1";
    assert.throws(assertProductionSecrets, /USESEND_API_BASE_URL must use HTTPS/);
    config.mail.usesendApiBaseUrl = "https://mail.example.com/api/v1";
    config.superAdminOtpEmail = "invalid-mailbox";
    assert.throws(assertProductionSecrets, /SUPER_ADMIN_OTP_EMAIL must be a valid email address/);
    config.superAdminOtpEmail = "superadmin@example.com";
    assert.doesNotThrow(assertProductionSecrets);
  } finally {
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});
