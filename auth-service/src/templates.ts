export const MAIL_LOGO_CID = "alpha-trade-centre-logo";

export const MAIL_TEMPLATE_NAMES = [
  "verify-email",
  "buyer-verification-otp",
  "reset-password",
  "password-changed",
  "new-session",
  "application-received",
  "application-approved",
  "application-rejected",
  "account-suspended",
  "account-reactivated",
  "order-confirmation",
  "order-status-update",
  "admin-order-submitted",
  "admin-order-cancelled",
  "super-admin-otp",
  "admin-otp",
  "mfa-reset",
  "promo-new-products",
  "promo-promotional-offers",
] as const;

export type MailTemplate = typeof MAIL_TEMPLATE_NAMES[number];

type TemplateData = Record<string, string | number | undefined>;

export type MailBrandContext = {
  websiteUrl?: string;
  buyerPortalUrl?: string;
  supportEmail?: string;
  currentYear?: number;
};

export type RenderedMail = {
  subject: string;
  html: string;
  text: string;
};

type TemplateDefinition = {
  subject: string;
  title: string;
  preheader: string;
  message: string;
  actionLabel?: string;
  defaultAction?: "buyer-portal" | "order-history";
  securityNote?: string;
};

const BRAND_RED = "#ed1c24";
const BRAND_RED_DARK = "#b5121a";
const BRAND_RED_SOFT = "#fff0f1";
const BRAND_BLACK = "#000000";
const BRAND_WHITE = "#ffffff";
const DEFAULT_WEBSITE_URL = "https://alphatradecentre.com";
const DEFAULT_SUPPORT_EMAIL = "mail@alphatradecentre.com";

const TEMPLATE_DEFINITIONS: Record<MailTemplate, TemplateDefinition> = {
  "verify-email": {
    subject: "Verify your ALPHA TRADE CENTRE email",
    title: "Verify your email address",
    preheader: "Confirm your email address to secure your Alpha Trade Centre account.",
    message: "Please confirm that this email address belongs to you before signing in.",
    actionLabel: "Verify email address",
    securityNote: "If you did not create this account, you can safely ignore this email.",
  },
  "buyer-verification-otp": {
    subject: "Your ALPHA TRADE CENTRE buyer verification code",
    title: "Complete your buyer registration",
    preheader: "Use your six-digit verification code within five minutes.",
    message: "Use the verification code below to complete your mobile-based buyer registration. This code expires in five minutes. Email sign-in remains unavailable until you use the separate email verification link.",
    securityNote: "Never share this code with anyone. Alpha Trade Centre will never ask you to disclose it by phone or message.",
  },
  "reset-password": {
    subject: "Reset your ALPHA TRADE CENTRE password",
    title: "Reset your password",
    preheader: "Use the secure link in this email to choose a new password.",
    message: "We received a request to reset your password. Use the secure button below to choose a new one.",
    actionLabel: "Reset password",
    securityNote: "If you did not request a password reset, ignore this email and your password will remain unchanged.",
  },
  "password-changed": {
    subject: "Your ALPHA TRADE CENTRE password was changed",
    title: "Password changed successfully",
    preheader: "Your Alpha Trade Centre account password has been updated.",
    message: "Your password was changed successfully.",
    securityNote: "If you did not make this change, contact Alpha Trade Centre immediately and secure your account.",
  },
  "new-session": {
    subject: "New ALPHA TRADE CENTRE sign-in",
    title: "New account sign-in",
    preheader: "A new session was created for your Alpha Trade Centre account.",
    message: "A new session was created for your account.",
    securityNote: "If this was not you, change your password immediately and contact Alpha Trade Centre.",
  },
  "application-received": {
    subject: "Your ALPHA TRADE CENTRE application was received",
    title: "Application received",
    preheader: "Your buyer application is now awaiting review.",
    message: "Thank you for applying for an Alpha Trade Centre buyer account. Your application is now waiting for administrator approval.",
  },
  "application-approved": {
    subject: "Your ALPHA TRADE CENTRE account is approved",
    title: "Your buyer account is approved",
    preheader: "Your Alpha Trade Centre buyer account is ready to use.",
    message: "Your buyer account has been approved. You can now sign in, browse the wholesale catalogue, and place orders.",
    actionLabel: "Open buyer portal",
    defaultAction: "buyer-portal",
  },
  "application-rejected": {
    subject: "Update about your ALPHA TRADE CENTRE application",
    title: "Application status update",
    preheader: "There is an update about your Alpha Trade Centre buyer application.",
    message: "Your buyer application was not approved at this time. Any available decision details are shown below.",
  },
  "account-suspended": {
    subject: "Your ALPHA TRADE CENTRE account is suspended",
    title: "Account access suspended",
    preheader: "Your Alpha Trade Centre portal access has been suspended.",
    message: "Your portal access has been suspended. Review the available details below and contact Alpha Trade Centre if you need assistance.",
    securityNote: "Access remains unavailable until an administrator reactivates the account.",
  },
  "account-reactivated": {
    subject: "Your ALPHA TRADE CENTRE account is active again",
    title: "Account access restored",
    preheader: "Your Alpha Trade Centre buyer account has been reactivated.",
    message: "Your portal access has been reactivated. You can sign in and continue using your buyer account.",
    actionLabel: "Open buyer portal",
    defaultAction: "buyer-portal",
  },
  "order-confirmation": {
    subject: "Your ALPHA TRADE CENTRE order was received",
    title: "Order received",
    preheader: "Your wholesale order has been submitted for review.",
    message: "Thank you for your order. Our team has received it and will review and confirm it shortly.",
    actionLabel: "View order history",
    defaultAction: "order-history",
  },
  "order-status-update": {
    subject: "Your ALPHA TRADE CENTRE order status changed",
    title: "Order status updated",
    preheader: "There is a new update for your wholesale order.",
    message: "The status of your order has changed. The latest available details are shown below.",
    actionLabel: "View order history",
    defaultAction: "order-history",
  },
  "admin-order-submitted": {
    subject: "New wholesale order submitted for review",
    title: "New order received",
    preheader: "A new wholesale order has been submitted by a buyer and requires review.",
    message: "A buyer has submitted a new wholesale order awaiting administrative approval and processing.",
    actionLabel: "Open Admin Console",
  },
  "admin-order-cancelled": {
    subject: "A wholesale order was cancelled by the buyer",
    title: "Order cancelled by buyer",
    preheader: "An order has been cancelled by the buyer before approval.",
    message: "The buyer has cancelled their submitted order. Any inventory reservations have been released.",
    actionLabel: "Open Admin Console",
  },
  "super-admin-otp": {
    subject: "Your ALPHA TRADE CENTRE Super Admin verification code",
    title: "Super Admin verification",
    preheader: "Use your six-digit Super Admin verification code within five minutes.",
    message: "Use the verification code below to continue to the Super Admin Portal. This code expires in five minutes.",
    securityNote: "Never share this code. Alpha Trade Centre administrators will never ask you to disclose it.",
  },
  "admin-otp": {
    subject: "Your ALPHA TRADE CENTRE Admin verification code",
    title: "Admin verification",
    preheader: "Use your six-digit Admin verification code within five minutes.",
    message: "Use the verification code below to continue to the Admin Console. This code expires in five minutes.",
    securityNote: "Never share this code. Alpha Trade Centre administrators will never ask you to disclose it.",
  },
  "mfa-reset": {
    subject: "Your ALPHA TRADE CENTRE MFA was reset",
    title: "Multi-factor authentication reset",
    preheader: "The MFA methods on your Alpha Trade Centre account were reset.",
    message: "Your authenticator and backup codes were reset by a Super Administrator. Sign in and set up MFA again before accessing administrator features.",
    securityNote: "If you did not expect this reset, contact Alpha Trade Centre immediately.",
  },
  "promo-new-products": {
    subject: "New products have arrived at ALPHA TRADE CENTRE",
    title: "New products just landed",
    preheader: "Fresh wholesale inventory is now available on the Alpha Trade Centre portal.",
    message: "We are excited to announce that new products have arrived and are now available for wholesale ordering on the Alpha Trade Centre portal. Browse the latest additions and stock up today.",
    actionLabel: "Shop New Arrivals",
    defaultAction: "buyer-portal",
  },
  "promo-promotional-offers": {
    subject: "Exclusive promotional offers are live at ALPHA TRADE CENTRE",
    title: "Exclusive offers just for you",
    preheader: "Special promotional deals are now live on the Alpha Trade Centre portal.",
    message: "Don't miss out on our latest exclusive promotional offers available now on the Alpha Trade Centre portal. Log in to discover special deals curated for wholesale buyers like you.",
    actionLabel: "View Offers",
    defaultAction: "buyer-portal",
  },
};

const escapeHtml = (value: string): string => value
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#039;");

const escapeHtmlWithLineBreaks = (value: string): string => escapeHtml(value).replaceAll(/\r?\n/g, "<br>");

const stringValue = (value: string | number | undefined): string => value === undefined ? "" : String(value).trim();

const safeHeaderValue = (value: string): string => value.replaceAll(/[\r\n]+/g, " ").trim();

function safeWebUrl(value: string | undefined): string {
  if (!value) return "";
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : "";
  } catch {
    return "";
  }
}

function orderHistoryUrl(buyerPortalUrl: string): string {
  try {
    const url = new URL(buyerPortalUrl);
    url.searchParams.set("view", "buyer");
    url.searchParams.set("section", "orders");
    return url.toString();
  } catch {
    return "";
  }
}

function readableStatus(value: string): string {
  return value
    .replaceAll(/[_-]+/g, " ")
    .replaceAll(/\b\w/g, character => character.toUpperCase());
}

function templateDetails(template: MailTemplate, data: TemplateData): Array<[string, string]> {
  const businessName = stringValue(data.businessName);
  const orderNumber = stringValue(data.orderNumber);
  const status = stringValue(data.status);
  const reason = stringValue(data.reason);
  const businessTemplates = new Set<MailTemplate>([
    "application-received",
    "application-approved",
    "application-rejected",
    "account-suspended",
    "account-reactivated",
    "order-confirmation",
    "order-status-update",
  ]);
  const details: Array<[string, string]> = [];

  if (businessName && businessTemplates.has(template)) details.push(["Business account", businessName]);
  if (orderNumber && (template === "order-confirmation" || template === "order-status-update")) {
    details.push(["Order reference", orderNumber.startsWith("#") ? orderNumber : `#${orderNumber}`]);
  }
  if (status && template === "order-status-update") details.push(["Current status", readableStatus(status)]);
  if (reason && ["application-rejected", "account-suspended", "order-status-update"].includes(template)) {
    details.push(["Reason / update", reason]);
  }
  if (template === "admin-order-submitted") {
    if (businessName) details.push(["Business account", businessName]);
    if (orderNumber) details.push(["Order reference", orderNumber.startsWith("#") ? orderNumber : `#${orderNumber}`]);
    const totalAmount = stringValue(data.totalAmount);
    const currency = stringValue(data.currency) || "LKR";
    if (totalAmount) details.push(["Order total", `${currency} ${totalAmount}`]);
    const itemCount = stringValue(data.itemCount);
    if (itemCount) details.push(["Items count", itemCount]);
    const contactName = stringValue(data.contactName);
    if (contactName) details.push(["Contact person", contactName]);
    const deliveryAddress = stringValue(data.deliveryAddress);
    if (deliveryAddress) details.push(["Delivery address", deliveryAddress]);
  }
  if (template === "admin-order-cancelled") {
    if (businessName) details.push(["Business account", businessName]);
    if (orderNumber) details.push(["Order reference", orderNumber.startsWith("#") ? orderNumber : `#${orderNumber}`]);
    const totalAmount = stringValue(data.totalAmount);
    const currency = stringValue(data.currency) || "LKR";
    if (totalAmount) details.push(["Order total", `${currency} ${totalAmount}`]);
    if (reason) details.push(["Cancellation reason", reason]);
  }
  if (template === "promo-new-products" || template === "promo-promotional-offers") {
    const campaignLabel = template === "promo-new-products" ? "New Products Arrived" : "Promotional Offers";
    details.push(["Campaign", campaignLabel]);
    if (businessName) details.push(["For account", businessName]);
  }
  return details;
}

function actionUrlForTemplate(
  definition: TemplateDefinition,
  data: TemplateData,
  buyerPortalUrl: string,
): string {
  const suppliedUrl = safeWebUrl(stringValue(data.url));
  if (suppliedUrl) return suppliedUrl;
  if (definition.defaultAction === "buyer-portal") return buyerPortalUrl;
  if (definition.defaultAction === "order-history") return orderHistoryUrl(buyerPortalUrl);
  return "";
}

function dynamicSubject(template: MailTemplate, definition: TemplateDefinition, data: TemplateData): string {
  const orderNumber = safeHeaderValue(stringValue(data.orderNumber));
  const status = safeHeaderValue(stringValue(data.status));
  if (template === "order-confirmation" && orderNumber) {
    return `Order ${orderNumber.startsWith("#") ? orderNumber : `#${orderNumber}`} received | ALPHA TRADE CENTRE`;
  }
  if (template === "order-status-update" && orderNumber && status) {
    return `Order ${orderNumber.startsWith("#") ? orderNumber : `#${orderNumber}`}: ${readableStatus(status)} | ALPHA TRADE CENTRE`;
  }
  if (template === "admin-order-submitted" && orderNumber) {
    return `[New Order Alert] Order ${orderNumber.startsWith("#") ? orderNumber : `#${orderNumber}`} submitted | ALPHA TRADE CENTRE`;
  }
  if (template === "admin-order-cancelled" && orderNumber) {
    return `[Order Cancelled] Order ${orderNumber.startsWith("#") ? orderNumber : `#${orderNumber}`} cancelled by buyer | ALPHA TRADE CENTRE`;
  }
  return definition.subject;
}

function detailsHtml(details: Array<[string, string]>): string {
  if (details.length === 0) return "";
  const rows = details.map(([label, value]) => `
    <tr>
      <td style="padding:7px 12px 7px 0;color:#697488;font-size:12px;line-height:18px;vertical-align:top;white-space:nowrap;">${escapeHtml(label)}</td>
      <td style="padding:7px 0;color:#171717;font-size:13px;font-weight:700;line-height:19px;vertical-align:top;overflow-wrap:anywhere;">${escapeHtmlWithLineBreaks(value)}</td>
    </tr>`).join("");
  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0;background:${BRAND_RED_SOFT};border-left:4px solid ${BRAND_RED};">
      <tr><td style="padding:14px 18px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">${rows}</table></td></tr>
    </table>`;
}

function codeHtml(code: string): string {
  if (!code) return "";
  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:26px 0;">
      <tr>
        <td align="center" style="padding:20px;background:${BRAND_RED_SOFT};border:1px solid #f4c6c8;border-radius:8px;">
          <div style="margin-bottom:8px;color:${BRAND_RED_DARK};font-size:11px;font-weight:700;letter-spacing:1.8px;text-transform:uppercase;">Verification code</div>
          <div style="color:${BRAND_BLACK};font-family:'Courier New',Courier,monospace;font-size:32px;font-weight:700;letter-spacing:8px;line-height:40px;">${escapeHtml(code)}</div>
        </td>
      </tr>
    </table>`;
}

function actionHtml(actionLabel: string | undefined, actionUrl: string): string {
  if (!actionLabel || !actionUrl) return "";
  const escapedUrl = escapeHtml(actionUrl);
  return `
    <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:28px 0 22px;">
      <tr>
        <td bgcolor="${BRAND_RED}" style="border-radius:6px;text-align:center;">
          <a href="${escapedUrl}" target="_blank" style="display:inline-block;padding:13px 22px;color:${BRAND_WHITE};font-size:14px;font-weight:700;line-height:20px;text-decoration:none;">${escapeHtml(actionLabel)}</a>
        </td>
      </tr>
    </table>
    <p style="margin:0 0 22px;color:#697488;font-size:11px;line-height:17px;">If the button does not work, copy and paste this link into your browser:<br><a href="${escapedUrl}" style="color:${BRAND_RED_DARK};text-decoration:underline;overflow-wrap:anywhere;">${escapedUrl}</a></p>`;
}

export function renderTemplate(
  template: MailTemplate,
  _to: string,
  data: TemplateData,
  context: MailBrandContext = {},
): RenderedMail {
  const definition = TEMPLATE_DEFINITIONS[template];
  const name = stringValue(data.name) || "there";
  const code = stringValue(data.code);
  const websiteUrl = safeWebUrl(context.websiteUrl) || DEFAULT_WEBSITE_URL;
  const buyerPortalUrl = safeWebUrl(context.buyerPortalUrl) || websiteUrl;
  const supportEmail = stringValue(context.supportEmail) || DEFAULT_SUPPORT_EMAIL;
  const currentYear = context.currentYear ?? new Date().getUTCFullYear();
  const details = templateDetails(template, data);
  const actionUrl = actionUrlForTemplate(definition, data, buyerPortalUrl);
  const detailText = details.map(([label, value]) => `${label}: ${value}`).join("\n");
  const codeText = code ? `\n\nVerification code: ${code}` : "";
  const actionText = definition.actionLabel && actionUrl ? `\n\n${definition.actionLabel}: ${actionUrl}` : "";
  const securityText = definition.securityNote ? `\n\nSecurity notice: ${definition.securityNote}` : "";
  const text = [
    definition.title,
    "",
    `Hello ${name},`,
    "",
    definition.message,
    detailText ? `\n${detailText}` : "",
    codeText,
    actionText,
    securityText,
    "",
    "Regards,",
    "Alpha Trade Centre",
    "",
    `${websiteUrl} | ${supportEmail}`,
    `© ${currentYear} Alpha Trade Centre. All rights reserved.`,
    "This is an automated transactional email sent about your account or order.",
  ].join("\n").replaceAll(/\n{3,}/g, "\n\n");

  const isPromo = template === "promo-new-products" || template === "promo-promotional-offers";
  const bannerUrl = isPromo ? safeWebUrl(stringValue(data.bannerUrl)) : "";
  const promoBannerHtml = bannerUrl
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0;"><tr><td style="border-radius:8px;overflow:hidden;"><a href="${escapeHtml(safeWebUrl(stringValue(data.linkUrl)) || buyerPortalUrl)}" target="_blank" style="display:block;line-height:0;"><img src="${escapeHtml(bannerUrl)}" width="100%" alt="Promotional banner" style="display:block;width:100%;max-width:100%;height:auto;border:0;border-radius:8px;"></a></td></tr></table>`
    : "";

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>${escapeHtml(definition.title)}</title>
  <style>@media only screen and (max-width:640px){.email-shell{width:100%!important}.email-pad{padding-left:22px!important;padding-right:22px!important}.email-title{font-size:25px!important;line-height:32px!important}}</style>
</head>
<body style="margin:0;padding:0;background:#f5f5f5;color:#171717;font-family:Arial,Helvetica,sans-serif;-webkit-text-size-adjust:100%;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;line-height:1px;font-size:1px;">${escapeHtml(definition.preheader)}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background:#f5f5f5;">
    <tr>
      <td align="center" style="padding:28px 12px;">
        <table role="presentation" width="620" cellspacing="0" cellpadding="0" border="0" class="email-shell" style="width:100%;max-width:620px;background:${BRAND_WHITE};border-top:6px solid ${BRAND_RED};box-shadow:0 8px 24px rgba(0,0,0,.08);">
          <tr>
            <td align="center" style="padding:26px 28px 22px;border-bottom:1px solid #e4e8ef;">
              <img src="cid:${MAIL_LOGO_CID}" width="96" height="93" alt="Alpha Trade Centre official logo" style="display:block;width:96px;max-width:96px;height:auto;border:0;outline:none;text-decoration:none;">
              <div style="margin-top:10px;color:${BRAND_BLACK};font-size:12px;font-weight:700;letter-spacing:2px;line-height:18px;">ALPHA TRADE CENTRE</div>
              <div style="margin-top:3px;color:${BRAND_RED_DARK};font-size:10px;font-weight:700;letter-spacing:1.2px;line-height:15px;text-transform:uppercase;">Secure trade portal</div>
            </td>
          </tr>
          <tr>
            <td class="email-pad" style="padding:36px 42px 34px;">
              <div style="margin-bottom:10px;color:${BRAND_RED_DARK};font-size:11px;font-weight:700;letter-spacing:1.5px;line-height:16px;text-transform:uppercase;">Official notification</div>
              <h1 class="email-title" style="margin:0 0 22px;color:${BRAND_BLACK};font-size:29px;font-weight:700;line-height:36px;">${escapeHtml(definition.title)}</h1>
              <p style="margin:0 0 16px;color:#171717;font-size:15px;line-height:24px;">Hello ${escapeHtml(name)},</p>
              <p style="margin:0;color:#3d4654;font-size:15px;line-height:24px;">${escapeHtml(definition.message)}</p>
              ${promoBannerHtml}
              ${detailsHtml(details)}
              ${codeHtml(code)}
              ${actionHtml(definition.actionLabel, actionUrl)}
              ${definition.securityNote ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0 0;"><tr><td style="padding:14px 16px;background:${BRAND_RED_SOFT};color:#651015;font-size:12px;line-height:19px;border-left:3px solid ${BRAND_RED_DARK};"><strong>Security notice:</strong> ${escapeHtml(definition.securityNote)}</td></tr></table>` : ""}
              <p style="margin:28px 0 0;color:#3d4654;font-size:14px;line-height:22px;">Regards,<br><strong style="color:${BRAND_BLACK};">Alpha Trade Centre</strong></p>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:24px 28px;background:${BRAND_BLACK};color:#d7d9dd;">
              <p style="margin:0 0 8px;font-size:12px;line-height:18px;overflow-wrap:anywhere;"><a href="${escapeHtml(websiteUrl)}" style="color:${BRAND_WHITE};font-weight:700;text-decoration:none;">alphatradecentre.com</a> • <a href="mailto:${escapeHtml(supportEmail)}" style="color:${BRAND_WHITE};font-weight:700;text-decoration:none;">${escapeHtml(supportEmail)}</a></p>
              <p style="margin:0 0 6px;color:#b8bdc5;font-size:10px;line-height:16px;">© ${currentYear} Alpha Trade Centre. All rights reserved.</p>
              <p style="margin:0;color:#8f959e;font-size:10px;line-height:16px;">This is an automated transactional email sent about your account or order.</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    subject: dynamicSubject(template, definition, data),
    text,
    html,
  };
}

export function isMailTemplate(value: unknown): value is MailTemplate {
  return typeof value === "string" && (MAIL_TEMPLATE_NAMES as readonly string[]).includes(value);
}
