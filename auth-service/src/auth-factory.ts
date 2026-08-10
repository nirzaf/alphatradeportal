import { betterAuth } from "better-auth";
import { jwt, phoneNumber, twoFactor } from "better-auth/plugins";
import { isSyntheticPhoneEmail, normalizeSriLankanMobile } from "./phone.js";
import type { SmsGateway } from "./sms.js";
import { deliverBuyerVerificationOtp, type BuyerOtpMailSender } from "./otp-delivery.js";

type PortalDatabase = {
  query: (text: string, values?: unknown[]) => Promise<unknown>;
};

type VerificationMailSender = (email: string, data: { name: string; url: string }) => Promise<void>;
type PasswordResetMailSender = (email: string, data: { name: string; url: string }) => Promise<void>;
type PasswordChangedMailSender = (email: string, data: { name: string }) => Promise<void>;

export type AuthFactoryOptions = {
  authDatabase: unknown;
  portalDatabase: PortalDatabase;
  secret: string;
  baseUrl: string;
  trustedOrigins: string[];
  trustedProxies: string[];
  jwtIssuer: string;
  jwtAudience: string;
  smsGateway: SmsGateway;
  sendEmailOtp: BuyerOtpMailSender;
  sendVerificationMail: VerificationMailSender;
  sendPasswordResetMail: PasswordResetMailSender;
  sendPasswordChangedMail: PasswordChangedMailSender;
  rateLimit?: { enabled?: boolean; window?: number; max?: number; storage?: "memory" | "database" | "secondary-storage" };
};

export function createAuthService(options: AuthFactoryOptions) {
  return betterAuth({
    database: options.authDatabase as any,
    secret: options.secret,
    baseURL: options.baseUrl,
    basePath: "/api/auth",
    trustedOrigins: options.trustedOrigins,
    rateLimit: options.rateLimit,
    advanced: {
      ipAddress: {
        ipAddressHeaders: ["x-forwarded-for", "x-real-ip"],
        trustedProxies: options.trustedProxies,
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
        await options.sendPasswordResetMail(user.email, { name: user.name, url });
      },
      onPasswordReset: async ({ user }) => {
        if (isSyntheticPhoneEmail(user.email)) return;
        await options.sendPasswordChangedMail(user.email, { name: user.name });
      },
    },
    emailVerification: {
      expiresIn: 60 * 60 * 24,
      sendOnSignUp: false,
      sendVerificationEmail: async ({ user, url }) => {
        if (isSyntheticPhoneEmail(user.email)) return;
        await options.sendVerificationMail(user.email, { name: user.name, url });
      },
    },
    plugins: [
      jwt({
        schema: { jwks: { modelName: "auth_jwks", fields: { publicKey: "public_key", privateKey: "private_key", createdAt: "created_at", expiresAt: "expires_at" } } },
        jwt: {
          issuer: options.jwtIssuer,
          audience: options.jwtAudience,
          expirationTime: "10m",
          definePayload: (raw) => {
            const value: any = raw as any;
            const user = value?.user ?? (value?.email ? value : undefined);
            const session = value?.session ?? (value?.id && value?.userId ? value : undefined);
            if (!user?.email) {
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
        sendOTP: async ({ phoneNumber: destination, code }, ctx) => {
          const user = await ctx?.context.adapter.findOne({
            model: "user",
            where: [{ field: "phoneNumber", value: destination }],
          }) as { email?: string; phoneNumberVerified?: boolean } | null;
          const email = user?.email && !user.phoneNumberVerified && !isSyntheticPhoneEmail(user.email)
            ? user.email
            : null;
          await deliverBuyerVerificationOtp({
            phoneNumber: destination,
            code,
            email,
            smsGateway: options.smsGateway,
            sendEmailOtp: options.sendEmailOtp,
          });
        },
        sendPasswordResetOTP: async ({ phoneNumber: destination, code }) => {
          await options.smsGateway.sendOtp(destination, code, "password-reset");
        },
        callbackOnVerification: async ({ phoneNumber: verifiedPhone, user }) => {
          await options.portalDatabase.query(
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
}
