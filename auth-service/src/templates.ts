export const MAIL_LOGO_CID = "alpha-trade-centre-logo";

export const MAIL_TEMPLATE_NAMES = [
  "catalog-staff-welcome",
  "verify-email",
  "buyer-verification-otp",
  "reset-password",
  "password-changed",
  "new-session",
  "application-received",
  "application-approved",
  "application-rejected",
  "account-suspended",
  "account-disabled",
  "account-reactivated",
  "order-confirmation",
  "order-status-update",
  "claim-notification",
  "stock-alert",
  "staff-low-stock",
  "admin-order-submitted",
  "admin-order-cancelled",
  "super-admin-otp",
  "admin-otp",
  "mfa-reset",
  "promo-new-products",
  "promo-promotional-offers",
  "feedback-notification",
  "image-enhancement-ready",
  "system-alert",
] as const;

export type MailTemplate = (typeof MAIL_TEMPLATE_NAMES)[number];
export type SupportedMailLocale = "en" | "si" | "ta";

type TemplateData = Record<string, string | number | null | undefined> & {
  language?: SupportedMailLocale | null;
};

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
  "catalog-staff-welcome": {
    subject: "Your ALPHA TRADE CENTRE Catalog Staff invitation",
    title: "Welcome to your Catalog Staff dashboard",
    preheader: "Sign in and choose your own password before accessing your dashboard.",
    message:
      "Your administrator has created your Catalog Staff account. Sign in using your email address and the temporary password below, verify the email OTP, then choose your own password. You can manage products, media and promotional banners.",
    actionLabel: "Sign in to your dashboard",
    securityNote:
      "Keep this temporary password private. You must replace it at your first sign-in.",
  },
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
    preheader: "Expires in 5 minutes.",
    message: "Expires in 5 minutes. Email sign-in needs the separate email verification link.",
    securityNote: "Never share this code.",
  },
  "reset-password": {
    subject: "Reset your ALPHA TRADE CENTRE password",
    title: "Reset your password",
    preheader: "Use the secure link in this email to choose a new password.",
    message:
      "We received a request to reset your password. Use the secure button below to choose a new one.",
    actionLabel: "Reset password",
    securityNote:
      "If you did not request a password reset, ignore this email and your password will remain unchanged.",
  },
  "password-changed": {
    subject: "Your ALPHA TRADE CENTRE password was changed",
    title: "Password changed successfully",
    preheader: "Your Alpha Trade Centre account password has been updated.",
    message: "Your password was changed successfully.",
    securityNote:
      "If you did not make this change, contact Alpha Trade Centre immediately and secure your account.",
  },
  "new-session": {
    subject: "New ALPHA TRADE CENTRE sign-in",
    title: "New account sign-in",
    preheader: "A new session was created for your Alpha Trade Centre account.",
    message: "A new session was created for your account.",
    securityNote:
      "If this was not you, change your password immediately and contact Alpha Trade Centre.",
  },
  "application-received": {
    subject: "Your ALPHA TRADE CENTRE application was received",
    title: "Application received",
    preheader: "Your buyer application is now awaiting review.",
    message:
      "Thank you for applying for an Alpha Trade Centre buyer account. Your application is now waiting for administrator approval.",
  },
  "application-approved": {
    subject: "Your ALPHA TRADE CENTRE account is approved",
    title: "Your buyer account is approved",
    preheader: "Your Alpha Trade Centre buyer account is ready to use.",
    message:
      "Your buyer account has been approved. You can now sign in, browse the wholesale catalogue, and place orders.",
    actionLabel: "Open buyer portal",
    defaultAction: "buyer-portal",
  },
  "application-rejected": {
    subject: "Update about your ALPHA TRADE CENTRE application",
    title: "Application status update",
    preheader: "There is an update about your Alpha Trade Centre buyer application.",
    message:
      "Your buyer application was not approved at this time. Any available decision details are shown below.",
  },
  "account-suspended": {
    subject: "Your ALPHA TRADE CENTRE account is suspended",
    title: "Account access suspended",
    preheader: "Your Alpha Trade Centre portal access has been suspended.",
    message:
      "Your portal access has been suspended. Review the available details below and contact Alpha Trade Centre if you need assistance.",
    securityNote: "Access remains unavailable until an administrator reactivates the account.",
  },
  "account-disabled": {
    subject: "Your ALPHA TRADE CENTRE account is unavailable",
    title: "Account access unavailable",
    preheader: "Your Alpha Trade Centre buyer account has been disabled.",
    message:
      "Your buyer account is currently unavailable. Review the details below and contact Alpha Trade Centre support if you need the decision reviewed.",
    securityNote: "Access remains unavailable until an administrator reactivates the account.",
  },
  "account-reactivated": {
    subject: "Your ALPHA TRADE CENTRE account is active again",
    title: "Account access restored",
    preheader: "Your Alpha Trade Centre buyer account has been reactivated.",
    message:
      "Your portal access has been reactivated. You can sign in and continue using your buyer account.",
    actionLabel: "Open buyer portal",
    defaultAction: "buyer-portal",
  },
  "order-confirmation": {
    subject: "Your ALPHA TRADE CENTRE order was received",
    title: "Order received",
    preheader: "Your wholesale order has been submitted for review.",
    message:
      "Thank you for your order. Our team has received it and will review and confirm it shortly.",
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
  "claim-notification": {
    subject: "Your ALPHA TRADE CENTRE order claim was updated",
    title: "Order claim update",
    preheader: "There is an update for your replacement or damaged-item claim.",
    message: "Your order claim has been received or updated. The latest details are shown below.",
    actionLabel: "View order history",
    defaultAction: "order-history",
  },
  "staff-low-stock": {
    subject: "Low stock alert",
    title: "Low stock alert",
    preheader: "An explicitly selected Admin stock alert.",
    message:
      "A product crossed its configured low-stock threshold. Review the current inventory before taking action.",
  },
  "stock-alert": {
    subject: "ALPHA TRADE CENTRE product is back in stock",
    title: "Product back in stock",
    preheader: "A product you requested is available again.",
    message:
      "The product you requested is available again. Open the buyer portal to place an order.",
    actionLabel: "Open buyer portal",
    defaultAction: "buyer-portal",
  },
  "admin-order-submitted": {
    subject: "New wholesale order submitted for review",
    title: "New order received",
    preheader: "A new wholesale order has been submitted by a buyer and requires review.",
    message:
      "A buyer has submitted a new wholesale order awaiting administrative approval and processing.",
    actionLabel: "Open Admin Console",
  },
  "admin-order-cancelled": {
    subject: "A wholesale order was cancelled by the buyer",
    title: "Order cancelled by buyer",
    preheader: "An order has been cancelled by the buyer before approval.",
    message:
      "The buyer has cancelled their submitted order. Any inventory reservations have been released.",
    actionLabel: "Open Admin Console",
  },
  "super-admin-otp": {
    subject: "Your ALPHA TRADE CENTRE Super Admin verification code",
    title: "Super Admin verification",
    preheader: "Expires in 5 minutes.",
    message: "Expires in 5 minutes.",
    securityNote: "Never share this code.",
  },
  "admin-otp": {
    subject: "Your ALPHA TRADE CENTRE Admin verification code",
    title: "Admin verification",
    preheader: "Expires in 5 minutes.",
    message: "Expires in 5 minutes.",
    securityNote: "Never share this code.",
  },
  "mfa-reset": {
    subject: "Your ALPHA TRADE CENTRE MFA was reset",
    title: "Multi-factor authentication reset",
    preheader: "The MFA methods on your Alpha Trade Centre account were reset.",
    message:
      "Your authenticator and backup codes were reset by a Super Administrator. Sign in and set up MFA again before accessing administrator features.",
    securityNote: "If you did not expect this reset, contact Alpha Trade Centre immediately.",
  },
  "promo-new-products": {
    subject: "New products have arrived at ALPHA TRADE CENTRE",
    title: "New products just landed",
    preheader: "Fresh wholesale inventory is now available on the Alpha Trade Centre portal.",
    message:
      "We are excited to announce that new products have arrived and are now available for wholesale ordering on the Alpha Trade Centre portal. Browse the latest additions and stock up today.",
    actionLabel: "Shop New Arrivals",
    defaultAction: "buyer-portal",
  },
  "promo-promotional-offers": {
    subject: "Exclusive promotional offers are live at ALPHA TRADE CENTRE",
    title: "Exclusive offers just for you",
    preheader: "Special promotional deals are now live on the Alpha Trade Centre portal.",
    message:
      "Don't miss out on our latest exclusive promotional offers available now on the Alpha Trade Centre portal. Log in to discover special deals curated for wholesale buyers like you.",
    actionLabel: "View Offers",
    defaultAction: "buyer-portal",
  },
  "feedback-notification": {
    subject: "New portal feedback received",
    title: "Portal feedback received",
    preheader: "A new feedback submission requires Super Admin review.",
    message:
      "A feedback submission has been received from an Alpha Trade Centre portal user. Review the details below.",
    actionLabel: "Open feedback in Super Admin Portal",
  },
  "image-enhancement-ready": {
    subject: "Enhanced image ready for review | ALPHA TRADE CENTRE",
    title: "Enhanced image ready for review",
    preheader: "Compare the original and enhanced image in the Admin Console.",
    message:
      "Your queued image enhancement is complete. Compare both images below, then open the authenticated Admin Console to approve or reject the result.",
    actionLabel: "Open review in Admin Console",
  },
  "system-alert": {
    subject: "AlphaTradeCentre system alert",
    title: "Storage health requires attention",
    preheader: "An AlphaTradeCentre operational storage threshold changed.",
    message:
      "The automated storage monitor detected a health-state change. Review the verified details below and open Backup & Recovery for current operational status.",
    actionLabel: "Open Backup & Recovery",
  },
};

type LocalizedTemplateDefinition = Partial<Record<MailTemplate, TemplateDefinition>>;

const LOCALIZED_TEMPLATE_DEFINITIONS: Record<
  Exclude<SupportedMailLocale, "en">,
  LocalizedTemplateDefinition
> = {
  si: {
    "catalog-staff-welcome": {
      subject: "ඔබගේ ALPHA TRADE CENTRE කාර්ය මණ්ඩල ආරාධනය",
      title: "ඔබගේ නාමාවලි පුවරුවට සාදරයෙන් පිළිගනිමු",
      preheader: "පළමු පිවිසීමේදී ඔබගේම මුරපදයක් තෝරන්න.",
      message:
        "ඔබගේ පරිපාලක ගිණුම සාදා ඇත. පහත තාවකාලික මුරපදය සමඟ පිවිසී ඊමේල් OTP තහවුරු කර ඔබගේම මුරපදයක් තෝරන්න.",
      actionLabel: "ඔබගේ පුවරුවට පිවිසෙන්න",
      securityNote: "තාවකාලික මුරපදය රහසිගතව තබා පළමු පිවිසීමේදී වෙනස් කරන්න.",
    },
    "verify-email": {
      subject: "ඔබගේ ALPHA TRADE CENTRE ඊමේල් ලිපිනය සත්‍යාපනය කරන්න",
      title: "ඔබගේ ඊමේල් ලිපිනය සත්‍යාපනය කරන්න",
      preheader: "ඔබගේ ගිණුම ආරක්ෂා කිරීමට ඊමේල් ලිපිනය තහවුරු කරන්න.",
      message: "පිවිසීමට පෙර මෙම ඊමේල් ලිපිනය ඔබට අයත් බව තහවුරු කරන්න.",
      actionLabel: "ඊමේල් ලිපිනය සත්‍යාපනය කරන්න",
      securityNote: "ඔබ මෙම ගිණුම සාදා නොමැති නම්, මෙම පණිවිඩය නොසලකා හරින්න.",
    },
    "buyer-verification-otp": {
      subject: "ඔබගේ ALPHA TRADE CENTRE ගැනුම්කරු සත්‍යාපන කේතය",
      title: "ගැනුම්කරු ලියාපදිංචිය සම්පූර්ණ කරන්න",
      preheader: "මිනිත්තු 5කින් කල් ඉකුත් වේ.",
      message:
        "මිනිත්තු 5කින් කල් ඉකුත් වේ. ඊමේල් මගින් පිවිසීමට වෙනම ඊමේල් සත්‍යාපන සබැඳිය භාවිත කරන්න.",
      securityNote: "මෙම කේතය කිසිවෙකුට ලබා නොදෙන්න.",
    },
    "reset-password": {
      subject: "ඔබගේ ALPHA TRADE CENTRE මුරපදය නැවත සකසන්න",
      title: "මුරපදය නැවත සකසන්න",
      preheader: "මෙම ඊමේලයේ ඇති ආරක්ෂිත සබැඳිය භාවිත කර නව මුරපදයක් තෝරන්න.",
      message:
        "ඔබගේ මුරපදය නැවත සැකසීමට ඉල්ලීමක් ලැබී ඇත. නව මුරපදයක් තෝරා ගැනීමට පහත ආරක්ෂිත බොත්තම භාවිත කරන්න.",
      actionLabel: "මුරපදය නැවත සකසන්න",
      securityNote:
        "ඔබ මෙම ඉල්ලීම කර නොමැති නම්, මෙම පණිවිඩය නොසලකා හරින්න. ඔබගේ මුරපදය වෙනස් නොවේ.",
    },
    "password-changed": {
      subject: "ඔබගේ ALPHA TRADE CENTRE මුරපදය වෙනස් කර ඇත",
      title: "මුරපදය සාර්ථකව වෙනස් කර ඇත",
      preheader: "ඔබගේ ගිණුමේ මුරපදය යාවත්කාලීන කර ඇත.",
      message: "ඔබගේ මුරපදය සාර්ථකව වෙනස් කර ඇත.",
      securityNote: "ඔබ මෙම වෙනස සිදු නොකළේ නම්, වහාම ALPHA TRADE CENTRE අමතා ගිණුම ආරක්ෂා කරන්න.",
    },
    "new-session": {
      subject: "නව ALPHA TRADE CENTRE පිවිසුමක්",
      title: "නව ගිණුම් පිවිසුමක්",
      preheader: "ඔබගේ ගිණුම සඳහා නව සැසියක් සාදා ඇත.",
      message: "ඔබගේ ගිණුම සඳහා නව සැසියක් සාදා ඇත.",
      securityNote: "මෙය ඔබ නොවේ නම්, වහාම මුරපදය වෙනස් කර ALPHA TRADE CENTRE අමතන්න.",
    },
    "application-received": {
      subject: "ඔබගේ ALPHA TRADE CENTRE අයදුම්පත ලැබී ඇත",
      title: "අයදුම්පත ලැබී ඇත",
      preheader: "ඔබගේ ගැනුම්කරු අයදුම්පත දැන් සමාලෝචනය සඳහා බලා සිටී.",
      message:
        "ALPHA TRADE CENTRE ගැනුම්කරු ගිණුමක් සඳහා අයදුම් කිරීම ගැන ස්තුතියි. ඔබගේ අයදුම්පත දැන් Admin අනුමැතිය සඳහා බලා සිටී.",
    },
    "application-approved": {
      subject: "ඔබගේ ALPHA TRADE CENTRE ගිණුම අනුමත කර ඇත",
      title: "ඔබගේ ගැනුම්කරු ගිණුම අනුමත කර ඇත",
      preheader: "ඔබගේ ගැනුම්කරු ගිණුම භාවිත කිරීමට සූදානම්ය.",
      message:
        "ඔබගේ ගැනුම්කරු ගිණුම අනුමත කර ඇත. දැන් පිවිස තොග නාමාවලිය බලමින් ඇණවුම් ඉදිරිපත් කළ හැක.",
      actionLabel: "ගැනුම්කරු පෝර්ටලය විවෘත කරන්න",
      defaultAction: "buyer-portal",
    },
    "application-rejected": {
      subject: "ඔබගේ ALPHA TRADE CENTRE අයදුම්පත පිළිබඳ යාවත්කාලීනයක්",
      title: "අයදුම්පතේ තත්ත්ව යාවත්කාලීනය",
      preheader: "ඔබගේ ගැනුම්කරු අයදුම්පත පිළිබඳ නව තොරතුරක් ඇත.",
      message: "මෙවර ඔබගේ ගැනුම්කරු අයදුම්පත අනුමත කර නොමැත. ලබා දී ඇති තීරණ විස්තර පහතින් දැක්වේ.",
    },
    "account-suspended": {
      subject: "ඔබගේ ALPHA TRADE CENTRE ගිණුම අත්හිටුවා ඇත",
      title: "ගිණුම් ප්‍රවේශය අත්හිටුවා ඇත",
      preheader: "ඔබගේ පෝර්ටල ප්‍රවේශය අත්හිටුවා ඇත.",
      message:
        "ඔබගේ පෝර්ටල ප්‍රවේශය අත්හිටුවා ඇත. පහත විස්තර බලන්න; සහාය අවශ්‍ය නම් ALPHA TRADE CENTRE අමතන්න.",
      securityNote: "Admin කෙනෙකු ගිණුම නැවත සක්‍රීය කරන තුරු ප්‍රවේශය ලබාගත නොහැක.",
    },
    "account-disabled": {
      subject: "ඔබගේ ALPHA TRADE CENTRE ගිණුම අක්‍රීය කර ඇත",
      title: "ගිණුම් ප්‍රවේශය ලබාගත නොහැක",
      preheader: "ඔබගේ ගැනුම්කරු ගිණුම අක්‍රීය කර ඇත.",
      message:
        "ඔබගේ ගැනුම්කරු ගිණුම දැනට භාවිත කළ නොහැක. පහත විස්තර බලන්න; තීරණය නැවත සලකා බැලීමට අවශ්‍ය නම් ALPHA TRADE CENTRE සහාය අමතන්න.",
      securityNote: "Admin කෙනෙකු ගිණුම නැවත සක්‍රීය කරන තුරු ප්‍රවේශය ලබාගත නොහැක.",
    },
    "account-reactivated": {
      subject: "ඔබගේ ALPHA TRADE CENTRE ගිණුම නැවත සක්‍රීය කර ඇත",
      title: "ගිණුම් ප්‍රවේශය නැවත ලබා දී ඇත",
      preheader: "ඔබගේ ගැනුම්කරු ගිණුම නැවත සක්‍රීය කර ඇත.",
      message: "ඔබගේ පෝර්ටල ප්‍රවේශය නැවත සක්‍රීය කර ඇත. දැන් පිවිස ගැනුම්කරු ගිණුම භාවිත කළ හැක.",
      actionLabel: "ගැනුම්කරු පෝර්ටලය විවෘත කරන්න",
      defaultAction: "buyer-portal",
    },
    "order-confirmation": {
      subject: "ඔබගේ ALPHA TRADE CENTRE ඇණවුම ලැබී ඇත",
      title: "ඇණවුම ලැබී ඇත",
      preheader: "ඔබගේ තොග ඇණවුම සමාලෝචනය සඳහා ඉදිරිපත් කර ඇත.",
      message:
        "ඔබගේ ඇණවුම සඳහා ස්තුතියි. අපගේ කණ්ඩායම එය ලබාගෙන ඉක්මනින් සමාලෝචනය කර තහවුරු කරනු ඇත.",
      actionLabel: "ඇණවුම් ඉතිහාසය බලන්න",
      defaultAction: "order-history",
    },
    "order-status-update": {
      subject: "ඔබගේ ALPHA TRADE CENTRE ඇණවුමේ තත්ත්වය වෙනස් වී ඇත",
      title: "ඇණවුමේ තත්ත්වය යාවත්කාලීන කර ඇත",
      preheader: "ඔබගේ තොග ඇණවුම පිළිබඳ නව යාවත්කාලීනයක් ඇත.",
      message: "ඔබගේ ඇණවුමේ තත්ත්වය වෙනස් වී ඇත. ලබා ගත හැකි නවතම විස්තර පහතින් දැක්වේ.",
      actionLabel: "ඇණවුම් ඉතිහාසය බලන්න",
      defaultAction: "order-history",
    },
    "claim-notification": {
      subject: "ඔබගේ ALPHA TRADE CENTRE ඇණවුම් හිමිකම යාවත්කාලීන කර ඇත",
      title: "ඇණවුම් හිමිකම් යාවත්කාලීනය",
      preheader: "ඔබගේ ප්‍රතිස්ථාපන හෝ හානි වූ භාණ්ඩ හිමිකම පිළිබඳ යාවත්කාලීනයක් ඇත.",
      message: "ඔබගේ ඇණවුම් හිමිකම ලැබී හෝ යාවත්කාලීන කර ඇත. නවතම විස්තර පහතින් දැක්වේ.",
      actionLabel: "ඇණවුම් ඉතිහාසය බලන්න",
      defaultAction: "order-history",
    },
    "staff-low-stock": {
      subject: "අඩු තොග දැනුම්දීම",
      title: "අඩු තොග දැනුම්දීම",
      preheader: "තෝරාගත් පරිපාලකයෙකු සඳහා තොග දැනුම්දීමකි.",
      message:
        "නිෂ්පාදනයක් නියමිත අඩු තොග සීමාවට පැමිණ ඇත. පියවර ගැනීමට පෙර වත්මන් තොගය පරීක්ෂා කරන්න.",
    },
    "stock-alert": {
      subject: "ALPHA TRADE CENTRE නිෂ්පාදනය නැවත තොගයට පැමිණ ඇත",
      title: "නිෂ්පාදනය නැවත තොගයේ ඇත",
      preheader: "ඔබ ඉල්ලා සිටි නිෂ්පාදනය නැවත ලබා ගත හැක.",
      message:
        "ඔබ ඉල්ලා සිටි නිෂ්පාදනය නැවත ලබා ගත හැක. ඇණවුමක් කිරීමට ගැනුම්කරු පෝර්ටලය විවෘත කරන්න.",
      actionLabel: "ගැනුම්කරු පෝර්ටලය විවෘත කරන්න",
      defaultAction: "buyer-portal",
    },
    "admin-order-submitted": {
      subject: "සමාලෝචනය සඳහා නව තොග ඇණවුමක් ඉදිරිපත් කර ඇත",
      title: "නව ඇණවුමක් ලැබී ඇත",
      preheader: "ගැනුම්කරුවෙකු නව තොග ඇණවුමක් ඉදිරිපත් කර ඇති අතර එය සමාලෝචනය කළ යුතුය.",
      message: "ගැනුම්කරුවෙකු Admin අනුමැතිය සහ සැකසීම සඳහා නව තොග ඇණවුමක් ඉදිරිපත් කර ඇත.",
      actionLabel: "Admin Console විවෘත කරන්න",
    },
    "admin-order-cancelled": {
      subject: "ගැනුම්කරු තොග ඇණවුමක් අවලංගු කර ඇත",
      title: "ගැනුම්කරු ඇණවුම අවලංගු කර ඇත",
      preheader: "අනුමැතියට පෙර ගැනුම්කරුවෙකු ඇණවුමක් අවලංගු කර ඇත.",
      message: "ගැනුම්කරු තම ඉදිරිපත් කළ ඇණවුම අවලංගු කර ඇත. වෙන් කළ තොගය නිදහස් කර ඇත.",
      actionLabel: "Admin Console විවෘත කරන්න",
    },
    "super-admin-otp": {
      subject: "ඔබගේ ALPHA TRADE CENTRE Super Admin සත්‍යාපන කේතය",
      title: "Super Admin සත්‍යාපනය",
      preheader: "මිනිත්තු 5කින් කල් ඉකුත් වේ.",
      message: "මිනිත්තු 5කින් කල් ඉකුත් වේ.",
      securityNote: "මෙම කේතය කිසිවෙකුට ලබා නොදෙන්න.",
    },
    "admin-otp": {
      subject: "ඔබගේ ALPHA TRADE CENTRE Admin සත්‍යාපන කේතය",
      title: "Admin සත්‍යාපනය",
      preheader: "මිනිත්තු 5කින් කල් ඉකුත් වේ.",
      message: "මිනිත්තු 5කින් කල් ඉකුත් වේ.",
      securityNote: "මෙම කේතය කිසිවෙකුට ලබා නොදෙන්න.",
    },
    "mfa-reset": {
      subject: "ඔබගේ ALPHA TRADE CENTRE MFA නැවත සකසා ඇත",
      title: "බහු-සාධක සත්‍යාපනය නැවත සකසා ඇත",
      preheader: "ඔබගේ ගිණුමේ MFA ක්‍රම නැවත සකසා ඇත.",
      message:
        "Super Admin කෙනෙකු ඔබගේ සත්‍යාපකය සහ උපස්ථ කේත නැවත සකසා ඇත. Admin විශේෂාංග භාවිත කිරීමට පෙර නැවත පිවිස MFA සකසන්න.",
      securityNote: "මෙම වෙනස අනපේක්ෂිත නම්, වහාම ALPHA TRADE CENTRE අමතන්න.",
    },
    "promo-new-products": {
      subject: "ALPHA TRADE CENTRE වෙත නව නිෂ්පාදන පැමිණ ඇත",
      title: "නව නිෂ්පාදන පැමිණ ඇත",
      preheader: "නව තොග දැන් පෝර්ටලයේ ඇත.",
      message:
        "නව නිෂ්පාදන පැමිණ ඇති අතර දැන් තොග ඇණවුම් සඳහා ලබා ගත හැකි බව සතුටින් දන්වමු. නව එකතු කිරීම් බලන්න.",
      actionLabel: "නව නිෂ්පාදන බලන්න",
      defaultAction: "buyer-portal",
    },
    "promo-promotional-offers": {
      subject: "ALPHA TRADE CENTRE හි විශේෂ ප්‍රචාරණ දීමනා",
      title: "විශේෂ දීමනා දැන් ඇත",
      preheader: "විශේෂ ප්‍රචාරණ දීමනා පෝර්ටලයේ දැන් ලබා ගත හැක.",
      message:
        "තොග ගැනුම්කරුවන් සඳහා සකස් කළ නවතම විශේෂ දීමනා දැන් ලබා ගත හැක. පෝර්ටලයට පිවිස දීමනා බලන්න.",
      actionLabel: "දීමනා බලන්න",
      defaultAction: "buyer-portal",
    },
    "feedback-notification": {
      subject: "නව පෝර්ටල් ප්‍රතිචාරයක් ලැබී ඇත",
      title: "පෝර්ටල් ප්‍රතිචාරයක් ලැබී ඇත",
      preheader: "නව ප්‍රතිචාරයක් Super Admin සමාලෝචනය සඳහා ඇත.",
      message:
        "Alpha Trade Centre පෝර්ටල් පරිශීලකයෙකුගෙන් ප්‍රතිචාරයක් ලැබී ඇත. පහත විස්තර සමාලෝචනය කරන්න.",
      actionLabel: "Super Admin Portal හි ප්‍රතිචාරය විවෘත කරන්න",
    },
    "image-enhancement-ready": {
      subject: "වැඩිදියුණු කළ රූපය සමාලෝචනයට සූදානම්",
      title: "වැඩිදියුණු කළ රූපය සූදානම්",
      preheader: "මුල් සහ වැඩිදියුණු කළ රූපය Admin Console හි සසඳන්න.",
      message:
        "ඔබගේ පෝලිම්ගත රූප වැඩිදියුණු කිරීම සම්පූර්ණයි. රූප දෙක සසඳා, ප්‍රතිඵලය අනුමත කිරීමට හෝ ප්‍රතික්ෂේප කිරීමට ආරක්ෂිත Admin Console විවෘත කරන්න.",
      actionLabel: "Admin Console හි සමාලෝචනය කරන්න",
    },
    "system-alert": {
      subject: "AlphaTradeCentre පද්ධති දැනුම්දීම",
      title: "ගබඩා ධාරිතා තත්ත්වය පරීක්ෂා කරන්න",
      preheader: "AlphaTradeCentre මෙහෙයුම් ගබඩා සීමාවේ වෙනසක් සිදු වී ඇත.",
      message:
        "ස්වයංක්‍රීය ගබඩා නිරීක්ෂණය තත්ත්ව වෙනසක් හඳුනාගෙන ඇත. පහත තහවුරු කළ විස්තර බලන්න සහ වත්මන් මෙහෙයුම් තත්ත්වය සඳහා Backup & Recovery විවෘත කරන්න.",
      actionLabel: "Backup & Recovery විවෘත කරන්න",
    },
  },
  ta: {
    "catalog-staff-welcome": {
      subject: "உங்கள் ALPHA TRADE CENTRE பணியாளர் அழைப்பு",
      title: "உங்கள் பட்டியல் பணியாளர் முகப்பிற்கு வரவேற்கிறோம்",
      preheader: "முதல் உள்நுழைவில் உங்கள் சொந்த கடவுச்சொல்லைத் தேர்ந்தெடுக்கவும்.",
      message:
        "உங்கள் நிர்வாகி கணக்கை உருவாக்கியுள்ளார். கீழே உள்ள தற்காலிக கடவுச்சொல்லுடன் உள்நுழைந்து மின்னஞ்சல் OTP ஐ உறுதிப்படுத்தி உங்கள் சொந்த கடவுச்சொல்லைத் தேர்ந்தெடுக்கவும்.",
      actionLabel: "உங்கள் முகப்பில் உள்நுழையவும்",
      securityNote: "தற்காலிக கடவுச்சொல்லை ரகசியமாக வைத்திருந்து முதல் உள்நுழைவில் மாற்றவும்.",
    },
    "verify-email": {
      subject: "உங்கள் ALPHA TRADE CENTRE மின்னஞ்சலைச் சரிபார்க்கவும்",
      title: "மின்னஞ்சல் முகவரியைச் சரிபார்க்கவும்",
      preheader: "உங்கள் கணக்கைப் பாதுகாக்க மின்னஞ்சல் முகவரியை உறுதிப்படுத்தவும்.",
      message: "உள்நுழைவதற்கு முன் இந்த மின்னஞ்சல் முகவரி உங்களுடையது என்பதை உறுதிப்படுத்தவும்.",
      actionLabel: "மின்னஞ்சலைச் சரிபார்க்கவும்",
      securityNote:
        "இந்தக் கணக்கை நீங்கள் உருவாக்கவில்லை என்றால், இந்த மின்னஞ்சலைப் புறக்கணிக்கலாம்.",
    },
    "buyer-verification-otp": {
      subject: "உங்கள் ALPHA TRADE CENTRE வாங்குபவர் சரிபார்ப்புக் குறியீடு",
      title: "வாங்குபவர் பதிவை முடிக்கவும்",
      preheader: "5 நிமிடங்களில் காலாவதியாகும்.",
      message:
        "5 நிமிடங்களில் காலாவதியாகும். மின்னஞ்சல் மூலம் உள்நுழைய தனி மின்னஞ்சல் சரிபார்ப்பு இணைப்பைப் பயன்படுத்தவும்.",
      securityNote: "இந்தக் குறியீட்டை யாரிடமும் பகிர வேண்டாம்.",
    },
    "reset-password": {
      subject: "உங்கள் ALPHA TRADE CENTRE கடவுச்சொல்லை மீட்டமைக்கவும்",
      title: "கடவுச்சொல்லை மீட்டமைக்கவும்",
      preheader:
        "இந்த மின்னஞ்சலில் உள்ள பாதுகாப்பான இணைப்பைப் பயன்படுத்தி புதிய கடவுச்சொல்லைத் தேர்ந்தெடுக்கவும்.",
      message:
        "உங்கள் கடவுச்சொல்லை மீட்டமைக்கக் கோரிக்கை வந்துள்ளது. புதிய கடவுச்சொல்லைத் தேர்ந்தெடுக்க கீழுள்ள பாதுகாப்பான பொத்தானைப் பயன்படுத்தவும்.",
      actionLabel: "கடவுச்சொல்லை மீட்டமைக்கவும்",
      securityNote:
        "இந்தக் கோரிக்கையை நீங்கள் செய்யவில்லை என்றால், இந்த மின்னஞ்சலைப் புறக்கணிக்கவும்; உங்கள் கடவுச்சொல் மாற்றப்படாது.",
    },
    "password-changed": {
      subject: "உங்கள் ALPHA TRADE CENTRE கடவுச்சொல் மாற்றப்பட்டது",
      title: "கடவுச்சொல் வெற்றிகரமாக மாற்றப்பட்டது",
      preheader: "உங்கள் கணக்கின் கடவுச்சொல் புதுப்பிக்கப்பட்டுள்ளது.",
      message: "உங்கள் கடவுச்சொல் வெற்றிகரமாக மாற்றப்பட்டது.",
      securityNote:
        "இந்த மாற்றத்தை நீங்கள் செய்யவில்லை என்றால், உடனடியாக ALPHA TRADE CENTRE-ஐத் தொடர்புகொண்டு கணக்கைப் பாதுகாக்கவும்.",
    },
    "new-session": {
      subject: "புதிய ALPHA TRADE CENTRE உள்நுழைவு",
      title: "புதிய கணக்கு உள்நுழைவு",
      preheader: "உங்கள் கணக்கிற்கு புதிய அமர்வு உருவாக்கப்பட்டது.",
      message: "உங்கள் கணக்கிற்கு புதிய அமர்வு உருவாக்கப்பட்டது.",
      securityNote:
        "இது நீங்கள் இல்லையெனில், உடனடியாக கடவுச்சொல்லை மாற்றி ALPHA TRADE CENTRE-ஐத் தொடர்புகொள்ளவும்.",
    },
    "application-received": {
      subject: "உங்கள் ALPHA TRADE CENTRE விண்ணப்பம் பெறப்பட்டது",
      title: "விண்ணப்பம் பெறப்பட்டது",
      preheader: "உங்கள் வாங்குபவர் விண்ணப்பம் இப்போது பரிசீலனைக்காக காத்திருக்கிறது.",
      message:
        "ALPHA TRADE CENTRE வாங்குபவர் கணக்கிற்கு விண்ணப்பித்ததற்கு நன்றி. உங்கள் விண்ணப்பம் இப்போது Admin அங்கீகாரத்திற்காக காத்திருக்கிறது.",
    },
    "application-approved": {
      subject: "உங்கள் ALPHA TRADE CENTRE கணக்கு அங்கீகரிக்கப்பட்டது",
      title: "உங்கள் வாங்குபவர் கணக்கு அங்கீகரிக்கப்பட்டது",
      preheader: "உங்கள் வாங்குபவர் கணக்கு பயன்படுத்தத் தயாராக உள்ளது.",
      message:
        "உங்கள் வாங்குபவர் கணக்கு அங்கீகரிக்கப்பட்டது. இப்போது உள்நுழைந்து மொத்த விற்பனைப் பட்டியலைப் பார்த்து ஆர்டர்களைச் சமர்ப்பிக்கலாம்.",
      actionLabel: "வாங்குபவர் போர்டலைத் திறக்கவும்",
      defaultAction: "buyer-portal",
    },
    "application-rejected": {
      subject: "உங்கள் ALPHA TRADE CENTRE விண்ணப்பம் குறித்த புதுப்பிப்பு",
      title: "விண்ணப்ப நிலை புதுப்பிப்பு",
      preheader: "உங்கள் வாங்குபவர் விண்ணப்பம் குறித்த புதிய தகவல் உள்ளது.",
      message:
        "இந்த நேரத்தில் உங்கள் வாங்குபவர் விண்ணப்பம் அனுமதிக்கப்படவில்லை. கிடைக்கும் முடிவு விவரங்கள் கீழே காட்டப்பட்டுள்ளன.",
    },
    "account-suspended": {
      subject: "உங்கள் ALPHA TRADE CENTRE கணக்கு இடைநிறுத்தப்பட்டுள்ளது",
      title: "கணக்கு அணுகல் இடைநிறுத்தப்பட்டது",
      preheader: "உங்கள் போர்டல் அணுகல் இடைநிறுத்தப்பட்டுள்ளது.",
      message:
        "உங்கள் போர்டல் அணுகல் இடைநிறுத்தப்பட்டுள்ளது. கீழே உள்ள விவரங்களைப் பார்த்து, உதவி தேவைப்பட்டால் ALPHA TRADE CENTRE-ஐத் தொடர்புகொள்ளவும்.",
      securityNote: "Admin கணக்கை மீண்டும் செயல்படுத்தும் வரை அணுகல் கிடைக்காது.",
    },
    "account-disabled": {
      subject: "உங்கள் ALPHA TRADE CENTRE கணக்கு முடக்கப்பட்டுள்ளது",
      title: "கணக்கு அணுகல் கிடைக்கவில்லை",
      preheader: "உங்கள் வாங்குபவர் கணக்கு முடக்கப்பட்டுள்ளது.",
      message:
        "உங்கள் வாங்குபவர் கணக்கு தற்போது பயன்படுத்த முடியாது. கீழே உள்ள விவரங்களைப் பார்த்து, முடிவை மறுபரிசீலனை செய்ய விரும்பினால் ALPHA TRADE CENTRE உதவியைத் தொடர்புகொள்ளவும்.",
      securityNote: "Admin கணக்கை மீண்டும் செயல்படுத்தும் வரை அணுகல் கிடைக்காது.",
    },
    "account-reactivated": {
      subject: "உங்கள் ALPHA TRADE CENTRE கணக்கு மீண்டும் செயல்படுத்தப்பட்டது",
      title: "கணக்கு அணுகல் மீட்டமைக்கப்பட்டது",
      preheader: "உங்கள் வாங்குபவர் கணக்கு மீண்டும் செயல்படுத்தப்பட்டது.",
      message:
        "உங்கள் போர்டல் அணுகல் மீண்டும் செயல்படுத்தப்பட்டது. உள்நுழைந்து வாங்குபவர் கணக்கைத் தொடரலாம்.",
      actionLabel: "வாங்குபவர் போர்டலைத் திறக்கவும்",
      defaultAction: "buyer-portal",
    },
    "order-confirmation": {
      subject: "உங்கள் ALPHA TRADE CENTRE ஆர்டர் பெறப்பட்டது",
      title: "ஆர்டர் பெறப்பட்டது",
      preheader: "உங்கள் மொத்த விற்பனை ஆர்டர் பரிசீலனைக்காக சமர்ப்பிக்கப்பட்டுள்ளது.",
      message:
        "உங்கள் ஆர்டருக்கு நன்றி. எங்கள் குழு அதை பெற்றுள்ளது; விரைவில் பரிசீலித்து உறுதிப்படுத்தும்.",
      actionLabel: "ஆர்டர் வரலாற்றைப் பார்க்கவும்",
      defaultAction: "order-history",
    },
    "order-status-update": {
      subject: "உங்கள் ALPHA TRADE CENTRE ஆர்டர் நிலை மாறியுள்ளது",
      title: "ஆர்டர் நிலை புதுப்பிக்கப்பட்டது",
      preheader: "உங்கள் மொத்த விற்பனை ஆர்டர் குறித்த புதிய புதுப்பிப்பு உள்ளது.",
      message:
        "உங்கள் ஆர்டரின் நிலை மாறியுள்ளது. கிடைக்கும் சமீபத்திய விவரங்கள் கீழே காட்டப்பட்டுள்ளன.",
      actionLabel: "ஆர்டர் வரலாற்றைப் பார்க்கவும்",
      defaultAction: "order-history",
    },
    "claim-notification": {
      subject: "உங்கள் ALPHA TRADE CENTRE ஆர்டர் கோரிக்கை புதுப்பிக்கப்பட்டது",
      title: "ஆர்டர் கோரிக்கை புதுப்பிப்பு",
      preheader: "உங்கள் மாற்று அல்லது சேதமடைந்த பொருள் கோரிக்கை குறித்த புதுப்பிப்பு உள்ளது.",
      message:
        "உங்கள் ஆர்டர் கோரிக்கை பெறப்பட்டது அல்லது புதுப்பிக்கப்பட்டது. சமீபத்திய விவரங்கள் கீழே உள்ளன.",
      actionLabel: "ஆர்டர் வரலாற்றைப் பார்க்கவும்",
      defaultAction: "order-history",
    },
    "staff-low-stock": {
      subject: "குறைந்த கையிருப்பு அறிவிப்பு",
      title: "குறைந்த கையிருப்பு அறிவிப்பு",
      preheader: "தேர்ந்தெடுக்கப்பட்ட நிர்வாகிக்கான கையிருப்பு அறிவிப்பு.",
      message:
        "ஒரு பொருள் நிர்ணயிக்கப்பட்ட குறைந்த கையிருப்பு வரம்பை எட்டியுள்ளது. நடவடிக்கை எடுக்கும் முன் தற்போதைய கையிருப்பைச் சரிபார்க்கவும்.",
    },
    "stock-alert": {
      subject: "ALPHA TRADE CENTRE தயாரிப்பு மீண்டும் கையிருப்பில் உள்ளது",
      title: "தயாரிப்பு மீண்டும் கையிருப்பில் உள்ளது",
      preheader: "நீங்கள் கேட்ட தயாரிப்பு மீண்டும் கிடைக்கிறது.",
      message:
        "நீங்கள் கேட்ட தயாரிப்பு மீண்டும் கிடைக்கிறது. ஆர்டர் செய்ய வாங்குபவர் போர்டலைத் திறக்கவும்.",
      actionLabel: "வாங்குபவர் போர்டலைத் திறக்கவும்",
      defaultAction: "buyer-portal",
    },
    "admin-order-submitted": {
      subject: "பரிசீலனைக்காக புதிய மொத்த விற்பனை ஆர்டர் சமர்ப்பிக்கப்பட்டது",
      title: "புதிய ஆர்டர் பெறப்பட்டது",
      preheader: "ஒரு வாங்குபவர் பரிசீலனை தேவைப்படும் புதிய ஆர்டரைச் சமர்ப்பித்துள்ளார்.",
      message:
        "ஒரு வாங்குபவர் Admin அனுமதி மற்றும் செயலாக்கத்திற்காக புதிய மொத்த விற்பனை ஆர்டரைச் சமர்ப்பித்துள்ளார்.",
      actionLabel: "Admin Console-ஐத் திறக்கவும்",
    },
    "admin-order-cancelled": {
      subject: "வாங்குபவர் மொத்த விற்பனை ஆர்டரை ரத்து செய்துள்ளார்",
      title: "வாங்குபவரால் ஆர்டர் ரத்து செய்யப்பட்டது",
      preheader: "அனுமதிக்கு முன் வாங்குபவர் ஒரு ஆர்டரை ரத்து செய்துள்ளார்.",
      message:
        "வாங்குபவர் சமர்ப்பித்த ஆர்டரை ரத்து செய்துள்ளார். ஒதுக்கப்பட்ட கையிருப்பு விடுவிக்கப்பட்டது.",
      actionLabel: "Admin Console-ஐத் திறக்கவும்",
    },
    "super-admin-otp": {
      subject: "உங்கள் ALPHA TRADE CENTRE Super Admin சரிபார்ப்புக் குறியீடு",
      title: "Super Admin சரிபார்ப்பு",
      preheader: "5 நிமிடங்களில் காலாவதியாகும்.",
      message: "5 நிமிடங்களில் காலாவதியாகும்.",
      securityNote: "இந்தக் குறியீட்டை யாரிடமும் பகிர வேண்டாம்.",
    },
    "admin-otp": {
      subject: "உங்கள் ALPHA TRADE CENTRE Admin சரிபார்ப்புக் குறியீடு",
      title: "Admin சரிபார்ப்பு",
      preheader: "5 நிமிடங்களில் காலாவதியாகும்.",
      message: "5 நிமிடங்களில் காலாவதியாகும்.",
      securityNote: "இந்தக் குறியீட்டை யாரிடமும் பகிர வேண்டாம்.",
    },
    "mfa-reset": {
      subject: "உங்கள் ALPHA TRADE CENTRE MFA மீட்டமைக்கப்பட்டது",
      title: "பல காரணி சரிபார்ப்பு மீட்டமைக்கப்பட்டது",
      preheader: "உங்கள் கணக்கிலுள்ள MFA முறைகள் மீட்டமைக்கப்பட்டன.",
      message:
        "Super Admin ஒருவர் உங்கள் authenticator மற்றும் backup codes-ஐ மீட்டமைத்துள்ளார். Admin அம்சங்களைப் பயன்படுத்துவதற்கு முன் உள்நுழைந்து MFA-ஐ மீண்டும் அமைக்கவும்.",
      securityNote:
        "இந்த மாற்றத்தை நீங்கள் எதிர்பார்க்கவில்லை என்றால், உடனடியாக ALPHA TRADE CENTRE-ஐத் தொடர்புகொள்ளவும்.",
    },
    "promo-new-products": {
      subject: "ALPHA TRADE CENTRE-க்கு புதிய தயாரிப்புகள் வந்துள்ளன",
      title: "புதிய தயாரிப்புகள் வந்துள்ளன",
      preheader: "புதிய மொத்த விற்பனை கையிருப்பு இப்போது போர்டலில் கிடைக்கிறது.",
      message:
        "புதிய தயாரிப்புகள் இப்போது மொத்த விற்பனை ஆர்டர்களுக்குக் கிடைக்கின்றன. சமீபத்திய சேர்த்தல்களைப் பார்க்கவும்.",
      actionLabel: "புதிய தயாரிப்புகளைப் பார்க்கவும்",
      defaultAction: "buyer-portal",
    },
    "promo-promotional-offers": {
      subject: "ALPHA TRADE CENTRE-இல் சிறப்பு பிரச்சார சலுகைகள்",
      title: "சிறப்பு சலுகைகள் இப்போது உள்ளன",
      preheader: "சிறப்பு பிரச்சார சலுகைகள் இப்போது போர்டலில் கிடைக்கின்றன.",
      message:
        "மொத்த வாங்குபவர்களுக்காகத் தேர்ந்தெடுக்கப்பட்ட சமீபத்திய சலுகைகள் இப்போது கிடைக்கின்றன. போர்டலில் உள்நுழைந்து சலுகைகளைப் பார்க்கவும்.",
      actionLabel: "சலுகைகளைப் பார்க்கவும்",
      defaultAction: "buyer-portal",
    },
    "feedback-notification": {
      subject: "புதிய போர்டல் கருத்து பெறப்பட்டது",
      title: "போர்டல் கருத்து பெறப்பட்டது",
      preheader: "புதிய கருத்தை Super Admin பரிசீலிக்க வேண்டும்.",
      message:
        "Alpha Trade Centre போர்டல் பயனரிடமிருந்து ஒரு கருத்து பெறப்பட்டுள்ளது. கீழுள்ள விவரங்களைப் பரிசீலிக்கவும்.",
      actionLabel: "Super Admin Portal-இல் கருத்தைத் திறக்கவும்",
    },
    "image-enhancement-ready": {
      subject: "மேம்படுத்தப்பட்ட படம் பரிசீலனைக்குத் தயாராக உள்ளது",
      title: "மேம்படுத்தப்பட்ட படம் தயாராக உள்ளது",
      preheader: "அசல் மற்றும் மேம்படுத்தப்பட்ட படத்தை Admin Console-இல் ஒப்பிடவும்.",
      message:
        "வரிசைப்படுத்தப்பட்ட பட மேம்பாடு முடிந்தது. இரண்டு படங்களையும் ஒப்பிட்டு, முடிவை அனுமதிக்க அல்லது நிராகரிக்க பாதுகாப்பான Admin Console-ஐத் திறக்கவும்.",
      actionLabel: "Admin Console-இல் பரிசீலிக்கவும்",
    },
    "system-alert": {
      subject: "AlphaTradeCentre கணினி அறிவிப்பு",
      title: "சேமிப்பக நிலையைச் சரிபார்க்கவும்",
      preheader: "AlphaTradeCentre செயல்பாட்டு சேமிப்பக வரம்பில் மாற்றம் ஏற்பட்டுள்ளது.",
      message:
        "தானியங்கி சேமிப்பக கண்காணிப்பு நிலை மாற்றத்தைக் கண்டறிந்துள்ளது. கீழுள்ள உறுதிப்படுத்தப்பட்ட விவரங்களைப் பார்த்து, தற்போதைய செயல்பாட்டு நிலைக்காக Backup & Recovery-ஐத் திறக்கவும்.",
      actionLabel: "Backup & Recovery-ஐத் திறக்கவும்",
    },
  },
};

function definitionForLocale(
  template: MailTemplate,
  language: SupportedMailLocale,
): TemplateDefinition {
  if (language === "en") return TEMPLATE_DEFINITIONS[template];
  return LOCALIZED_TEMPLATE_DEFINITIONS[language][template] ?? TEMPLATE_DEFINITIONS[template];
}

const escapeHtml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");

const escapeHtmlWithLineBreaks = (value: string): string =>
  escapeHtml(value).replaceAll(/\r?\n/g, "<br>");

const stringValue = (value: unknown): string => {
  if (typeof value !== "string" && typeof value !== "number") return "";
  if (typeof value === "number" && !Number.isFinite(value)) return "";
  const normalized = String(value).trim();
  return /^(?:null|undefined)$/i.test(normalized) ? "" : normalized;
};

const safeHeaderValue = (value: string): string =>
  Array.from(value, (character) => {
    const codePoint = character.charCodeAt(0);
    return codePoint <= 0x1f || (codePoint >= 0x7f && codePoint <= 0x9f) ? " " : character;
  })
    .join("")
    .trim();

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
    .replaceAll(/\b\w/g, (character) => character.toUpperCase());
}

function localizedStatus(value: string, language: SupportedMailLocale): string {
  const labels: Record<string, Record<SupportedMailLocale, string>> = {
    submitted: { en: "submitted", si: "ඉදිරිපත් කර ඇත", ta: "சமர்ப்பிக்கப்பட்டது" },
    approved: { en: "approved", si: "අනුමත කර ඇත", ta: "அங்கீகரிக்கப்பட்டது" },
    rejected: { en: "rejected", si: "ප්‍රතික්ෂේප කර ඇත", ta: "நிராகரிக்கப்பட்டது" },
    processing: { en: "processing", si: "සැකසෙමින් පවතී", ta: "செயலாக்கத்தில்" },
    dispatched: {
      en: "dispatched",
      si: "බෙදාහැරීමට පිටත් කර ඇත",
      ta: "விநியோகத்திற்காக அனுப்பப்பட்டுள்ளது",
    },
    shipped: {
      en: "shipped",
      si: "බෙදාහැරීමට පිටත් කර ඇත",
      ta: "விநியோகத்திற்காக அனுப்பப்பட்டுள்ளது",
    },
    delivered: { en: "delivered", si: "භාර දී ඇත", ta: "வழங்கப்பட்டுள்ளது" },
    cancelled: { en: "cancelled", si: "අවලංගු කර ඇත", ta: "ரத்து செய்யப்பட்டது" },
  };
  return labels[value]?.[language] ?? readableStatus(value);
}

type MailUiLabels = {
  buttonFallback: string;
  defaultRecipient: string;
  rightsReserved: string;
  originalImage: string;
  enhancedImage: string;
  reviewToApprove: string;
  reviewToReject: string;
  enhancementSecurity: string;
  feedbackReference: string;
  sourcePortal: string;
  category: string;
  status: string;
  submittedAt: string;
  subject: string;
  message: string;
  submittedBy: string;
  email: string;
  role: string;
  submitterUserId: string;
  page: string;
  screenshot: string;
  diagnosticJson: string;
  diagnosticEvents: string;
  clientRelease: string;
  severity: string;
  rootDiskUsage: string;
  diskAvailable: string;
  ciCacheUsage: string;
  checkedAt: string;
  recommendedAction: string;
  buyerPortal: string;
  adminPortal: string;
  portal: string;
  notAvailable: string;
  newStatus: string;
  unknown: string;
  order: string;
  product: string;
  feedbackSubjectPrefix: string;
  systemSubjectPrefix: string;
  storage: string;
  feedbackReceived: string;
  businessAccount: string;
  orderReference: string;
  currentStatus: string;
  reasonUpdate: string;
  orderTotal: string;
  itemsCount: string;
  contactPerson: string;
  deliveryAddress: string;
  cancellationReason: string;
  campaign: string;
  forAccount: string;
  greeting: string;
  regards: string;
  securityNotice: string;
  verificationCode: string;
  officialNotification: string;
  secureTradePortal: string;
  automatedFooter: string;
  logoAlt: string;
  promotionalBanner: string;
};

type MailFallbackCopy = {
  businessAccount: string;
  buyerAccount: string;
  missingStatus: string;
  missingOrderUpdate: string;
  missingDecisionReason: string;
  missingCancellationReason: string;
  missingOtp: string;
  missingSecureAction: string;
};

const MAIL_UI_LABELS: Record<SupportedMailLocale, MailUiLabels> = {
  en: {
    buttonFallback: "If the button does not work, copy and paste this link into your browser:",
    defaultRecipient: "there",
    rightsReserved: "All rights reserved.",
    originalImage: "Original image",
    enhancedImage: "Enhanced image",
    reviewToApprove: "Review to approve",
    reviewToReject: "Review to reject",
    enhancementSecurity:
      "For security, these buttons open the authenticated Admin Console. The decision is only saved after you confirm it there.",
    feedbackReference: "Feedback reference",
    sourcePortal: "Source portal",
    category: "Category",
    status: "Status",
    submittedAt: "Submitted at",
    subject: "Subject",
    message: "Message",
    submittedBy: "Submitted by",
    email: "Email",
    role: "Role",
    submitterUserId: "Submitter portal user ID",
    page: "Page",
    screenshot: "Screenshot",
    diagnosticJson: "Diagnostic JSON",
    diagnosticEvents: "Diagnostic events",
    clientRelease: "Client release",
    severity: "Severity",
    rootDiskUsage: "Root disk usage",
    diskAvailable: "Disk available",
    ciCacheUsage: "CI cache usage",
    checkedAt: "Checked at",
    recommendedAction: "Recommended action",
    buyerPortal: "Buyer Portal",
    adminPortal: "Admin Portal",
    portal: "Portal",
    notAvailable: "not available",
    newStatus: "new",
    unknown: "unknown",
    order: "Order",
    product: "Product",
    feedbackSubjectPrefix: "AlphaTradeCentre Feedback",
    systemSubjectPrefix: "AlphaTradeCentre System",
    storage: "Storage",
    feedbackReceived: "Feedback received",
    businessAccount: "Business account",
    orderReference: "Order reference",
    currentStatus: "Current status",
    reasonUpdate: "Reason / update",
    orderTotal: "Order total",
    itemsCount: "Items count",
    contactPerson: "Contact person",
    deliveryAddress: "Delivery address",
    cancellationReason: "Cancellation reason",
    campaign: "Campaign",
    forAccount: "For account",
    greeting: "Hello",
    regards: "Regards",
    securityNotice: "Security notice",
    verificationCode: "Verification code",
    officialNotification: "Official notification",
    secureTradePortal: "Secure trade portal",
    automatedFooter: "This is an automated transactional email sent about your account or order.",
    logoAlt: "Alpha Trade Centre official logo",
    promotionalBanner: "Promotional banner",
  },
  si: {
    buttonFallback: "බොත්තම ක්‍රියා නොකරන්නේ නම්, මෙම සබැඳිය බ්‍රවුසරයට පිටපත් කර අලවන්න:",
    defaultRecipient: "ඔබ",
    rightsReserved: "සියලු හිමිකම් ඇවිරිණි.",
    originalImage: "මුල් රූපය",
    enhancedImage: "වැඩිදියුණු කළ රූපය",
    reviewToApprove: "අනුමත කිරීමට සමාලෝචනය කරන්න",
    reviewToReject: "ප්‍රතික්ෂේප කිරීමට සමාලෝචනය කරන්න",
    enhancementSecurity:
      "ආරක්ෂාව සඳහා මෙම බොත්තම් සත්‍යාපිත Admin Console විවෘත කරයි. තීරණය එහිදී තහවුරු කළ පසුව පමණක් සුරැකේ.",
    feedbackReference: "ප්‍රතිචාර යොමුව",
    sourcePortal: "මූලාශ්‍ර පෝර්ටලය",
    category: "ප්‍රවර්ගය",
    status: "තත්ත්වය",
    submittedAt: "ඉදිරිපත් කළ වේලාව",
    subject: "විෂය",
    message: "පණිවිඩය",
    submittedBy: "ඉදිරිපත් කළේ",
    email: "ඊමේල්",
    role: "භූමිකාව",
    submitterUserId: "ඉදිරිපත් කළ පෝර්ටල් පරිශීලක ID",
    page: "පිටුව",
    screenshot: "තිරපිටපත",
    diagnosticJson: "Diagnostic JSON",
    diagnosticEvents: "Diagnostic සිදුවීම්",
    clientRelease: "Client release",
    severity: "බරපතළකම",
    rootDiskUsage: "Root disk භාවිතය",
    diskAvailable: "ලබාගත හැකි disk ඉඩ",
    ciCacheUsage: "CI cache භාවිතය",
    checkedAt: "පරීක්ෂා කළ වේලාව",
    recommendedAction: "නිර්දේශිත ක්‍රියාව",
    buyerPortal: "ගැනුම්කරු පෝර්ටලය",
    adminPortal: "Admin Portal",
    portal: "පෝර්ටලය",
    notAvailable: "ලබාගත නොහැක",
    newStatus: "නව",
    unknown: "නොදනී",
    order: "ඇණවුම",
    product: "නිෂ්පාදනය",
    feedbackSubjectPrefix: "AlphaTradeCentre ප්‍රතිචාරය",
    systemSubjectPrefix: "AlphaTradeCentre පද්ධතිය",
    storage: "ගබඩා",
    feedbackReceived: "ප්‍රතිචාරයක් ලැබී ඇත",
    businessAccount: "ව්‍යාපාර ගිණුම",
    orderReference: "ඇණවුම් යොමුව",
    currentStatus: "වත්මන් තත්ත්වය",
    reasonUpdate: "හේතුව / යාවත්කාලීනය",
    orderTotal: "ඇණවුම් එකතුව",
    itemsCount: "අයිතම ගණන",
    contactPerson: "සම්බන්ධතා පුද්ගලයා",
    deliveryAddress: "බෙදාහැරීමේ ලිපිනය",
    cancellationReason: "අවලංගු කිරීමේ හේතුව",
    campaign: "ප්‍රචාරණය",
    forAccount: "ගිණුම සඳහා",
    greeting: "ආයුබෝවන්",
    regards: "ස්තුතියි",
    securityNotice: "ආරක්ෂක දැනුම්දීම",
    verificationCode: "සත්‍යාපන කේතය",
    officialNotification: "නිල දැනුම්දීම",
    secureTradePortal: "ආරක්ෂිත වෙළඳ ද්වාරය",
    automatedFooter: "මෙය ඔබගේ ගිණුම හෝ ඇණවුම පිළිබඳ ස්වයංක්‍රීය ගනුදෙනු ඊමේල් පණිවිඩයකි.",
    logoAlt: "Alpha Trade Centre නිල ලාංඡනය",
    promotionalBanner: "ප්‍රචාරණ බැනරය",
  },
  ta: {
    buttonFallback:
      "பொத்தான் வேலை செய்யவில்லை என்றால், இந்த இணைப்பை உங்கள் உலாவியில் நகலெடுத்து ஒட்டவும்:",
    defaultRecipient: "உங்களுக்கு",
    rightsReserved: "அனைத்து உரிமைகளும் பாதுகாக்கப்பட்டவை.",
    originalImage: "அசல் படம்",
    enhancedImage: "மேம்படுத்தப்பட்ட படம்",
    reviewToApprove: "அனுமதிக்கப் பரிசீலிக்கவும்",
    reviewToReject: "நிராகரிக்கப் பரிசீலிக்கவும்",
    enhancementSecurity:
      "பாதுகாப்புக்காக, இந்தப் பொத்தான்கள் அங்கீகரிக்கப்பட்ட Admin Console-ஐத் திறக்கும். அங்கே உறுதிப்படுத்திய பிறகே முடிவு சேமிக்கப்படும்.",
    feedbackReference: "கருத்து குறிப்பு",
    sourcePortal: "மூல போர்டல்",
    category: "வகை",
    status: "நிலை",
    submittedAt: "சமர்ப்பித்த நேரம்",
    subject: "தலைப்பு",
    message: "செய்தி",
    submittedBy: "சமர்ப்பித்தவர்",
    email: "மின்னஞ்சல்",
    role: "பங்கு",
    submitterUserId: "சமர்ப்பித்த போர்டல் பயனர் ID",
    page: "பக்கம்",
    screenshot: "திரைப்பிடிப்பு",
    diagnosticJson: "Diagnostic JSON",
    diagnosticEvents: "Diagnostic events",
    clientRelease: "Client release",
    severity: "தீவிரம்",
    rootDiskUsage: "Root disk பயன்பாடு",
    diskAvailable: "கிடைக்கும் disk இடம்",
    ciCacheUsage: "CI cache பயன்பாடு",
    checkedAt: "சரிபார்த்த நேரம்",
    recommendedAction: "பரிந்துரைக்கப்படும் செயல்",
    buyerPortal: "வாங்குபவர் போர்டல்",
    adminPortal: "Admin Portal",
    portal: "போர்டல்",
    notAvailable: "கிடைக்கவில்லை",
    newStatus: "புதியது",
    unknown: "தெரியவில்லை",
    order: "ஆர்டர்",
    product: "தயாரிப்பு",
    feedbackSubjectPrefix: "AlphaTradeCentre கருத்து",
    systemSubjectPrefix: "AlphaTradeCentre கணினி",
    storage: "சேமிப்பகம்",
    feedbackReceived: "கருத்து பெறப்பட்டது",
    businessAccount: "வணிகக் கணக்கு",
    orderReference: "ஆர்டர் குறிப்பு",
    currentStatus: "தற்போதைய நிலை",
    reasonUpdate: "காரணம் / புதுப்பிப்பு",
    orderTotal: "ஆர்டர் மொத்தம்",
    itemsCount: "பொருட்களின் எண்ணிக்கை",
    contactPerson: "தொடர்பு நபர்",
    deliveryAddress: "விநியோக முகவரி",
    cancellationReason: "ரத்து காரணம்",
    campaign: "பிரச்சாரம்",
    forAccount: "கணக்கிற்காக",
    greeting: "வணக்கம்",
    regards: "நன்றி",
    securityNotice: "பாதுகாப்பு அறிவிப்பு",
    verificationCode: "சரிபார்ப்புக் குறியீடு",
    officialNotification: "அதிகாரப்பூர்வ அறிவிப்பு",
    secureTradePortal: "பாதுகாப்பான வர்த்தகத் தளம்",
    automatedFooter: "இது உங்கள் கணக்கு அல்லது ஆர்டர் தொடர்பான தானியங்கி பரிவர்த்தனை மின்னஞ்சல்.",
    logoAlt: "Alpha Trade Centre அதிகாரப்பூர்வ சின்னம்",
    promotionalBanner: "விளம்பர பேனர்",
  },
};

const MAIL_FALLBACK_COPY: Record<SupportedMailLocale, MailFallbackCopy> = {
  en: {
    businessAccount: "Your business account",
    buyerAccount: "Buyer account",
    missingStatus: "Status update available",
    missingOrderUpdate: "No additional update was provided.",
    missingDecisionReason: "Please contact Alpha Trade Centre for more information.",
    missingCancellationReason: "Cancelled by buyer",
    missingOtp: "The verification code is unavailable. Request a new code and try again.",
    missingSecureAction: "The secure link is unavailable. Start a new request and try again.",
  },
  si: {
    businessAccount: "ඔබගේ ව්‍යාපාර ගිණුම",
    buyerAccount: "ගැනුම්කරු ගිණුම",
    missingStatus: "තත්ත්ව යාවත්කාලීනය ලබා ගත හැක",
    missingOrderUpdate: "අමතර යාවත්කාලීනයක් ලබා දී නොමැත.",
    missingDecisionReason: "වැඩි විස්තර සඳහා Alpha Trade Centre අමතන්න.",
    missingCancellationReason: "ගැනුම්කරු විසින් අවලංගු කරන ලදී",
    missingOtp: "සත්‍යාපන කේතය ලබා ගත නොහැක. නව කේතයක් ඉල්ලා නැවත උත්සාහ කරන්න.",
    missingSecureAction: "ආරක්ෂිත සබැඳිය ලබා ගත නොහැක. නව ඉල්ලීමක් කර නැවත උත්සාහ කරන්න.",
  },
  ta: {
    businessAccount: "உங்கள் வணிகக் கணக்கு",
    buyerAccount: "வாங்குபவர் கணக்கு",
    missingStatus: "நிலை புதுப்பிப்பு கிடைக்கிறது",
    missingOrderUpdate: "கூடுதல் புதுப்பிப்பு வழங்கப்படவில்லை.",
    missingDecisionReason: "மேலும் தகவல்களுக்கு Alpha Trade Centre-ஐத் தொடர்புகொள்ளவும்.",
    missingCancellationReason: "வாங்குபவரால் ரத்து செய்யப்பட்டது",
    missingOtp:
      "சரிபார்ப்புக் குறியீடு கிடைக்கவில்லை. புதிய குறியீட்டைக் கோரி மீண்டும் முயற்சிக்கவும்.",
    missingSecureAction:
      "பாதுகாப்பான இணைப்பு கிடைக்கவில்லை. புதிய கோரிக்கையைச் செய்து மீண்டும் முயற்சிக்கவும்.",
  },
};

function templateDetails(
  template: MailTemplate,
  data: TemplateData,
  language: SupportedMailLocale,
): Array<[string, string]> {
  if (template === "catalog-staff-welcome")
    return [
      ["Email address", stringValue(data.email)],
      [
        "Temporary password",
        typeof data.temporaryPassword === "string" ? data.temporaryPassword : "",
      ],
    ];
  const labels = MAIL_UI_LABELS[language];
  const fallback = MAIL_FALLBACK_COPY[language];
  const businessName = stringValue(data.businessName);
  const orderNumber = stringValue(data.orderNumber);
  const status = stringValue(data.status);
  const reason = stringValue(data.reason);
  const businessTemplates = new Set<MailTemplate>([
    "application-received",
    "application-approved",
    "application-rejected",
    "account-suspended",
    "account-disabled",
    "account-reactivated",
    "order-confirmation",
    "order-status-update",
    "admin-order-submitted",
    "admin-order-cancelled",
    "claim-notification",
  ]);
  const details: Array<[string, string]> = [];

  if (businessTemplates.has(template)) {
    const adminTemplate =
      template === "admin-order-submitted" || template === "admin-order-cancelled";
    details.push([
      labels.businessAccount,
      businessName || (adminTemplate ? fallback.buyerAccount : fallback.businessAccount),
    ]);
  }
  if (
    orderNumber &&
    (template === "order-confirmation" ||
      template === "order-status-update" ||
      template === "claim-notification")
  ) {
    details.push([
      labels.orderReference,
      orderNumber.startsWith("#") ? orderNumber : `#${orderNumber}`,
    ]);
  }
  if (template === "order-status-update") {
    details.push([
      labels.currentStatus,
      status
        ? localizedStatus(status, language)
        : language === "en"
          ? readableStatus(fallback.missingStatus)
          : fallback.missingStatus,
    ]);
  }
  if (template === "claim-notification") {
    details.push([
      labels.currentStatus,
      status ? localizedStatus(status, language) : fallback.missingStatus,
    ]);
    details.push([labels.reasonUpdate, reason || fallback.missingOrderUpdate]);
  }
  if (template === "staff-low-stock") {
    const availableLabel =
      language === "ta"
        ? "கிடைக்கும் கையிருப்பு"
        : language === "si"
          ? "ලබා ගත හැකි තොගය"
          : "Available stock";
    const thresholdLabel =
      language === "ta"
        ? "எச்சரிக்கை வரம்பு"
        : language === "si"
          ? "දැනුම්දීමේ සීමාව"
          : "Alert threshold";
    details.push([labels.product, stringValue(data.productName)]);
    details.push([availableLabel, `${stringValue(data.available)} ${stringValue(data.unit)}`]);
    details.push([thresholdLabel, `${stringValue(data.threshold)} ${stringValue(data.unit)}`]);
  }
  if (template === "stock-alert") {
    const productName = stringValue(data.productName);
    if (productName) details.push([labels.product, productName]);
  }
  if (["application-rejected", "account-suspended", "account-disabled"].includes(template)) {
    details.push([labels.reasonUpdate, reason || fallback.missingDecisionReason]);
  }
  if (template === "order-status-update") {
    details.push([labels.reasonUpdate, reason || fallback.missingOrderUpdate]);
  }
  if (template === "admin-order-submitted") {
    if (orderNumber)
      details.push([
        labels.orderReference,
        orderNumber.startsWith("#") ? orderNumber : `#${orderNumber}`,
      ]);
    const totalAmount = stringValue(data.totalAmount);
    const currency = stringValue(data.currency) || "LKR";
    if (totalAmount) details.push([labels.orderTotal, `${currency} ${totalAmount}`]);
    const itemCount = stringValue(data.itemCount);
    if (itemCount) details.push([labels.itemsCount, itemCount]);
    const contactName = stringValue(data.contactName);
    if (contactName) details.push([labels.contactPerson, contactName]);
    const deliveryAddress = stringValue(data.deliveryAddress);
    if (deliveryAddress) details.push([labels.deliveryAddress, deliveryAddress]);
  }
  if (template === "admin-order-cancelled") {
    if (orderNumber)
      details.push([
        labels.orderReference,
        orderNumber.startsWith("#") ? orderNumber : `#${orderNumber}`,
      ]);
    const totalAmount = stringValue(data.totalAmount);
    const currency = stringValue(data.currency) || "LKR";
    if (totalAmount) details.push([labels.orderTotal, `${currency} ${totalAmount}`]);
    details.push([labels.cancellationReason, reason || fallback.missingCancellationReason]);
  }
  if (template === "promo-new-products" || template === "promo-promotional-offers") {
    const campaignLabel =
      template === "promo-new-products"
        ? language === "si"
          ? "නව නිෂ්පාදන"
          : language === "ta"
            ? "புதிய தயாரிப்புகள்"
            : "New Products Arrived"
        : language === "si"
          ? "ප්‍රචාරණ දීමනා"
          : language === "ta"
            ? "விளம்பரச் சலுகைகள்"
            : "Promotional Offers";
    details.push([labels.campaign, campaignLabel]);
    if (businessName) details.push([labels.forAccount, businessName]);
  }
  if (template === "feedback-notification") {
    const source = stringValue(data.sourcePortal);
    const sourceLabel =
      source === "buyer"
        ? labels.buyerPortal
        : source === "admin"
          ? labels.adminPortal
          : labels.portal;
    const category = readableStatus(stringValue(data.category) || "general");
    const feedbackId = stringValue(data.feedbackId);
    const submittedAt = stringValue(data.submittedAt);
    const feedbackSubject = stringValue(data.subject);
    const message = stringValue(data.message);
    const submitterName = stringValue(data.submitterName) || stringValue(data.name);
    const submitterEmail = stringValue(data.submitterEmail);
    const submitterRole = stringValue(data.submitterRole);
    const business = stringValue(data.businessName);
    const pagePath = stringValue(data.pagePath);
    const screenshotStatus = stringValue(data.screenshotStatus);
    const diagnosticsStatus = stringValue(data.diagnosticsStatus);
    const diagnosticEventCount = stringValue(data.diagnosticEventCount);
    const clientReleaseSha = stringValue(data.clientReleaseSha);
    const submitterUserId = stringValue(data.submitterUserId);
    if (feedbackId) details.push([labels.feedbackReference, `#${feedbackId}`]);
    details.push([labels.sourcePortal, sourceLabel]);
    details.push([labels.category, category]);
    details.push([labels.status, stringValue(data.status) || labels.newStatus]);
    if (submittedAt) details.push([labels.submittedAt, submittedAt]);
    if (feedbackSubject) details.push([labels.subject, feedbackSubject]);
    if (message) details.push([labels.message, message]);
    if (submitterName) details.push([labels.submittedBy, submitterName]);
    if (submitterEmail) details.push([labels.email, submitterEmail]);
    if (submitterRole) details.push([labels.role, submitterRole]);
    if (submitterUserId) details.push([labels.submitterUserId, submitterUserId]);
    if (business) details.push([labels.businessAccount, business]);
    if (pagePath) details.push([labels.page, pagePath]);
    details.push([labels.screenshot, screenshotStatus || labels.notAvailable]);
    details.push([labels.diagnosticJson, diagnosticsStatus || labels.notAvailable]);
    details.push([labels.diagnosticEvents, diagnosticEventCount || "0"]);
    if (clientReleaseSha) details.push([labels.clientRelease, clientReleaseSha]);
  }
  if (template === "system-alert") {
    const severity = readableStatus(stringValue(data.severity) || labels.unknown);
    details.push([labels.severity, severity]);
    const rootDiskUsage = stringValue(data.rootDiskUsage);
    const diskAvailable = stringValue(data.diskAvailable);
    const ciCacheUsage = stringValue(data.ciCacheUsage);
    const checkedAt = stringValue(data.checkedAt);
    const recommendedAction = stringValue(data.recommendedAction);
    if (rootDiskUsage) details.push([labels.rootDiskUsage, rootDiskUsage]);
    if (diskAvailable) details.push([labels.diskAvailable, diskAvailable]);
    if (ciCacheUsage) details.push([labels.ciCacheUsage, ciCacheUsage]);
    if (checkedAt) details.push([labels.checkedAt, checkedAt]);
    if (recommendedAction) details.push([labels.recommendedAction, recommendedAction]);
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
  if (definition.defaultAction === "buyer-portal") {
    const campaignUrl =
      safeWebUrl(stringValue(data.linkUrl)) || safeWebUrl(stringValue(data.portalUrl));
    if (campaignUrl) return campaignUrl;
  }
  if (definition.defaultAction === "buyer-portal") return buyerPortalUrl;
  if (definition.defaultAction === "order-history") return orderHistoryUrl(buyerPortalUrl);
  return "";
}

function dynamicSubject(
  template: MailTemplate,
  definition: TemplateDefinition,
  data: TemplateData,
  language: SupportedMailLocale,
): string {
  const fallback = MAIL_FALLBACK_COPY[language];
  const labels = MAIL_UI_LABELS[language];
  const orderNumber = safeHeaderValue(stringValue(data.orderNumber));
  const status = safeHeaderValue(stringValue(data.status));
  if (template === "order-confirmation" && orderNumber) {
    const received = language === "si" ? "ලැබී ඇත" : language === "ta" ? "பெறப்பட்டது" : "received";
    return `${labels.order} ${orderNumber.startsWith("#") ? orderNumber : `#${orderNumber}`} ${received} | ALPHA TRADE CENTRE`;
  }
  if (template === "order-status-update" && orderNumber) {
    return `${labels.order} ${orderNumber.startsWith("#") ? orderNumber : `#${orderNumber}`}: ${status ? localizedStatus(status, language) : fallback.missingStatus} | ALPHA TRADE CENTRE`;
  }
  if (template === "claim-notification" && orderNumber) {
    const claim = language === "si" ? "හිමිකම" : language === "ta" ? "கோரிக்கை" : "Claim";
    return `${claim} ${orderNumber.startsWith("#") ? orderNumber : `#${orderNumber}`}: ${status ? localizedStatus(status, language) : fallback.missingStatus} | ALPHA TRADE CENTRE`;
  }
  if (template === "stock-alert") {
    const productName = safeHeaderValue(stringValue(data.productName));
    if (productName) {
      const available =
        language === "si"
          ? "නැවත තොගයේ ඇත"
          : language === "ta"
            ? "மீண்டும் கையிருப்பில் உள்ளது"
            : "back in stock";
      return `${productName} ${available} | ALPHA TRADE CENTRE`;
    }
  }
  if (template === "admin-order-submitted" && orderNumber) {
    const alert =
      language === "si"
        ? "නව ඇණවුම් දැනුම්දීම"
        : language === "ta"
          ? "புதிய ஆர்டர் அறிவிப்பு"
          : "New Order Alert";
    const submitted = localizedStatus("submitted", language);
    return `[${alert}] ${labels.order} ${orderNumber.startsWith("#") ? orderNumber : `#${orderNumber}`} ${submitted} | ALPHA TRADE CENTRE`;
  }
  if (template === "admin-order-cancelled" && orderNumber) {
    const heading =
      language === "si" ? "ඇණවුම අවලංගුයි" : language === "ta" ? "ஆர்டர் ரத்து" : "Order Cancelled";
    const cancelled =
      language === "si"
        ? "ගැනුම්කරු විසින් අවලංගු කර ඇත"
        : language === "ta"
          ? "வாங்குபவரால் ரத்து செய்யப்பட்டது"
          : "cancelled by buyer";
    return `[${heading}] ${labels.order} ${orderNumber.startsWith("#") ? orderNumber : `#${orderNumber}`} ${cancelled} | ALPHA TRADE CENTRE`;
  }
  if (template === "feedback-notification") {
    const source = safeHeaderValue(stringValue(data.sourcePortal));
    const sourceLabel =
      source === "buyer"
        ? labels.buyerPortal
        : source === "admin"
          ? labels.adminPortal
          : labels.portal;
    const category = safeHeaderValue(readableStatus(stringValue(data.category) || "general"));
    const subject = safeHeaderValue(stringValue(data.subject)) || labels.feedbackReceived;
    return `[${labels.feedbackSubjectPrefix}] ${sourceLabel} · ${category} · ${subject}`.slice(
      0,
      180,
    );
  }
  if (template === "system-alert") {
    const severity = safeHeaderValue(readableStatus(stringValue(data.severity) || "unknown"));
    return `[${labels.systemSubjectPrefix}] ${labels.storage} ${severity}`.slice(0, 180);
  }
  return definition.subject;
}

function otpSubject(subject: string, code: string): string {
  const safeCode = safeHeaderValue(code);
  return safeCode ? `${subject}: ${safeCode}` : subject;
}

function detailsHtml(details: Array<[string, string]>): string {
  if (details.length === 0) return "";
  const rows = details
    .map(
      ([label, value]) => `
    <tr>
      <td style="padding:7px 12px 7px 0;color:#697488;font-size:12px;line-height:18px;vertical-align:top;white-space:nowrap;">${escapeHtml(label)}</td>
      <td style="padding:7px 0;color:#171717;font-size:13px;font-weight:700;line-height:19px;vertical-align:top;overflow-wrap:anywhere;white-space:pre-wrap;">${escapeHtmlWithLineBreaks(value)}</td>
    </tr>`,
    )
    .join("");
  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0;background:${BRAND_RED_SOFT};border-left:4px solid ${BRAND_RED};">
      <tr><td style="padding:14px 18px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">${rows}</table></td></tr>
    </table>`;
}

function codeHtml(code: string, label: string): string {
  if (!code) return "";
  return `
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:26px 0;">
      <tr>
        <td align="center" style="padding:20px;background:${BRAND_RED_SOFT};border:1px solid #f4c6c8;border-radius:8px;">
          <div style="margin-bottom:8px;color:${BRAND_RED_DARK};font-size:11px;font-weight:700;letter-spacing:1.8px;text-transform:uppercase;">${escapeHtml(label)}</div>
          <div style="color:${BRAND_BLACK};font-family:'Courier New',Courier,monospace;font-size:32px;font-weight:700;letter-spacing:8px;line-height:40px;">${escapeHtml(code)}</div>
        </td>
      </tr>
    </table>`;
}

function actionHtml(
  actionLabel: string | undefined,
  actionUrl: string,
  buttonFallback: string,
): string {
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
    <p style="margin:0 0 22px;color:#697488;font-size:11px;line-height:17px;">${escapeHtml(buttonFallback)}<br><a href="${escapedUrl}" style="color:${BRAND_RED_DARK};text-decoration:underline;overflow-wrap:anywhere;">${escapedUrl}</a></p>`;
}

function enhancementReviewHtml(data: TemplateData, labels: MailUiLabels): string {
  const originalUrl = safeWebUrl(stringValue(data.originalImageUrl));
  const enhancedUrl = safeWebUrl(stringValue(data.enhancedImageUrl));
  const approveUrl = safeWebUrl(stringValue(data.approveUrl));
  const rejectUrl = safeWebUrl(stringValue(data.rejectUrl));
  if (!originalUrl || !enhancedUrl) return "";
  const imageCell = (label: string, url: string) =>
    `<td width="50%" valign="top" style="padding:6px;"><div style="margin-bottom:7px;color:#697488;font-size:11px;font-weight:700;text-transform:uppercase;">${escapeHtml(label)}</div><img src="${escapeHtml(url)}" width="248" alt="${escapeHtml(label)}" style="display:block;width:100%;max-width:248px;height:auto;border:1px solid #e4e8ef;border-radius:8px;"></td>`;
  const button = (label: string, url: string, color: string) =>
    url
      ? `<td style="padding:6px;"><a href="${escapeHtml(url)}" target="_blank" style="display:inline-block;padding:12px 20px;border-radius:6px;background:${color};color:#fff;font-size:13px;font-weight:700;text-decoration:none;">${escapeHtml(label)}</a></td>`
      : "";
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0;background:${BRAND_RED_SOFT};"><tr>${imageCell(labels.originalImage, originalUrl)}${imageCell(labels.enhancedImage, enhancedUrl)}</tr></table><table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 22px;"><tr>${button(labels.reviewToApprove, approveUrl, BRAND_RED)}${button(labels.reviewToReject, rejectUrl, "#3d4654")}</tr></table><p style="margin:-12px 0 20px;color:#697488;font-size:11px;line-height:17px;">${escapeHtml(labels.enhancementSecurity)}</p>`;
}

export function renderTemplate(
  template: MailTemplate,
  _to: string,
  data: TemplateData,
  context: MailBrandContext = {},
): RenderedMail {
  const language = data.language === "si" || data.language === "ta" ? data.language : "en";
  const definition = definitionForLocale(template, language);
  const fallback = MAIL_FALLBACK_COPY[language];
  const labels = MAIL_UI_LABELS[language];
  const code = stringValue(data.code);
  if (
    template === "buyer-verification-otp" ||
    template === "admin-otp" ||
    template === "super-admin-otp"
  ) {
    const message = code ? definition.message : fallback.missingOtp;
    return {
      subject: otpSubject(definition.subject, code),
      text: [
        "Alpha Trade Centre",
        definition.title,
        code ? `${labels.verificationCode}: ${code}` : "",
        message,
        definition.securityNote,
      ]
        .filter(Boolean)
        .join("\n\n"),
      html: `<!doctype html>
<html lang="${language}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>${escapeHtml(definition.title)}</title>
</head>
<body style="margin:0;padding:0;background:${BRAND_WHITE};color:#171717;font-family:Arial,Helvetica,sans-serif;-webkit-text-size-adjust:100%;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
    <tr><td align="center" style="padding:20px 12px;">
      <table role="presentation" width="420" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:420px;border-top:3px solid ${BRAND_RED};">
        <tr><td style="padding:24px;">
          <img src="cid:${MAIL_LOGO_CID}" width="48" height="46" alt="${escapeHtml(labels.logoAlt)}" style="display:block;width:48px;height:auto;border:0;">
          <h1 style="margin:16px 0;color:${BRAND_BLACK};font-size:20px;line-height:28px;">${escapeHtml(definition.title)}</h1>
          ${code ? `<p style="margin:16px 0;color:${BRAND_BLACK};font-family:'Courier New',Courier,monospace;font-size:32px;font-weight:700;letter-spacing:6px;line-height:40px;">${escapeHtml(code)}</p>` : ""}
          <p style="margin:12px 0;color:#3d4654;font-size:14px;line-height:22px;">${escapeHtml(message)}</p>
          <p style="margin:12px 0 0;color:#697488;font-size:12px;line-height:20px;">${escapeHtml(definition.securityNote || "")}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`,
    };
  }
  const suppliedName =
    stringValue(data.name) || stringValue(data.buyerName) || stringValue(data.businessName);
  const name = suppliedName || labels.defaultRecipient;
  const greetingLine =
    suppliedName || language === "en" ? `${labels.greeting} ${name},` : `${labels.greeting},`;
  const websiteUrl = safeWebUrl(context.websiteUrl) || DEFAULT_WEBSITE_URL;
  const buyerPortalUrl = safeWebUrl(context.buyerPortalUrl) || websiteUrl;
  const supportEmail = stringValue(context.supportEmail) || DEFAULT_SUPPORT_EMAIL;
  const currentYear = Number.isFinite(context.currentYear)
    ? context.currentYear
    : new Date().getUTCFullYear();
  const details = templateDetails(template, data, language);
  const actionUrl = actionUrlForTemplate(definition, data, buyerPortalUrl);
  const secureActionTemplate = template === "verify-email" || template === "reset-password";
  const recoveryText = !actionUrl && secureActionTemplate ? fallback.missingSecureAction : "";
  const detailText = details.map(([label, value]) => `${label}: ${value}`).join("\n");
  const codeText = code ? `\n\n${labels.verificationCode}: ${code}` : "";
  const actionText =
    definition.actionLabel && actionUrl ? `\n\n${definition.actionLabel}: ${actionUrl}` : "";
  const enhancementText =
    template === "image-enhancement-ready"
      ? `\n\n${labels.originalImage}: ${safeWebUrl(stringValue(data.originalImageUrl))}\n${labels.enhancedImage}: ${safeWebUrl(stringValue(data.enhancedImageUrl))}\n${labels.reviewToApprove}: ${safeWebUrl(stringValue(data.approveUrl))}\n${labels.reviewToReject}: ${safeWebUrl(stringValue(data.rejectUrl))}`
      : "";
  const recoveryTextBlock = recoveryText ? `\n\n${recoveryText}` : "";
  const securityText = definition.securityNote
    ? `\n\n${labels.securityNotice}: ${definition.securityNote}`
    : "";
  const text = [
    definition.title,
    "",
    greetingLine,
    "",
    definition.message,
    detailText ? `\n${detailText}` : "",
    codeText,
    actionText,
    enhancementText,
    recoveryTextBlock,
    securityText,
    "",
    `${labels.regards},`,
    "Alpha Trade Centre",
    "",
    `${websiteUrl} | ${supportEmail}`,
    `© ${currentYear} Alpha Trade Centre. ${labels.rightsReserved}`,
    labels.automatedFooter,
  ]
    .join("\n")
    .replaceAll(/\n{3,}/g, "\n\n");

  const isPromo = template === "promo-new-products" || template === "promo-promotional-offers";
  const bannerUrl = isPromo ? safeWebUrl(stringValue(data.bannerUrl)) : "";
  const promoBannerHtml = bannerUrl
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0;"><tr><td style="border-radius:8px;overflow:hidden;"><a href="${escapeHtml(safeWebUrl(stringValue(data.linkUrl)) || buyerPortalUrl)}" target="_blank" style="display:block;line-height:0;"><img src="${escapeHtml(bannerUrl)}" width="100%" alt="${escapeHtml(labels.promotionalBanner)}" style="display:block;width:100%;max-width:100%;height:auto;border:0;border-radius:8px;"></a></td></tr></table>`
    : "";

  const html = `<!doctype html>
<html lang="${language}">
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
              <img src="cid:${MAIL_LOGO_CID}" width="96" height="93" alt="${escapeHtml(labels.logoAlt)}" style="display:block;width:96px;max-width:96px;height:auto;border:0;outline:none;text-decoration:none;">
              <div style="margin-top:10px;color:${BRAND_BLACK};font-size:12px;font-weight:700;letter-spacing:2px;line-height:18px;">ALPHA TRADE CENTRE</div>
              <div style="margin-top:3px;color:${BRAND_RED_DARK};font-size:10px;font-weight:700;letter-spacing:1.2px;line-height:15px;text-transform:uppercase;">${escapeHtml(labels.secureTradePortal)}</div>
            </td>
          </tr>
          <tr>
            <td class="email-pad" style="padding:36px 42px 34px;">
              <div style="margin-bottom:10px;color:${BRAND_RED_DARK};font-size:11px;font-weight:700;letter-spacing:1.5px;line-height:16px;text-transform:uppercase;">${escapeHtml(labels.officialNotification)}</div>
              <h1 class="email-title" style="margin:0 0 22px;color:${BRAND_BLACK};font-size:29px;font-weight:700;line-height:36px;">${escapeHtml(definition.title)}</h1>
              <p style="margin:0 0 16px;color:#171717;font-size:15px;line-height:24px;">${escapeHtml(greetingLine)}</p>
              <p style="margin:0;color:#3d4654;font-size:15px;line-height:24px;">${escapeHtml(definition.message)}</p>
              ${promoBannerHtml}
              ${detailsHtml(details)}
              ${template === "image-enhancement-ready" ? enhancementReviewHtml(data, labels) : ""}
              ${codeHtml(code, labels.verificationCode)}
              ${actionHtml(definition.actionLabel, actionUrl, labels.buttonFallback)}
              ${recoveryText ? `<p style="margin:20px 0 0;color:#697488;font-size:13px;line-height:20px;">${escapeHtml(recoveryText)}</p>` : ""}
              ${definition.securityNote ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:24px 0 0;"><tr><td style="padding:14px 16px;background:${BRAND_RED_SOFT};color:#651015;font-size:12px;line-height:19px;border-left:3px solid ${BRAND_RED_DARK};"><strong>${escapeHtml(labels.securityNotice)}:</strong> ${escapeHtml(definition.securityNote)}</td></tr></table>` : ""}
              <p style="margin:28px 0 0;color:#3d4654;font-size:14px;line-height:22px;">${escapeHtml(labels.regards)},<br><strong style="color:${BRAND_BLACK};">Alpha Trade Centre</strong></p>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:24px 28px;background:${BRAND_BLACK};color:#d7d9dd;">
              <p style="margin:0 0 8px;font-size:12px;line-height:18px;overflow-wrap:anywhere;"><a href="${escapeHtml(websiteUrl)}" style="color:${BRAND_WHITE};font-weight:700;text-decoration:none;">alphatradecentre.com</a> • <a href="mailto:${escapeHtml(supportEmail)}" style="color:${BRAND_WHITE};font-weight:700;text-decoration:none;">${escapeHtml(supportEmail)}</a></p>
              <p style="margin:0 0 6px;color:#b8bdc5;font-size:10px;line-height:16px;">© ${currentYear} Alpha Trade Centre. ${escapeHtml(labels.rightsReserved)}</p>
              <p style="margin:0;color:#8f959e;font-size:10px;line-height:16px;">${escapeHtml(labels.automatedFooter)}</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return {
    subject: dynamicSubject(template, definition, data, language),
    text,
    html,
  };
}

export function isMailTemplate(value: unknown): value is MailTemplate {
  return typeof value === "string" && (MAIL_TEMPLATE_NAMES as readonly string[]).includes(value);
}
