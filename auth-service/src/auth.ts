import { betterAuth } from "better-auth";
import { Pool } from "pg";
import { jwt, phoneNumber, twoFactor } from "better-auth/plugins";
import { config } from "./config.js";
import { sendTemplateMail } from "./mailer.js";
import { isSyntheticPhoneEmail, normalizeSriLankanMobile } from "./phone.js";
import { smsGateway } from "./sms.js";

const database = new Pool({ connectionString: config.databaseUrl });

export const auth = betterAuth({
  database,
  secret: config.secret,
  baseURL: config.baseUrl,
  basePath: "/api/auth",
  trustedOrigins: config.trustedOrigins,
  advanced: {
    ipAddress: {
      ipAddressHeaders: ["x-forwarded-for", "x-real-ip"],
      trustedProxies: config.trustedProxies,
    },
  },
  user: {
    modelName: "auth_users",
    fields: { emailVerified: "email_verified", createdAt: "created_at", updatedAt: "updated_at" },
  },
  session: {
    modelName: "auth_sessions",
    fields: { userId: "user_id", expiresAt: "expires_at", createdAt: "created_at", updatedAt: "updated_at", ipAddress: "ip_address", userAgent: "user_agent" },
    expiresIn: 60 * 60 * 24 * 7,
    updateAge: 60 * 60 * 24,
    additionalFields: {
      mfaVerifiedAt: { type: "date", required: false, input: false },
      superAdminVerifiedAt: { type: "date", required: false, input: false },
    },
  },
  account: {
    modelName: "auth_accounts",
    fields: {
      accountId: "account_id", providerId: "provider_id", userId: "user_id",
      accessToken: "access_token", refreshToken: "refresh_token", idToken: "id_token",
      accessTokenExpiresAt: "access_token_expires_at", refreshTokenExpiresAt: "refresh_token_expires_at",
      createdAt: "created_at", updatedAt: "updated_at",
    },
  },
  verification: {
    modelName: "auth_verifications",
    fields: { identifier: "identifier", expiresAt: "expires_at", createdAt: "created_at", updatedAt: "updated_at" },
  },
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    autoSignIn: false,
    minPasswordLength: 12,
    maxPasswordLength: 128,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      if (isSyntheticPhoneEmail(user.email)) return;
      await sendTemplateMail("reset-password", user.email, { name: user.name, url });
    },
    onPasswordReset: async ({ user }) => {
      if (isSyntheticPhoneEmail(user.email)) return;
      await sendTemplateMail("password-changed", user.email, { name: user.name });
    },
  },
  emailVerification: {
    expiresIn: 60 * 60 * 24,
    sendVerificationEmail: async ({ user, url }) => {
      if (isSyntheticPhoneEmail(user.email)) return;
      await sendTemplateMail("verify-email", user.email, { name: user.name, url });
    },
  },
  plugins: [
    jwt({
      schema: { jwks: { modelName: "auth_jwks", fields: { publicKey: "public_key", privateKey: "private_key", createdAt: "created_at", expiresAt: "expires_at" } } },
      jwt: {
        issuer: config.jwtIssuer,
        audience: config.jwtAudience,
        expirationTime: "10m",
        definePayload: (raw) => {
          // Better Auth's JWT plugin invokes this hook from both the /token
          // endpoint (after sessionMiddleware) and the /get-session after-hook.
          // The runtime argument is the session object itself (despite the TS
          // type suggesting { user, session }). Handle both shapes defensively.
          const r: any = raw as any;
          const user = r?.user ?? (r?.email ? r : undefined);
          const session = r?.session ?? (r?.id && r?.userId ? r : undefined);
          if (!user?.email) {
            console.error(
              "[jwt] definePayload: user missing; arg keys =",
              r ? Object.keys(r) : "null",
            );
            return { email: "", mfa: false, super_admin_elevated: false };
          }
          const mfaVerifiedAt = session?.mfaVerifiedAt ?? session?.mfa_verified_at;
          const superAdminVerifiedAt = session?.superAdminVerifiedAt ?? session?.super_admin_verified_at;
          const elevatedUntil = superAdminVerifiedAt
            ? new Date(superAdminVerifiedAt).getTime() + 15 * 60 * 1000
            : 0;
          return {
            email: user.email,
            contact_email: isSyntheticPhoneEmail(user.email) ? null : user.email,
            phone_number: user.phoneNumber ?? null,
            phone_number_verified: user.phoneNumberVerified === true,
            // Admin email OTP and legacy TOTP both record a verified timestamp
            // on the session. The JWT only needs to assert completed second-factor
            // verification, not the factor type.
            mfa: Boolean(mfaVerifiedAt),
            super_admin_elevated: elevatedUntil > Date.now(),
            super_admin_elevated_until: elevatedUntil ? Math.floor(elevatedUntil / 1000) : undefined,
          };
        },
      },
    }),
    phoneNumber({
      otpLength: 6,
      expiresIn: 300,
      allowedAttempts: 3,
      requireVerification: true,
      phoneNumberValidator: async (value) => normalizeSriLankanMobile(value) === value,
      sendOTP: async ({ phoneNumber: destination, code }) => {
        await smsGateway.sendOtp(destination, code, "phone-verification");
      },
      sendPasswordResetOTP: async ({ phoneNumber: destination, code }) => {
        await smsGateway.sendOtp(destination, code, "password-reset");
      },
      callbackOnVerification: async ({ phoneNumber: verifiedPhone, user }) => {
        await database.query(
          "UPDATE portal_users SET phone=$1 WHERE auth_user_id=$2 AND role='buyer'",
          [verifiedPhone, user.id],
        );
      },
      schema: {
        user: {
          fields: {
            phoneNumber: "phone_number",
            phoneNumberVerified: "phone_number_verified",
          },
        },
      },
    }),
    twoFactor({
      issuer: "ALPHA TRADE CENTRE",
      twoFactorTable: "auth_two_factor",
    }),
  ],
});

export { database };
