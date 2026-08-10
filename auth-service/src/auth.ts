import { Pool } from "pg";
import { config } from "./config.js";
import { sendTemplateMail } from "./mailer.js";
import { smsGateway } from "./sms.js";
import { createAuthService } from "./auth-factory.js";

const database = new Pool({ connectionString: config.databaseUrl });

export const auth = createAuthService({
  authDatabase: database,
  portalDatabase: database,
  secret: config.secret,
  baseUrl: config.baseUrl,
  trustedOrigins: config.trustedOrigins,
  trustedProxies: config.trustedProxies,
  jwtIssuer: config.jwtIssuer,
  jwtAudience: config.jwtAudience,
  smsGateway,
  sendEmailOtp: (email, code) => sendTemplateMail("buyer-verification-otp", email, { code }),
  sendVerificationMail: (email, data) => sendTemplateMail("verify-email", email, data),
  sendPasswordResetMail: (email, data) => sendTemplateMail("reset-password", email, data),
  sendPasswordChangedMail: (email, data) => sendTemplateMail("password-changed", email, data),
});

export { database };
