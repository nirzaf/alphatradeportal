import { betterAuth, type BetterAuthOptions } from "better-auth";
import { APIError, createAuthMiddleware, isAPIError } from "better-auth/api";
import { recordRecoveryDelivery } from "./recovery-delivery.js";
import { normalSessionState, portalAccessValid } from "./normal-session.js";
import { jwt, phoneNumber, twoFactor } from "better-auth/plugins";
import {
  isSyntheticPhoneEmail,
  normalizeSriLankanMobile,
  syntheticEmailForPhone,
} from "./phone.js";
import {
  BUYER_REGISTRATION_OTP_PROOF_HEADER,
  isBuyerRegistrationOtpFlow,
  isPendingBuyerRegistrationActive,
  openPendingBuyerRegistration,
  pendingBuyerRegistrationIdentifier,
  sealPendingBuyerRegistration,
} from "./pending-buyer-registration.js";
import type { SmsGateway } from "./sms.js";
import { deliverBuyerVerificationOtp, type BuyerOtpMailSender } from "./otp-delivery.js";
import type { OtpTraceEvent } from "./otp-trace.js";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "./password-policy.js";
import { syncPortalIdentity } from "./identity-sync.js";
import { SUPER_ADMIN_ELEVATION_TTL_SECONDS } from "./auth-policy.js";

type PortalDatabase = {
  query: (text: string, values?: unknown[]) => Promise<unknown>;
};

type VerificationMailSender = (email: string, data: { name: string; url: string }) => Promise<void>;
type PendingVerificationRecord = {
  id: string;
  value: string;
  createdAt: Date;
  expiresAt: Date;
};
type PasswordResetMailSender = (
  email: string,
  data: { name: string; url: string },
) => Promise<void>;
type PasswordChangedMailSender = (email: string, data: { name: string }) => Promise<void>;

export type AuthFactoryOptions = {
  authDatabase: BetterAuthOptions["database"];
  portalDatabase: PortalDatabase;
  secret: string;
  baseUrl: string;
  cookieDomain?: string;
  secureCookies?: boolean;
  trustedOrigins: string[];
  trustedProxies: string[];
  jwtIssuer: string;
  jwtAudience: string;
  smsGateway: SmsGateway;
  sendEmailOtp: BuyerOtpMailSender;
  sendVerificationMail: VerificationMailSender;
  sendPasswordResetMail: PasswordResetMailSender;
  sendPasswordChangedMail: PasswordChangedMailSender;
  traceOtp?: (event: OtpTraceEvent) => void;
  rateLimit?: {
    enabled?: boolean;
    window?: number;
    max?: number;
    storage?: "memory" | "database" | "secondary-storage";
  };
};

export function buildJwtPayload(raw: unknown, now = Date.now()) {
  const value = asRecord(raw);
  const user = asRecord(value?.user) ?? (value?.email ? value : null);
  const session = asRecord(value?.session) ?? (value?.id && value?.userId ? value : null);
  const email = asString(user?.email);
  if (!user || !email) return { email: "", mfa: false, super_admin_elevated: false };
  const mfaVerifiedAt = session?.mfaVerifiedAt ?? session?.mfa_verified_at;
  const superAdminVerifiedAt = session?.superAdminVerifiedAt ?? session?.super_admin_verified_at;
  const elevatedAt = timestampMillis(superAdminVerifiedAt);
  const elevatedUntil = elevatedAt ? elevatedAt + SUPER_ADMIN_ELEVATION_TTL_SECONDS * 1000 : 0;
  return {
    email,
    ...(asString(session?.id) ? { session_id: asString(session?.id) } : {}),
    contact_email: isSyntheticPhoneEmail(email) ? null : email,
    email_verified: user.emailVerified === true,
    phone_number: asNullableString(user.phoneNumber),
    phone_number_verified: user.phoneNumberVerified === true,
    mfa: timestampMillis(mfaVerifiedAt) > 0 && timestampMillis(mfaVerifiedAt) <= now,
    super_admin_elevated: elevatedAt > 0 && elevatedAt <= now && elevatedUntil > now,
    super_admin_elevated_at: elevatedAt ? Math.floor(elevatedAt / 1000) : undefined,
    super_admin_elevated_until: elevatedUntil ? Math.floor(elevatedUntil / 1000) : undefined,
  };
}

export function createAuthService(options: AuthFactoryOptions) {
  const auth = betterAuth({
    database: options.authDatabase,
    secret: options.secret,
    baseURL: options.baseUrl,
    basePath: "/api/auth",
    trustedOrigins: options.trustedOrigins,
    rateLimit: options.rateLimit,
    advanced: {
      useSecureCookies: options.secureCookies,
      defaultCookieAttributes: {
        httpOnly: true,
        secure: options.secureCookies ?? options.baseUrl.startsWith("https://"),
        sameSite: "lax",
      },
      ...(options.cookieDomain
        ? {
            crossSubDomainCookies: {
              enabled: true,
              domain: options.cookieDomain.startsWith(".")
                ? options.cookieDomain
                : `.${options.cookieDomain}`,
            },
          }
        : {}),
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
      fields: {
        userId: "user_id",
        expiresAt: "expires_at",
        createdAt: "created_at",
        updatedAt: "updated_at",
        ipAddress: "ip_address",
        userAgent: "user_agent",
      },
      expiresIn: SUPER_ADMIN_ELEVATION_TTL_SECONDS,
      updateAge: 60 * 60 * 24,
      additionalFields: {
        mfaVerifiedAt: { type: "date", required: false, input: false },
        superAdminVerifiedAt: { type: "date", required: false, input: false },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/phone-number/verify") {
          const body = asRecord(ctx.body);
          const phoneNumber =
            typeof body?.phoneNumber === "string"
              ? normalizeSriLankanMobile(body.phoneNumber)
              : null;
          if (phoneNumber && body?.updatePhoneNumber !== true) {
            const user = await ctx.context.adapter.findOne<{ id: string }>({
              model: "user",
              where: [{ field: "phoneNumber", value: phoneNumber }],
            });
            const [verification] = await ctx.context.adapter.findMany<PendingVerificationRecord>({
              model: "verification",
              where: [
                {
                  field: "identifier",
                  value: pendingBuyerRegistrationIdentifier(phoneNumber),
                },
              ],
              sortBy: { field: "createdAt", direction: "desc" },
              limit: 1,
            });
            const pending = verification
              ? openPendingBuyerRegistration(verification.value, options.secret)
              : null;
            Object.assign(ctx.context, { buyerRegistrationExistingUserId: user?.id ?? null });
            if (!user && !pending)
              throw new APIError("BAD_REQUEST", {
                code: "OTP_NOT_FOUND",
                message: "OTP not found",
              });
          }
        }
        if (ctx.path !== "/sign-in/email" && ctx.path !== "/sign-in/phone-number") return;
        const body = asRecord(ctx.body);
        const user =
          ctx.path === "/sign-in/email" && typeof body?.email === "string"
            ? (await ctx.context.internalAdapter.findUserByEmail(body.email.toLowerCase()))?.user
            : typeof body?.phoneNumber === "string"
              ? await ctx.context.adapter.findOne<{ id: string }>({
                  model: "user",
                  where: [{ field: "phoneNumber", value: body.phoneNumber }],
                })
              : null;
        const account = user
          ? await ctx.context.internalAdapter.findCredentialAccount(user.id)
          : null;
        // Request-local only: bind issuance to the credential generation seen
        // before password verification, never to either machine's wall clock.
        Object.assign(ctx.context, {
          credentialResetProof:
            user && account?.password ? { userId: user.id, password: account.password } : null,
        });
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-out" || isAPIError(ctx.context.returned)) return;
        try {
          // Use the same verified cookie and auth adapter as native sign-out.
          // Its handler catches deletion errors, so confirm the row is gone.
          const token = await ctx.getSignedCookie(
            ctx.context.authCookies.sessionToken.name,
            ctx.context.secret,
          );
          if (token) {
            const remaining = await ctx.context.adapter.findOne({
              model: "session",
              where: [{ field: "token", value: token }],
            });
            if (!remaining) return;
          }
          // Without a verified cookie there is no session to check.
        } catch {
          // A failed confirmation is not evidence that the session was removed.
        }
        // Native sign-out already prepared cookie deletion. Keep the cookie on
        // failure so the existing unconfirmed-logout flow can retry revocation.
        ctx.context.responseHeaders?.delete("set-cookie");
        throw new APIError("SERVICE_UNAVAILABLE", {
          code: "SESSION_REVOCATION_UNCONFIRMED",
          message: "Session revocation could not be confirmed.",
        });
      }),
    },
    databaseHooks: {
      session: {
        create: {
          after: async (session, ctx) => {
            if (ctx?.path !== "/sign-in/email" && ctx?.path !== "/sign-in/phone-number") return;
            let valid = false;
            try {
              const proof = asRecord(asRecord(ctx.context)?.credentialResetProof);
              const current = await ctx.context.internalAdapter.findCredentialAccount(
                session.userId,
              );
              valid =
                proof?.userId === session.userId &&
                typeof proof.password === "string" &&
                proof.password === current?.password;
            } finally {
              // The row already exists; remove it before any cookie can escape
              // when verification fails or the credential read itself fails.
              if (!valid) await ctx.context.internalAdapter.deleteSession(session.token);
            }
            if (!valid) {
              throw new APIError("UNAUTHORIZED", {
                code:
                  ctx.path === "/sign-in/email"
                    ? "INVALID_EMAIL_OR_PASSWORD"
                    : "INVALID_PHONE_NUMBER_OR_PASSWORD",
                message: "Invalid credentials",
              });
            }
          },
        },
      },
    },
    account: {
      modelName: "auth_accounts",
      fields: {
        accountId: "account_id",
        providerId: "provider_id",
        userId: "user_id",
        accessToken: "access_token",
        refreshToken: "refresh_token",
        idToken: "id_token",
        accessTokenExpiresAt: "access_token_expires_at",
        refreshTokenExpiresAt: "refresh_token_expires_at",
        createdAt: "created_at",
        updatedAt: "updated_at",
      },
    },
    verification: {
      modelName: "auth_verifications",
      fields: {
        identifier: "identifier",
        expiresAt: "expires_at",
        createdAt: "created_at",
        updatedAt: "updated_at",
      },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      autoSignIn: false,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        if (isSyntheticPhoneEmail(user.email)) return;
        await recordRecoveryDelivery(() =>
          options.sendPasswordResetMail(user.email, { name: user.name, url }),
        );
      },
      onPasswordReset: async ({ user }) => {
        // Better Auth deletes sessions before updating the credential inside
        // its transaction. Repeat after commit: this catches sessions inserted
        // during that transaction while they could still read the old hash.
        // The issuance hook catches the complementary case, after this delete.
        await (await auth.$context).internalAdapter.deleteUserSessions(user.id);
        if (isSyntheticPhoneEmail(user.email)) return;
        await options.sendPasswordChangedMail(user.email, { name: user.name });
      },
    },
    emailVerification: {
      expiresIn: 60 * 60 * 24,
      sendOnSignUp: false,
      afterEmailVerification: async (user) => {
        await syncPortalIdentity(options.portalDatabase, { id: user.id, email: user.email });
      },
      sendVerificationEmail: async ({ user, url }) => {
        if (isSyntheticPhoneEmail(user.email)) return;
        await options.sendVerificationMail(user.email, { name: user.name, url });
      },
    },
    plugins: [
      jwt({
        schema: {
          jwks: {
            modelName: "auth_jwks",
            fields: {
              publicKey: "public_key",
              privateKey: "private_key",
              createdAt: "created_at",
              expiresAt: "expires_at",
            },
          },
        },
        jwt: {
          issuer: options.jwtIssuer,
          audience: options.jwtAudience,
          expirationTime: "10m",
          definePayload: async (raw) => {
            const state = await normalSessionState(
              options.portalDatabase,
              raw.user.id,
              raw.session.id,
            );
            const payload = buildJwtPayload({
              ...raw,
              session: {
                ...raw.session,
                mfaVerifiedAt: state.mfaVerifiedAt,
                superAdminVerifiedAt: state.superAdminVerifiedAt,
              },
            });
            const valid = portalAccessValid(state);
            // Status/setup screens and profile-less onboarding still need their
            // identity token. OTP completion stays accurate so the portal can
            // advance to password setup; it is not a business-access grant.
            return {
              ...payload,
              portal_access_valid: valid,
              ...(!valid
                ? {
                    super_admin_elevated: false,
                    super_admin_elevated_at: undefined,
                    super_admin_elevated_until: undefined,
                  }
                : {}),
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
          const user = (await ctx?.context.adapter.findOne({
            model: "user",
            where: [{ field: "phoneNumber", value: destination }],
          })) as { email?: string; phoneNumberVerified?: boolean } | null;
          const isRegistrationOtp =
            ctx?.path === "/phone-number/send-otp" &&
            isBuyerRegistrationOtpFlow(
              destination,
              ctx?.headers?.get(BUYER_REGISTRATION_OTP_PROOF_HEADER),
              options.secret,
            );
          const pendingVerification =
            isRegistrationOtp && ctx?.context
              ? (
                  await ctx.context.adapter.findMany<PendingVerificationRecord>({
                    model: "verification",
                    where: [
                      {
                        field: "identifier",
                        value: pendingBuyerRegistrationIdentifier(destination),
                      },
                    ],
                    sortBy: { field: "createdAt", direction: "desc" },
                    limit: 1,
                  })
                )[0]
              : null;
          const activePendingVerification =
            pendingVerification && isPendingBuyerRegistrationActive(pendingVerification)
              ? pendingVerification
              : null;
          const pendingRegistration = activePendingVerification
            ? openPendingBuyerRegistration(activePendingVerification.value, options.secret)
            : null;
          if (activePendingVerification && !pendingRegistration)
            throw new Error("PENDING_REGISTRATION_UNAVAILABLE");
          options.traceOtp?.({
            purpose: "buyer-phone-verification",
            recipient: destination,
            recipientAliases: [
              ...new Set(
                [
                  destination,
                  pendingRegistration?.email && !isSyntheticPhoneEmail(pendingRegistration.email)
                    ? pendingRegistration.email
                    : undefined,
                  user?.email && !isSyntheticPhoneEmail(user.email) ? user.email : undefined,
                ].filter(
                  (value): value is string => typeof value === "string" && Boolean(value.trim()),
                ),
              ),
            ],
            code,
          });
          const email =
            pendingRegistration && !isSyntheticPhoneEmail(pendingRegistration.email)
              ? pendingRegistration.email
              : user?.email && !user.phoneNumberVerified && !isSyntheticPhoneEmail(user.email)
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
          options.traceOtp?.({ purpose: "buyer-password-reset", recipient: destination, code });
          await recordRecoveryDelivery(() =>
            options.smsGateway.sendOtp(destination, code, "password-reset"),
          );
        },
        signUpOnVerification: {
          getTempEmail: (phoneNumber) => syntheticEmailForPhone(phoneNumber, options.secret),
          getTempName: () => "Buyer",
        },
        callbackOnVerification: async ({ phoneNumber: verifiedPhone, user }, ctx) => {
          const registrationIdentifier = pendingBuyerRegistrationIdentifier(verifiedPhone);
          const requestContext = asRecord(ctx?.context);
          const isRegistrationVerification =
            requestContext !== null &&
            Object.prototype.hasOwnProperty.call(requestContext, "buyerRegistrationExistingUserId");
          const pendingVerification =
            isRegistrationVerification && ctx?.context
              ? (
                  await ctx.context.adapter.findMany<PendingVerificationRecord>({
                    model: "verification",
                    where: [{ field: "identifier", value: registrationIdentifier }],
                    sortBy: { field: "createdAt", direction: "desc" },
                    limit: 1,
                  })
                )[0]
              : null;
          const activePendingVerification =
            pendingVerification && isPendingBuyerRegistrationActive(pendingVerification)
              ? pendingVerification
              : null;
          const pendingRegistration = activePendingVerification
            ? openPendingBuyerRegistration(activePendingVerification.value, options.secret)
            : null;
          if (activePendingVerification && !pendingRegistration)
            throw new Error("PENDING_REGISTRATION_UNAVAILABLE");

          if (pendingRegistration && activePendingVerification) {
            const originalUserId = requestContext?.buyerRegistrationExistingUserId;
            const existingUserIsNewPendingIdentity =
              user.email === syntheticEmailForPhone(verifiedPhone, options.secret) &&
              user.phoneNumberVerified === true &&
              user.createdAt instanceof Date &&
              activePendingVerification.createdAt instanceof Date &&
              user.createdAt.getTime() >= activePendingVerification.createdAt.getTime();
            if (
              (typeof originalUserId === "string" && pendingRegistration.authUserId !== user.id) ||
              (pendingRegistration.authUserId !== undefined &&
                pendingRegistration.authUserId !== user.id) ||
              (originalUserId === null &&
                pendingRegistration.authUserId === undefined &&
                !existingUserIsNewPendingIdentity)
            )
              throw new APIError("CONFLICT", {
                code: "PHONE_NUMBER_EXIST",
                message: "Phone number already exists",
              });

            if (!pendingRegistration.authUserId) {
              const boundValue = sealPendingBuyerRegistration(
                { ...pendingRegistration, authUserId: user.id },
                options.secret,
              );
              const updated = await ctx!.context.adapter.update({
                model: "verification",
                where: [{ field: "id", value: activePendingVerification.id }],
                update: { value: boundValue, updatedAt: new Date() },
              });
              if (!updated) throw new Error("PENDING_REGISTRATION_BIND_FAILED");
            }

            if (!isSyntheticPhoneEmail(pendingRegistration.email)) {
              const emailOwner = await ctx!.context.adapter.findOne<{ id: string }>({
                model: "user",
                where: [{ field: "email", value: pendingRegistration.email.toLowerCase() }],
              });
              if (emailOwner && emailOwner.id !== user.id)
                throw new APIError("CONFLICT", {
                  code: "EMAIL_ALREADY_IN_USE",
                  message: "Email is already in use",
                });
            }

            const account = await ctx!.context.internalAdapter.findCredentialAccount(user.id);
            if (account)
              await ctx!.context.internalAdapter.updatePassword(
                user.id,
                pendingRegistration.passwordHash,
              );
            else
              await ctx!.context.internalAdapter.createAccount({
                userId: user.id,
                providerId: "credential",
                accountId: user.id,
                password: pendingRegistration.passwordHash,
              });
            const updatedUser = await ctx!.context.internalAdapter.updateUser(user.id, {
              name: pendingRegistration.name || "Buyer",
              email: pendingRegistration.email,
              emailVerified: false,
            });
            if (!updatedUser) throw new Error("PENDING_REGISTRATION_UPDATE_FAILED");
            await ctx!.context.internalAdapter.deleteVerificationByIdentifier(
              registrationIdentifier,
            );
            await syncPortalIdentity(options.portalDatabase, {
              id: user.id,
              email: pendingRegistration.email,
              phoneNumber: verifiedPhone,
            });
            return;
          }

          await syncPortalIdentity(options.portalDatabase, {
            id: user.id,
            email: user.email,
            phoneNumber: verifiedPhone,
          });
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
  return auth;
}

export type AuthService = ReturnType<typeof createAuthService>;

export async function assertAuthJwtCapability(auth: AuthService): Promise<void> {
  const subject = "auth-readiness";
  const signed = await auth.api.signJWT({ body: { payload: { sub: subject } } });
  const verified = await auth.api.verifyJWT({ body: { token: signed.token } });
  if (verified.payload?.sub !== subject) throw new Error("AUTH_JWT_CAPABILITY_UNAVAILABLE");
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | null {
  return typeof value === "object" && value !== null ? (value as JsonRecord) : null;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function timestampMillis(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value !== "string" && typeof value !== "number") return 0;
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}
