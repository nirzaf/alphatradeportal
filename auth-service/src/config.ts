import "dotenv/config";

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

const production = (process.env.ENVIRONMENT ?? "development").toLowerCase() === "production";
const authBaseUrl = required("AUTH_BASE_URL");
const authUrl = new URL(authBaseUrl);
const derivedBaseDomain = authUrl.hostname.replace(/^api\./, "");
const defaultPortalProtocol = authUrl.protocol;

export const config = {
  environment: process.env.ENVIRONMENT ?? "development",
  port: Number(process.env.AUTH_PORT ?? 3000),
  databaseUrl: required("AUTH_DATABASE_URL"),
  secret: production ? required("BETTER_AUTH_SECRET") : (process.env.BETTER_AUTH_SECRET ?? "local-only-change-me"),
  baseUrl: authBaseUrl,
  buyerBaseUrl: process.env.BUYER_BASE_URL?.trim() || `${defaultPortalProtocol}//${derivedBaseDomain}`,
  adminBaseUrl: process.env.ADMIN_BASE_URL?.trim() || `${defaultPortalProtocol}//admin.${derivedBaseDomain}`,
  superAdminBaseUrl: process.env.SUPER_ADMIN_BASE_URL?.trim() || `${defaultPortalProtocol}//superadmin.${derivedBaseDomain}`,
  jwtIssuer: required("AUTH_JWT_ISSUER"),
  jwtAudience: process.env.AUTH_JWT_AUDIENCE ?? "alpha-trade-fastapi",
  internalMailToken: production
    ? required("INTERNAL_MAIL_TOKEN")
    : (process.env.INTERNAL_MAIL_TOKEN ?? "local-mail-token"),
  internalAuthAdminToken: production
    ? required("INTERNAL_AUTH_ADMIN_TOKEN")
    : (process.env.INTERNAL_AUTH_ADMIN_TOKEN ?? "local-auth-admin-token"),
  sms: {
    provider: (process.env.SMS_PROVIDER ?? (production ? "disabled" : "console")).trim().toLowerCase(),
  },
  trustedProxies: (process.env.AUTH_TRUSTED_PROXIES ?? "127.0.0.1/32,::1/128,172.16.0.0/12")
    .split(",")
    .map((proxy) => proxy.trim())
    .filter(Boolean),
  smtp: {
    host: process.env.SMTP_HOST ?? "smtp.office365.com",
    port: Number(process.env.SMTP_PORT ?? 587),
    user: process.env.SMTP_USERNAME ?? "mail@quadrate.lk",
    password: process.env.SMTP_PASSWORD ?? "",
    from: process.env.SMTP_FROM ?? "mail@quadrate.lk",
    displayName: process.env.SMTP_DISPLAY_NAME ?? "Quadrate Mail Service",
  },
  trustedOrigins: (process.env.AUTH_TRUSTED_ORIGINS ?? process.env.AUTH_BASE_URL ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
};

export function assertProductionSecrets(): void {
  if (!production) return;
  if (!config.smtp.password) throw new Error("SMTP_PASSWORD is required in production");
  if (config.secret === "local-only-change-me") throw new Error("BETTER_AUTH_SECRET must be changed in production");
  if (config.sms.provider === "console") throw new Error("SMS_PROVIDER=console is not allowed in production");
}
