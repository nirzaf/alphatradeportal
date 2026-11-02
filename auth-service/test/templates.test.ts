import assert from "node:assert/strict";
import test from "node:test";

import {
  MAIL_LOGO_CID,
  MAIL_TEMPLATE_NAMES,
  renderTemplate,
  type MailTemplate,
} from "../src/templates.js";

const brandContext = {
  websiteUrl: "https://alphatradecentre.com",
  buyerPortalUrl: "https://alphatradecentre.com",
  supportEmail: "mail@alphatradecentre.com",
  currentYear: 2026,
};

const sampleData: Record<MailTemplate, Record<string, string>> = {
  "catalog-staff-welcome": {
    name: "Staff",
    email: "staff@example.com",
    temporaryPassword: "TestingPassword12!",
    url: "https://admin.alphatradecentre.com",
  },
  "verify-email": { name: "Buyer", url: "https://alphatradecentre.com/verify?token=abc" },
  "buyer-verification-otp": { name: "Buyer", code: "123456" },
  "reset-password": { name: "Buyer", url: "https://alphatradecentre.com/reset-password?token=abc" },
  "password-changed": { name: "Buyer" },
  "new-session": { name: "Buyer" },
  "application-received": { name: "Buyer", businessName: "Buyer Stores" },
  "application-approved": { name: "Buyer", businessName: "Buyer Stores" },
  "application-rejected": {
    name: "Buyer",
    businessName: "Buyer Stores",
    reason: "Registration details need review.",
  },
  "account-suspended": {
    name: "Buyer",
    businessName: "Buyer Stores",
    reason: "Security review required.",
  },
  "account-disabled": {
    name: "Buyer",
    businessName: "Buyer Stores",
    reason: "Account closed by operations.",
  },
  "account-reactivated": { name: "Buyer", businessName: "Buyer Stores" },
  "order-confirmation": {
    name: "Buyer",
    businessName: "Buyer Stores",
    orderNumber: "AT-100",
    status: "submitted",
  },
  "order-status-update": {
    name: "Buyer",
    businessName: "Buyer Stores",
    orderNumber: "AT-100",
    status: "dispatched",
    reason: "Handed to the carrier.",
  },
  "claim-notification": {
    name: "Buyer",
    businessName: "Buyer Stores",
    orderNumber: "AT-100",
    claimId: "7",
    status: "under_review",
    reason: "Damaged item",
  },
  "staff-low-stock": { productName: "Test product", available: "2", threshold: "5", unit: "each" },
  "stock-alert": {
    name: "Buyer",
    productName: "Roasted Cashew Nuts",
    url: "https://alphatradecentre.com/?product=7",
  },
  "admin-order-submitted": {
    name: "Admin",
    businessName: "Buyer Stores",
    orderNumber: "AT-100",
    totalAmount: "15000.00",
    itemCount: "3",
    contactName: "Perera",
  },
  "admin-order-cancelled": {
    name: "Admin",
    businessName: "Buyer Stores",
    orderNumber: "AT-100",
    totalAmount: "15000.00",
    reason: "Customer requested cancellation",
  },
  "super-admin-otp": { name: "Super Admin", code: "654321" },
  "admin-otp": { name: "Admin", code: "654321" },
  "mfa-reset": { name: "Admin" },
  "promo-new-products": {
    name: "Buyer",
    buyerName: "Buyer",
    businessName: "Buyer Stores",
    bannerUrl: "https://alphatradecentre.com/banner.jpg",
    linkUrl: "https://alphatradecentre.com",
    portalUrl: "https://alphatradecentre.com",
  },
  "promo-promotional-offers": {
    name: "Buyer",
    buyerName: "Buyer",
    businessName: "Buyer Stores",
    bannerUrl: "https://alphatradecentre.com/promo.jpg",
    linkUrl: "https://alphatradecentre.com",
    portalUrl: "https://alphatradecentre.com",
  },
  "feedback-notification": {
    name: "Buyer",
    feedbackId: "42",
    sourcePortal: "buyer",
    category: "bug",
    subject: "Search issue",
    message: "The catalogue search does not show matching products.",
    submitterName: "Buyer",
    submitterEmail: "buyer@example.com",
    submitterRole: "buyer",
    businessName: "Buyer Stores",
    pagePath: "/catalog",
    url: "https://superadmin.alphatradecentre.com/?section=feedback&feedbackId=42",
  },
  "image-enhancement-ready": {
    name: "Admin",
    label: "Roasted Cashew Nuts",
    originalImageUrl: "https://cdn.alphatradecentre.com/original.webp",
    enhancedImageUrl: "https://cdn.alphatradecentre.com/enhanced.webp",
    approveUrl:
      "https://admin.alphatradecentre.com/?section=catalog&productId=7&reviewIntent=approve",
    rejectUrl:
      "https://admin.alphatradecentre.com/?section=catalog&productId=7&reviewIntent=reject",
    url: "https://admin.alphatradecentre.com/?section=catalog&productId=7",
  },
  "system-alert": {
    name: "Operations Team",
    severity: "critical",
    rootDiskUsage: "82.4%",
    diskAvailable: "28.5 GiB",
    ciCacheUsage: "31.2 GiB",
    checkedAt: "2026-08-23T12:00:00Z",
    recommendedAction: "Review host storage maintenance.",
    url: "https://superadmin.alphatradecentre.com/?section=recovery",
  },
};

test("mail templates retain official branding and use the appropriate shell", () => {
  assert.equal(MAIL_TEMPLATE_NAMES.length, 27);
  for (const template of MAIL_TEMPLATE_NAMES) {
    const rendered = renderTemplate(
      template,
      "recipient@example.com",
      sampleData[template],
      brandContext,
    );

    assert.match(rendered.html, /<!doctype html>/i, template);
    assert.match(rendered.html, new RegExp(`cid:${MAIL_LOGO_CID}`), template);
    assert.match(rendered.html, /Alpha Trade Centre official logo/, template);
    assert.match(rendered.html, /#ed1c24/i, template);
    if (!template.endsWith("-otp")) {
      assert.match(rendered.html, /#b5121a/i, template);
      assert.match(rendered.html, /#fff0f1/i, template);
      assert.match(rendered.html, /alphatradecentre\.com/, template);
      assert.match(rendered.html, /mail@alphatradecentre\.com/, template);
      assert.match(rendered.html, /Official notification/, template);
      assert.match(rendered.text, /Regards,\nAlpha Trade Centre/, template);
      assert.match(rendered.text, /© 2026 Alpha Trade Centre/, template);
    }
    assert.doesNotMatch(rendered.html, /\bundefined\b/, template);
    assert.doesNotMatch(rendered.text, /\bundefined\b/, template);
    assert.doesNotMatch(rendered.html, /\bnull\b/, template);
    assert.doesNotMatch(rendered.text, /\bnull\b/, template);
  }
});

test("null-like mail data is normalized without leaking literal values", () => {
  for (const template of MAIL_TEMPLATE_NAMES) {
    const rendered = renderTemplate(
      template,
      "recipient@example.com",
      {
        name: null,
        buyerName: null,
        businessName: null,
        orderNumber: null,
        status: null,
        reason: null,
        totalAmount: null,
        itemCount: null,
        contactName: null,
        deliveryAddress: null,
        code: null,
        url: null,
        bannerUrl: null,
        linkUrl: null,
        portalUrl: null,
      },
      brandContext,
    );

    for (const output of [rendered.subject, rendered.html, rendered.text]) {
      assert.doesNotMatch(
        output,
        /\b(?:null|undefined)\b/i,
        `${template} leaked a null-like value`,
      );
    }
  }
});

test("OTP templates present the code, expiry, and security warning", () => {
  for (const template of ["buyer-verification-otp", "admin-otp", "super-admin-otp"] as const) {
    const rendered = renderTemplate(
      template,
      "recipient@example.com",
      { name: "User", code: "123456" },
      brandContext,
    );
    assert.match(rendered.html, />123456</);
    assert.match(rendered.text, /Verification code: 123456/);
    assert.match(rendered.subject, /: 123456$/);
    assert.match(rendered.text, /5 minutes/i);
    assert.match(rendered.text, /never share/i);
  }

  const buyerOtp = renderTemplate(
    "buyer-verification-otp",
    "buyer@example.com",
    { code: "123456" },
    brandContext,
  );
  assert.match(buyerOtp.text, /separate email verification link/i);
});

test("OTP mail stays compact and handles missing or unsafe values in every locale", () => {
  const copy = {
    en: {
      expiry: "Expires in 5 minutes.",
      security: "Never share this code.",
      recovery: "Request a new code and try again.",
    },
    si: {
      expiry: "මිනිත්තු 5කින් කල් ඉකුත් වේ.",
      security: "මෙම කේතය කිසිවෙකුට ලබා නොදෙන්න.",
      recovery: "නව කේතයක් ඉල්ලා නැවත උත්සාහ කරන්න.",
    },
    ta: {
      expiry: "5 நிமிடங்களில் காலாவதியாகும்.",
      security: "இந்தக் குறியீட்டை யாரிடமும் பகிர வேண்டாம்.",
      recovery: "புதிய குறியீட்டைக் கோரி மீண்டும் முயற்சிக்கவும்.",
    },
  };
  for (const language of ["en", "si", "ta"] as const) {
    for (const template of ["buyer-verification-otp", "admin-otp", "super-admin-otp"] as const) {
      const rendered = renderTemplate(
        template,
        "private@example.com",
        { language, name: "Private Recipient", code: "012345", url: "https://example.com" },
        brandContext,
      );
      assert.match(rendered.html, />012345</);
      assert.match(rendered.text, /012345/);
      assert.match(rendered.subject, /: 012345$/);
      for (const body of [rendered.text, rendered.html]) {
        assert.ok(body.includes(copy[language].expiry));
        assert.ok(body.includes(copy[language].security));
      }
      assert.match(rendered.html, new RegExp(`cid:${MAIL_LOGO_CID}`));
      assert.doesNotMatch(
        rendered.html,
        /<a\b|©|Official notification|Regards|Private Recipient|private@example\.com/,
      );
      assert.doesNotMatch(
        rendered.text,
        /https?:|©|Regards|Private Recipient|private@example\.com/,
      );
      assert.ok(rendered.text.length < 500, `${language}:${template} should be concise`);

      const missing = renderTemplate(template, "private@example.com", { language });
      assert.doesNotMatch(missing.html, /font-size:32px|>000000</);
      assert.doesNotMatch(missing.text, /012345|000000/);
      for (const body of [missing.text, missing.html]) {
        assert.ok(body.includes(copy[language].recovery));
        assert.ok(!body.includes(copy[language].expiry));
      }
      assert.doesNotMatch(missing.subject, /: /);

      const unsafe = renderTemplate(template, "private@example.com", {
        language,
        code: '<img src=x onerror="alert(1)">',
      });
      assert.doesNotMatch(unsafe.html, /<img src=x/);
      assert.match(unsafe.html, /&lt;img src=x/);
      assert.doesNotMatch(unsafe.subject, /\r|\n/);
    }
  }
});

test("secure actions use specific labels and include a plain URL fallback", () => {
  const verificationUrl = "https://alphatradecentre.com/verify?token=a%20b";
  const verification = renderTemplate(
    "verify-email",
    "buyer@example.com",
    { name: "Buyer", url: verificationUrl },
    brandContext,
  );
  assert.match(verification.html, /Verify email address/);
  assert.match(verification.html, /copy and paste this link/i);
  assert.ok(verification.text.includes(`Verify email address: ${verificationUrl}`));

  const approved = renderTemplate(
    "application-approved",
    "buyer@example.com",
    { name: "Buyer" },
    brandContext,
  );
  assert.match(approved.html, /Open buyer portal/);
  assert.match(approved.text, /Open buyer portal: https:\/\/alphatradecentre\.com\/?/);

  const order = renderTemplate(
    "order-confirmation",
    "buyer@example.com",
    { name: "Buyer", orderNumber: "AT-100" },
    brandContext,
  );
  assert.match(order.html, /View order history/);
  assert.match(order.text, /view=buyer/);
  assert.match(order.text, /section=orders/);
});

test("order and account details appear in HTML, text, and dynamic subjects", () => {
  const order = renderTemplate(
    "order-status-update",
    "buyer@example.com",
    {
      name: "Buyer",
      businessName: "Buyer Stores",
      orderNumber: "AT-100",
      status: "out_for_delivery",
      reason: "Carrier collected the order.",
    },
    brandContext,
  );

  assert.equal(order.subject, "Order #AT-100: Out For Delivery | ALPHA TRADE CENTRE");
  assert.match(order.html, /Business account/);
  assert.match(order.html, /#AT-100/);
  assert.match(order.html, /Out For Delivery/);
  assert.match(order.html, /Carrier collected the order\./);
  assert.match(order.text, /Order reference: #AT-100/);
  assert.match(order.text, /Current status: Out For Delivery/);

  const rejected = renderTemplate(
    "application-rejected",
    "buyer@example.com",
    {
      name: "Buyer",
      reason: "Documents could not be verified.",
    },
    brandContext,
  );
  assert.match(rejected.html, /Reason \/ update/);
  assert.match(rejected.text, /Reason \/ update: Documents could not be verified\./);
});

test("dynamic HTML is escaped and unsafe action URLs are omitted", () => {
  const rendered = renderTemplate(
    "reset-password",
    "buyer@example.com",
    {
      name: "<script>alert('name')</script>",
      url: "javascript:alert(1)",
      reason: "<img src=x onerror=alert(1)>",
    },
    brandContext,
  );

  assert.doesNotMatch(rendered.html, /<script>/i);
  assert.match(rendered.html, /&lt;script&gt;/);
  assert.doesNotMatch(rendered.html, /javascript:/i);
  assert.doesNotMatch(rendered.html, /Reset password<\/a>/);
});

test("contextual fallbacks preserve useful order and account updates", () => {
  const order = renderTemplate(
    "order-status-update",
    "buyer@example.com",
    {
      name: "Buyer",
      orderNumber: "AT-100",
      status: null,
      reason: "",
    },
    brandContext,
  );
  assert.match(order.subject, /Status update available/);
  assert.match(order.text, /Current status: Status Update Available/);
  assert.match(order.text, /Reason \/ update: No additional update was provided\./);

  const rejected = renderTemplate(
    "application-rejected",
    "buyer@example.com",
    {
      name: "Buyer",
      businessName: null,
      reason: null,
    },
    brandContext,
  );
  assert.match(rejected.text, /Business account: Your business account/);
  assert.match(
    rejected.text,
    /Reason \/ update: Please contact Alpha Trade Centre for more information\./,
  );

  const cancelled = renderTemplate(
    "admin-order-cancelled",
    "admin@example.com",
    {
      name: "Admin",
      orderNumber: "AT-100",
      reason: null,
    },
    brandContext,
  );
  assert.match(cancelled.text, /Buyer account/);
  assert.match(cancelled.text, /Cancellation reason: Cancelled by buyer/);
});

test("missing promotional and security values fail safely", () => {
  const promo = renderTemplate(
    "promo-new-products",
    "buyer@example.com",
    {
      buyerName: null,
      businessName: null,
      bannerUrl: null,
      linkUrl: null,
    },
    brandContext,
  );
  assert.match(promo.text, /Hello there,/);
  assert.match(promo.text, /https:\/\/alphatradecentre\.com/);
  assert.doesNotMatch(promo.html, /banner\.jpg/);

  const otp = renderTemplate(
    "admin-otp",
    "admin@example.com",
    { name: "Admin", code: null },
    brandContext,
  );
  assert.match(otp.text, /verification code is unavailable/i);
  assert.doesNotMatch(otp.html, />0{6}</);

  const reset = renderTemplate(
    "reset-password",
    "admin@example.com",
    { name: "Admin", url: null },
    brandContext,
  );
  assert.match(reset.text, /secure link is unavailable/i);
  assert.doesNotMatch(reset.html, /Reset password<\/a>/);
});

test("localized mail without a recipient name uses a clean greeting", () => {
  const cases: Array<[MailTemplate, Record<string, string | null>]> = [
    ["reset-password", { url: "https://alphatradecentre.com/reset-password?token=abc" }],
    ["application-received", {}],
    ["promo-new-products", { linkUrl: "https://alphatradecentre.com" }],
  ];

  for (const language of ["si", "ta"] as const) {
    for (const [template, data] of cases) {
      const rendered = renderTemplate(
        template,
        "recipient@example.com",
        { ...data, language },
        brandContext,
      );
      const greeting = language === "si" ? "ආයුබෝවන්," : "வணக்கம்,";
      assert.match(rendered.text, new RegExp(greeting), `${language}:${template}:text`);
      assert.match(rendered.html, new RegExp(greeting), `${language}:${template}:html`);
      assert.doesNotMatch(rendered.text, /ආයුබෝවන් ඔබ|வணக்கம் உங்களுக்கு/);
      assert.doesNotMatch(rendered.html, /ආයුබோවන් ඔබ|வணக்கம் உங்களுக்கு/);
    }
  }
});

test("preserves the English fallback and named localized greetings", () => {
  const english = renderTemplate(
    "promo-new-products",
    "recipient@example.com",
    { language: "en", linkUrl: brandContext.websiteUrl },
    brandContext,
  );
  assert.match(english.text, /Hello there,/);
  assert.match(english.html, /Hello there,/);

  const tamil = renderTemplate(
    "application-received",
    "recipient@example.com",
    { language: "ta", name: "குமார்" },
    brandContext,
  );
  assert.match(tamil.text, /வணக்கம் குமார்,/);
  assert.match(tamil.html, /வணக்கம் குமார்,/);

  const sinhala = renderTemplate(
    "application-received",
    "recipient@example.com",
    { language: "si", name: "නිමල්" },
    brandContext,
  );
  assert.match(sinhala.text, /ආයුබෝවන් නිමල්,/);
  assert.match(sinhala.html, /ආයුබෝවන් නිමල්,/);
});

test("uses canonical localized order status and application approval wording", () => {
  const tamilProcessing = renderTemplate(
    "order-status-update",
    "buyer@example.com",
    {
      language: "ta",
      name: "குமார்",
      orderNumber: "AT-2048",
      status: "processing",
      reason: "Warehouse is preparing the order.",
    },
    brandContext,
  );
  assert.match(tamilProcessing.text, /தற்போதைய நிலை: செயலாக்கத்தில்/);
  assert.match(tamilProcessing.text, /AT-2048/);

  const sinhalaProcessing = renderTemplate(
    "order-status-update",
    "buyer@example.com",
    {
      language: "si",
      name: "නිමල්",
      orderNumber: "AT-2048",
      status: "processing",
      reason: "Warehouse is preparing the order.",
    },
    brandContext,
  );
  assert.match(sinhalaProcessing.text, /වත්මන් තත්ත්වය: සැකසෙමින් පවතී/);
  assert.match(sinhalaProcessing.text, /Warehouse is preparing the order\./);

  const tamilApproved = renderTemplate(
    "application-approved",
    "buyer@example.com",
    { language: "ta", name: "குமார்" },
    brandContext,
  );
  assert.match(tamilApproved.subject, /அங்கீகரிக்கப்பட்டது/);
  assert.match(tamilApproved.text, /உங்கள் வாங்குபவர் கணக்கு அங்கீகரிக்கப்பட்டது/);
});

test("feedback notifications use a safe dynamic subject and escaped details", () => {
  const rendered = renderTemplate(
    "feedback-notification",
    "ops@example.com",
    {
      sourcePortal: "buyer",
      category: "bug",
      feedbackId: "42",
      subject: "<Search issue>",
      message: "The search result needs attention.",
      submitterName: "Buyer",
      status: "in_review",
      submitterUserId: "7",
      screenshotStatus: "captured",
      diagnosticsStatus: "captured",
      diagnosticEventCount: "3",
      clientReleaseSha: "release-abc",
      url: "https://superadmin.alphatradecentre.com/?section=feedback&feedbackId=42",
    },
    brandContext,
  );

  assert.equal(rendered.subject, "[AlphaTradeCentre Feedback] Buyer Portal · Bug · <Search issue>");
  assert.match(rendered.html, /&lt;Search issue&gt;/);
  assert.doesNotMatch(rendered.html, /<Search issue>/);
  assert.match(rendered.text, /The search result needs attention/);
  assert.match(rendered.text, /Status: in_review/);
  assert.match(rendered.text, /Submitter portal user ID: 7/);
  assert.match(rendered.text, /Screenshot: captured/);
  assert.match(rendered.text, /Diagnostic events: 3/);
  assert.match(
    rendered.text,
    /https:\/\/superadmin\.alphatradecentre\.com\/?\?section=feedback&feedbackId=42/,
  );
  assert.doesNotMatch(rendered.text, /feedback-private|object-key|base64/);
});

test("system alerts include bounded storage context and a safe dynamic subject", () => {
  const rendered = renderTemplate(
    "system-alert",
    "ops@example.com",
    sampleData["system-alert"],
    brandContext,
  );
  assert.equal(rendered.subject, "[AlphaTradeCentre System] Storage Critical");
  assert.match(rendered.text, /Root disk usage: 82\.4%/);
  assert.match(rendered.text, /CI cache usage: 31\.2 GiB/);
  assert.match(rendered.text, /Open Backup & Recovery/);
});

test("image enhancement mail compares both images and uses review-only action links", () => {
  const rendered = renderTemplate(
    "image-enhancement-ready",
    "admin@example.com",
    sampleData["image-enhancement-ready"],
    brandContext,
  );
  assert.match(rendered.html, /original\.webp/);
  assert.match(rendered.html, /enhanced\.webp/);
  assert.match(rendered.html, /reviewIntent=approve/);
  assert.match(rendered.html, /reviewIntent=reject/);
  assert.match(rendered.html, /only saved after you confirm it there/);
  assert.doesNotMatch(rendered.html, /\/image-enhancements\/review/);
});

test("every mail template has a localized Tamil and Sinhala definition", () => {
  for (const language of ["si", "ta"] as const) {
    for (const template of MAIL_TEMPLATE_NAMES) {
      const rendered = renderTemplate(
        template,
        "recipient@example.com",
        { ...sampleData[template], language },
        brandContext,
      );
      assert.match(rendered.subject, /[\u0d80-\u0dff\u0b80-\u0bff]/u, `${language}:${template}`);
      assert.match(rendered.html, /[\u0d80-\u0dff\u0b80-\u0bff]/u, `${language}:${template}`);
      assert.match(rendered.text, /[\u0d80-\u0dff\u0b80-\u0bff]/u, `${language}:${template}`);
      assert.doesNotMatch(rendered.html, /\b(?:null|undefined)\b/i, `${language}:${template}`);
      assert.doesNotMatch(rendered.text, /\b(?:null|undefined)\b/i, `${language}:${template}`);
    }
  }
});

test("localized mail preserves dynamic values while translating static labels", () => {
  const sinhalaOrder = renderTemplate(
    "order-status-update",
    "buyer@example.com",
    {
      ...sampleData["order-status-update"],
      language: "si",
      reason: "Carrier collected the order.",
    },
    brandContext,
  );
  assert.match(sinhalaOrder.subject, /ඇණවුම #AT-100/);
  assert.match(sinhalaOrder.subject, /බෙදාහැරීමට පිටත් කර ඇත/);
  assert.match(sinhalaOrder.text, /ඇණවුම් යොමුව: #AT-100/);
  assert.match(sinhalaOrder.text, /වත්මන් තත්ත්වය: බෙදාහැරීමට පිටත් කර ඇත/);
  assert.match(sinhalaOrder.text, /Carrier collected the order\./);
  assert.doesNotMatch(sinhalaOrder.text, /Order reference|Current status/);

  const tamilOrder = renderTemplate(
    "order-status-update",
    "buyer@example.com",
    {
      ...sampleData["order-status-update"],
      language: "ta",
      reason: "Carrier collected the order.",
    },
    brandContext,
  );
  assert.match(tamilOrder.subject, /ஆர்டர் #AT-100/);
  assert.match(tamilOrder.subject, /விநியோகத்திற்காக அனுப்பப்பட்டுள்ளது/);
  assert.match(tamilOrder.text, /ஆர்டர் குறிப்பு: #AT-100/);
  assert.match(tamilOrder.text, /தற்போதைய நிலை: விநியோகத்திற்காக அனுப்பப்பட்டுள்ளது/);
  assert.match(tamilOrder.text, /Carrier collected the order\./);
  assert.doesNotMatch(tamilOrder.text, /Order reference|Current status/);

  for (const language of ["si", "ta"] as const) {
    const feedback = renderTemplate(
      "feedback-notification",
      "ops@example.com",
      {
        ...sampleData["feedback-notification"],
        language,
        subject: "Search issue <keep>",
        message: "The catalogue search does not show matching products.",
      },
      brandContext,
    );
    assert.match(feedback.subject, /Search issue &lt;keep&gt;|Search issue <keep>/);
    assert.match(feedback.text, /#42/);
    assert.match(feedback.text, /Search issue <keep>/);
    assert.match(feedback.text, /The catalogue search does not show matching products\./);
    assert.match(feedback.text, /feedback|ප්‍රතිචාර|கருத்து/i);

    const enhancement = renderTemplate(
      "image-enhancement-ready",
      "admin@example.com",
      { ...sampleData["image-enhancement-ready"], language },
      brandContext,
    );
    assert.match(enhancement.text, /original\.webp/);
    assert.match(enhancement.text, /enhanced\.webp/);
    assert.match(enhancement.text, /reviewIntent=approve/);
    assert.match(enhancement.text, /reviewIntent=reject/);
    assert.doesNotMatch(enhancement.text, /Original image:|Enhanced image:/);
  }
});

test("staff invitation escapes credentials, preserves spaces and links to the configured dashboard", () => {
  const rendered = renderTemplate("catalog-staff-welcome", "staff@example.com", {
    name: "Staff",
    email: "staff@example.com",
    temporaryPassword: " <Secret&12> ",
    url: "https://admin.example.com",
  });
  assert.ok(rendered.text.includes("Temporary password:  <Secret&12> "));
  assert.ok(rendered.html.includes("&lt;Secret&amp;12&gt;"));
  assert.ok(rendered.html.includes('href="https://admin.example.com/"'));
  assert.ok(rendered.text.includes("choose your own password"));
});

test("staff low-stock email stays distinct from buyer restock and escapes product content", () => {
  for (const language of ["en", "ta", "si"] as const) {
    const rendered = renderTemplate(
      "staff-low-stock",
      "admin@example.test",
      {
        productName: "<script>unsafe</script>",
        available: 2,
        threshold: 5,
        unit: "each",
        language,
      },
      brandContext,
    );
    assert.ok(rendered.subject.length > 0);
    assert.ok(!rendered.html.includes("<script>unsafe</script>"));
    assert.match(rendered.text, /2 each/);
    assert.match(rendered.text, /5 each/);
    assert.ok(!rendered.subject.includes("back in stock"));
  }
});
