import { Pool } from "pg";
import { config } from "./config.js";
import { sendTemplateMail } from "./mailer.js";
import { smsGateway } from "./sms.js";
import { createAuthService } from "./auth-factory.js";
import { traceTestOtp } from "./otp-trace.js";
import { createTrackedMailSender, createTrackedSmsGateway } from "./communication-metrics.js";

const database = new Pool({
  connectionString: config.databaseUrl,
  max: config.databasePoolMax,
  connectionTimeoutMillis: config.databaseConnectionTimeoutMs,
  idleTimeoutMillis: config.databaseIdleTimeoutMs,
  query_timeout: config.databaseQueryTimeoutMs,
  statement_timeout: config.databaseQueryTimeoutMs,
  application_name: "alphatrade-auth-service",
});

export const trackedMailSender = createTrackedMailSender(sendTemplateMail, database);
export const trackedSmsGateway = createTrackedSmsGateway(smsGateway, database);

export const auth = createAuthService({
  authDatabase: database,
  portalDatabase: database,
  secret: config.secret,
  baseUrl: config.baseUrl,
  cookieDomain: config.secureCookies ? config.baseDomain : undefined,
  secureCookies: config.secureCookies,
  trustedOrigins: config.trustedOrigins,
  trustedProxies: config.trustedProxies,
  jwtIssuer: config.jwtIssuer,
  jwtAudience: config.jwtAudience,
  smsGateway: trackedSmsGateway,
  sendEmailOtp: (email, code) => trackedMailSender("buyer-verification-otp", email, { code }),
  sendVerificationMail: (email, data) => trackedMailSender("verify-email", email, data),
  sendPasswordResetMail: (email, data) => trackedMailSender("reset-password", email, data),
  sendPasswordChangedMail: (email, data) => trackedMailSender("password-changed", email, data),
  traceOtp: (event) =>
    traceTestOtp(
      {
        environment: config.environment,
        enabled: config.otpTraceEnabled,
        logPath: config.otpTraceLogPath,
      },
      event,
    ),
  rateLimit: { enabled: config.authRateLimitEnabled },
});

export { database };
