import { loadEnvFile } from "node:process";

function hasErrorCode(cause: unknown, expectedCode: string): boolean {
  return typeof cause === "object" && cause !== null && Reflect.get(cause, "code") === expectedCode;
}

function loadOptionalEnvFile(path = ".env"): void {
  try {
    loadEnvFile(path);
  } catch (cause) {
    if (hasErrorCode(cause, "ENOENT")) return;
    throw cause;
  }
}

loadOptionalEnvFile();

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function booleanValue(name: string, fallback: boolean): boolean {
  const value = process.env[name]?.trim().toLowerCase();
  if (value === undefined || value === "") return fallback;
  return value === "true" || value === "1" || value === "yes";
}

const environment = (process.env.ENVIRONMENT ?? "development").trim().toLowerCase();
const production = environment === "production" || environment === "prod";
const otpTraceRequested = booleanValue("OTP_TRACE_ENABLED", false);
const authRateLimitRequested = booleanValue("AUTH_RATE_LIMIT_ENABLED", true);
const authBaseUrl = required("AUTH_BASE_URL");
const authUrl = new URL(authBaseUrl);
const derivedBaseDomain = authUrl.hostname.replace(/^api\./, "");
const configuredBaseDomain = process.env.BASE_DOMAIN?.trim() || derivedBaseDomain;
const defaultPortalProtocol = authUrl.protocol;
const superAdminOtpEmail =
  process.env.SUPER_ADMIN_OTP_EMAIL?.trim().toLowerCase() || "superadmin@example.com";

export const config = {
  environment,
  appVersion: process.env.APP_VERSION?.trim() || "1.0.0",
  releaseSha: process.env.RELEASE_SHA?.trim() || "unknown",
  deployedAt: process.env.DEPLOYED_AT?.trim() || "unknown",
  port: Number(process.env.AUTH_PORT ?? 3000),
  databaseUrl: required("AUTH_DATABASE_URL"),
  databasePoolMax: Number(process.env.AUTH_DATABASE_POOL_MAX ?? 10),
  databaseConnectionTimeoutMs: Number(process.env.AUTH_DATABASE_CONNECTION_TIMEOUT_MS ?? 10_000),
  databaseIdleTimeoutMs: Number(process.env.AUTH_DATABASE_IDLE_TIMEOUT_MS ?? 30_000),
  databaseQueryTimeoutMs: Number(process.env.AUTH_DATABASE_QUERY_TIMEOUT_MS ?? 30_000),
  secret: production
    ? required("BETTER_AUTH_SECRET")
    : (process.env.BETTER_AUTH_SECRET ?? "local-only-change-me"),
  baseUrl: authBaseUrl,
  baseDomain: configuredBaseDomain,
  buyerBaseUrl:
    process.env.BUYER_BASE_URL?.trim() || `${defaultPortalProtocol}//${derivedBaseDomain}`,
  adminBaseUrl:
    process.env.ADMIN_BASE_URL?.trim() || `${defaultPortalProtocol}//admin.${derivedBaseDomain}`,
  superAdminBaseUrl:
    process.env.SUPER_ADMIN_BASE_URL?.trim() ||
    `${defaultPortalProtocol}//superadmin.${derivedBaseDomain}`,
  superAdminOtpEmail,
  jwtIssuer: required("AUTH_JWT_ISSUER"),
  jwtAudience: process.env.AUTH_JWT_AUDIENCE ?? "alpha-trade-fastapi",
  internalMailToken: production
    ? required("INTERNAL_MAIL_TOKEN")
    : (process.env.INTERNAL_MAIL_TOKEN ?? "local-mail-token"),
  internalAuthAdminToken: production
    ? required("INTERNAL_AUTH_ADMIN_TOKEN")
    : (process.env.INTERNAL_AUTH_ADMIN_TOKEN ?? "local-auth-admin-token"),
  sms: {
    provider: (process.env.SMS_PROVIDER ?? (production ? "disabled" : "console"))
      .trim()
      .toLowerCase(),
    textLkApiBaseUrl: process.env.TEXTLK_API_BASE_URL?.trim() || "https://app.text.lk/api/v3/",
    textLkApiToken: process.env.TEXTLK_API_TOKEN?.trim() || "",
    textLkSenderId: process.env.TEXTLK_SENDER_ID?.trim() || "",
    requestTimeoutMs: Number(process.env.SMS_REQUEST_TIMEOUT_MS ?? 10_000),
  },
  trustedProxies: (process.env.AUTH_TRUSTED_PROXIES ?? "127.0.0.1/32,::1/128,172.16.0.0/12")
    .split(",")
    .map((proxy) => proxy.trim())
    .filter(Boolean),
  otpTraceLogPath: process.env.OTP_TRACE_LOG_PATH?.trim(),
  smtp: {
    host: process.env.SMTP_HOST ?? "smtp.office365.com",
    port: Number(process.env.SMTP_PORT ?? 587),
    user: process.env.SMTP_USERNAME ?? "mail@alphatradecentre.com",
    password: process.env.SMTP_PASSWORD ?? "",
    from: process.env.SMTP_FROM ?? "mail@alphatradecentre.com",
    displayName: process.env.SMTP_DISPLAY_NAME ?? "Alpha Trade Centre",
    requireTls: booleanValue("SMTP_REQUIRE_TLS", true),
    rejectUnauthorized: booleanValue("SMTP_REJECT_UNAUTHORIZED", true),
  },
  mail: {
    provider: (process.env.MAIL_PROVIDER ?? "smtp").trim().toLowerCase(),
    fallbackProvider: (process.env.MAIL_FALLBACK_PROVIDER ?? "smtp").trim().toLowerCase(),
    resendApiKey: process.env.RESEND_API_KEY?.trim() || "",
    resendApiBaseUrl: process.env.RESEND_API_BASE_URL?.trim() || "https://api.resend.com",
    usesendApiKey: process.env.USESEND_API_KEY?.trim() || "",
    usesendApiBaseUrl:
      process.env.USESEND_API_BASE_URL?.trim() || "https://mailserver.quadrate.lk/api/v1",
    usesendFrom:
      process.env.USESEND_FROM?.trim() ||
      process.env.SMTP_FROM?.trim() ||
      "mail@alphatradecentre.com",
    requestTimeoutMs: Number(process.env.MAIL_REQUEST_TIMEOUT_MS ?? 10_000),
  },
  trustedOrigins: (process.env.AUTH_TRUSTED_ORIGINS ?? process.env.AUTH_BASE_URL ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
  secureCookies: production,
  otpTraceEnabled: otpTraceRequested && !production,
  authRateLimitEnabled: production ? true : authRateLimitRequested,
};

export function assertProductionSecrets(): void {
  if (!production) return;
  if (!Number.isFinite(config.port) || config.port < 1 || config.port > 65535) {
    throw new Error("AUTH_PORT must be between 1 and 65535");
  }
  if (
    !Number.isInteger(config.databasePoolMax) ||
    config.databasePoolMax < 1 ||
    config.databasePoolMax > 50
  ) {
    throw new Error("AUTH_DATABASE_POOL_MAX must be between 1 and 50");
  }
  for (const [name, value] of [
    ["AUTH_DATABASE_CONNECTION_TIMEOUT_MS", config.databaseConnectionTimeoutMs],
    ["AUTH_DATABASE_IDLE_TIMEOUT_MS", config.databaseIdleTimeoutMs],
    ["AUTH_DATABASE_QUERY_TIMEOUT_MS", config.databaseQueryTimeoutMs],
  ] as const) {
    if (!Number.isFinite(value) || value < 1_000 || value > 300_000) {
      throw new Error(`${name} must be between 1000 and 300000`);
    }
  }
  if (
    !Number.isFinite(config.mail.requestTimeoutMs) ||
    config.mail.requestTimeoutMs < 1_000 ||
    config.mail.requestTimeoutMs > 60_000
  ) {
    throw new Error("MAIL_REQUEST_TIMEOUT_MS must be between 1000 and 60000");
  }
  if (
    !Number.isFinite(config.sms.requestTimeoutMs) ||
    config.sms.requestTimeoutMs < 1_000 ||
    config.sms.requestTimeoutMs > 30_000
  ) {
    throw new Error("SMS_REQUEST_TIMEOUT_MS must be between 1000 and 30000");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(config.superAdminOtpEmail)) {
    throw new Error("SUPER_ADMIN_OTP_EMAIL must be a valid email address");
  }
  if (otpTraceRequested) throw new Error("OTP_TRACE_ENABLED is forbidden in production");
  if (!authRateLimitRequested)
    throw new Error("AUTH_RATE_LIMIT_ENABLED cannot be disabled in production");
  if (!new Set(["smtp", "resend", "usesend"]).has(config.mail.provider)) {
    throw new Error("MAIL_PROVIDER must be smtp, resend, or usesend in production");
  }
  if (!new Set(["disabled", "smtp", "resend"]).has(config.mail.fallbackProvider)) {
    throw new Error("MAIL_FALLBACK_PROVIDER must be disabled, smtp, or resend in production");
  }
  if (config.mail.provider === "smtp" && !config.smtp.password) {
    throw new Error("SMTP_PASSWORD is required when MAIL_PROVIDER=smtp");
  }
  if (config.mail.provider === "resend" && !config.mail.resendApiKey) {
    throw new Error("RESEND_API_KEY is required when MAIL_PROVIDER=resend");
  }
  if (config.mail.fallbackProvider === "resend" && !config.mail.resendApiKey) {
    throw new Error("RESEND_API_KEY is required when MAIL_FALLBACK_PROVIDER=resend");
  }
  if (config.mail.provider === "usesend" && !config.mail.usesendApiKey) {
    throw new Error("USESEND_API_KEY is required when MAIL_PROVIDER=usesend");
  }
  if (config.mail.provider === "usesend") {
    let usesendBaseUrl: URL;
    try {
      usesendBaseUrl = new URL(config.mail.usesendApiBaseUrl);
    } catch {
      throw new Error("USESEND_API_BASE_URL must be a valid URL when MAIL_PROVIDER=usesend");
    }
    if (usesendBaseUrl.protocol !== "https:") {
      throw new Error("USESEND_API_BASE_URL must use HTTPS when MAIL_PROVIDER=usesend");
    }
  }
  if (
    config.mail.provider === "usesend" &&
    !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(config.mail.usesendFrom)
  ) {
    throw new Error("USESEND_FROM must be a valid mailbox or alias when MAIL_PROVIDER=usesend");
  }
  if (config.secret === "local-only-change-me")
    throw new Error("BETTER_AUTH_SECRET must be changed in production");
  if (config.sms.provider === "console")
    throw new Error("SMS_PROVIDER=console is not allowed in production");
  if (!new Set(["disabled", "textlk"]).has(config.sms.provider)) {
    throw new Error("SMS_PROVIDER must be disabled or textlk in production");
  }
  if (config.sms.provider === "textlk") {
    if (!config.sms.textLkApiToken)
      throw new Error("TEXTLK_API_TOKEN is required when SMS_PROVIDER=textlk");
    if (!config.sms.textLkSenderId)
      throw new Error("TEXTLK_SENDER_ID is required when SMS_PROVIDER=textlk");
    if (!/^[A-Za-z0-9_-]{3,11}$/.test(config.sms.textLkSenderId)) {
      throw new Error(
        "TEXTLK_SENDER_ID must be 3 to 11 letters, numbers, hyphens, or underscores without spaces",
      );
    }
  }
}
