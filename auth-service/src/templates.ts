export type MailTemplate =
  | "verify-email"
  | "buyer-verification-otp"
  | "reset-password"
  | "password-changed"
  | "new-session"
  | "application-received"
  | "application-approved"
  | "application-rejected"
  | "account-suspended"
  | "account-reactivated"
  | "order-confirmation"
  | "order-status-update"
  | "super-admin-otp"
  | "admin-otp"
  | "mfa-reset";

type TemplateData = Record<string, string | number | undefined>;

const escapeHtml = (value: string): string => value
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#039;");

export function renderTemplate(template: MailTemplate, to: string, data: TemplateData): { subject: string; html: string; text: string } {
  const name = escapeHtml(String(data.name ?? "there"));
  const url = data.url ? escapeHtml(String(data.url)) : "";
  const business = escapeHtml(String(data.businessName ?? "ALPHA TRADE CENTRE"));
  const action = url ? `<p><a href="${url}">Continue securely</a></p>` : "";
  const subjects: Record<MailTemplate, string> = {
    "verify-email": "Verify your ALPHA TRADE CENTRE email",
    "buyer-verification-otp": "Your ALPHA TRADE CENTRE buyer verification code",
    "reset-password": "Reset your ALPHA TRADE CENTRE password",
    "password-changed": "Your ALPHA TRADE CENTRE password was changed",
    "new-session": "New ALPHA TRADE CENTRE sign-in",
    "application-received": "Your ALPHA TRADE CENTRE application was received",
    "application-approved": "Your ALPHA TRADE CENTRE account is approved",
    "application-rejected": "Update about your ALPHA TRADE CENTRE application",
    "account-suspended": "Your ALPHA TRADE CENTRE account is suspended",
    "account-reactivated": "Your ALPHA TRADE CENTRE account is active again",
    "order-confirmation": "Your ALPHA TRADE CENTRE order was received",
    "order-status-update": "Your ALPHA TRADE CENTRE order status changed",
    "super-admin-otp": "Your ALPHA TRADE CENTRE Super Admin verification code",
    "admin-otp": "Your ALPHA TRADE CENTRE Admin verification code",
    "mfa-reset": "Your ALPHA TRADE CENTRE MFA was reset",
  };
  const messages: Record<MailTemplate, string> = {
    "verify-email": "Please verify your email address before signing in.",
    "buyer-verification-otp": `Use verification code ${escapeHtml(String(data.code ?? ""))} to complete your mobile-based buyer registration. This code expires in five minutes. Email sign-in remains unavailable until you use the separate email verification link.`,
    "reset-password": "Use the secure link below to choose a new password.",
    "password-changed": "Your password was changed successfully. If this was not you, contact an administrator immediately.",
    "new-session": "A new session was created for your account.",
    "application-received": "Your buyer application is now waiting for administrator approval.",
    "application-approved": "Your buyer account has been approved and can now access the portal.",
    "application-rejected": "Your buyer application was not approved at this time.",
    "account-suspended": "Your portal access has been suspended. Contact an administrator for assistance.",
    "order-confirmation": "Thank you for your order. Our team will review and confirm it shortly.",
    "order-status-update": "The status of your order has changed. Sign in to the portal for details.",
    "super-admin-otp": `Use verification code ${escapeHtml(String(data.code ?? ""))} to continue to the Super Admin Portal. This code expires in five minutes.`,
    "admin-otp": `Use verification code ${escapeHtml(String(data.code ?? ""))} to continue to the Admin Console. This code expires in five minutes.`,
    "mfa-reset": "Your authenticator and backup codes were reset by a Super Administrator. Sign in and set up MFA again before accessing administrator features.",
    "account-reactivated": "Your portal access has been reactivated.",
  };
  const text = `Hello ${String(data.name ?? "there")},\n\n${messages[template]}${data.url ? `\n\n${String(data.url)}` : ""}\n\n${business}`;
  return {
    subject: subjects[template],
    text,
    html: `<main style="font-family:Arial,sans-serif;max-width:600px;margin:32px auto;color:#17233b"><h1>ALPHA TRADE CENTRE</h1><p>Hello ${name},</p><p>${messages[template]}</p>${action}<p style="color:#667085">${business}</p></main>`,
  };
}

export function isMailTemplate(value: unknown): value is MailTemplate {
  return typeof value === "string" && [
    "verify-email", "buyer-verification-otp", "reset-password", "password-changed", "new-session",
    "application-received", "application-approved", "application-rejected",
    "account-suspended", "account-reactivated",
    "order-confirmation", "order-status-update",
    "super-admin-otp", "admin-otp", "mfa-reset",
  ].includes(value);
}
