# ALPHA TRADE CENTRE — Email Templates Catalog & Specifications

Use this document for the message catalog: template keys, data fields, subjects,
channels, and delivery ownership across email and SMS. It does not cover provider
credentials or outbox retry and recovery policy
([Reliability](./RELIABILITY.md)).

All authentication and business notification emails in Alpha Trade Centre are centralized in `auth-service/src/templates.ts` and delivered via `auth-service/src/mailer.ts`.

The `feedback-notification` template includes the submitter's server-derived
user ID, feedback status, artifact status, screenshot/diagnostics capture
status, diagnostic event/error counts, and client release SHA. It includes
artifact metadata only; screenshot or diagnostic payloads are never embedded in
email and are available only through the protected Super Admin artifact route.

FastAPI and backend background workers dispatch emails asynchronously through the Transactional
Outbox pattern by calling `POST /internal/mail/send` on the auth service with `template`, `to`,
and `data` JSON payloads.

Forced password/MFA-reset notifications run after the auth-owned sponsored
security transaction commits its cutoff/version, session changes and audit.
Delivery failure leaves those security effects committed. The public
`security_committed` / `notification_sent` receipt and unknown-outcome errors
are owned by [API](./API.md); delivery metadata is distinct from the original
security audit and must not inflate recorded business-action metrics.

## Cross-cutting rendering and event contracts

### Null-safe rendering contract

The renderer treats `null`, `undefined`, empty strings, whitespace-only strings, non-finite
numbers, and unsupported runtime values as missing. Literal `null` and `undefined` values must
never appear in an email subject, HTML body, or plain-text body.

- Recipient names fall back to the buyer name, business name, or a neutral greeting; compact OTP emails omit greetings.
- Business details use contextual copy such as `Your business account` or `Buyer account` when the business name is unavailable.
- Missing order status, order updates, rejection/suspension explanations, and cancellation reasons use localized contextual copy.
- Optional totals, item counts, contact names, addresses, order references, and campaign metadata are omitted when unavailable.
- Promotional links fall back to the configured buyer portal, while missing promotional images are omitted.
- Missing OTPs never produce a fabricated code. The code block is omitted and the recipient is instructed to request a new code.
- Missing verification or password-reset URLs never produce a fabricated link. The action is omitted and the recipient is instructed to start a new request.

These fallbacks are maintained for English, Sinhala, and Tamil. Backend producers should pass
empty values instead of nullable optional values when the context is already known; the
auth-service renderer remains the final safety boundary.

### Provider transaction event contract

When useSend accepts a message, the mailer includes AlphaTrade's template name,
durable delivery key, and bounded request correlation ID as provider metadata.
The public `POST /api/v1/webhooks/usesend` receiver verifies the useSend
timestamp and HMAC signature before accepting a callback. Replayed callback IDs
are handled idempotently.

All supported email lifecycle events are retained: queued, sent, delivery
delayed, delivered, bounced, rejected, rendering failure, complained, failed,
cancelled, suppressed, opened, and clicked. Super Admin users can search and
filter the resulting ledger in the Communications section.

The event ledger is deliberately metadata-only. It may retain the provider
email/call ID, event and status, sender, recipient, subject, template, delivery
key, timestamps, attempt count, and bounded event-specific diagnostics. It
never retains message bodies, OTP values, webhook secrets, request IP
addresses, user-agent strings, or click URL query parameters/fragments.

---

## 1. Global Email Design System & Branding Shell

All 27 email templates use official branding and responsive, table-based HTML. The three OTP
templates use a compact layout; other messages use the full notification shell. Every template
is defined for the three supported mail locales — English (`en`), Sinhala (`si`), and Tamil
(`ta`) — through `MAIL_TEMPLATE_NAMES`, `LOCALIZED_TEMPLATE_DEFINITIONS`, `MAIL_UI_LABELS`, and
`MAIL_FALLBACK_COPY` in `auth-service/src/templates.ts`; `SupportedMailLocale` is the
authoritative locale union.

### Brand Tokens & Colors

- **Primary Brand Red (`BRAND_RED`)**: `#ed1c24` (Top border accent, CTA buttons, highlight badges)
- **Dark Red (`BRAND_RED_DARK`)**: `#b5121a` (Eyebrows, links, security borders)
- **Soft Red Tint (`BRAND_RED_SOFT`)**: `#fff0f1` (Details box background, OTP card background, security box background)
- **Text & Neutral (`BRAND_BLACK` / `#171717`)**: `#000000` / `#171717` (Headings, primary text)
- **Secondary Gray (`#3d4654` / `#697488`)**: Body copy and metadata labels
- **Footer Dark (`#000000`)**: Corporate footer with white text and copyright details
- **Embedded Logo CID (`MAIL_LOGO_CID`)**: `cid:alpha-trade-centre-logo` (High-res branded logo embedded inline)

### Standard Layout Structure

Non-OTP templates render the full shell, top to bottom:

1. 6px `#ed1c24` red accent bar.
2. Official ATC logo, `ALPHA TRADE CENTRE` wordmark, and subtitle.
3. `OFFICIAL NOTIFICATION` eyebrow, then the template title at 29px bold.
4. `Hello {name},` greeting followed by the template message body.
5. Optional structured details box (business account, order reference).
6. Optional six-digit OTP box in 32px monospace.
7. Optional primary CTA button in `#ed1c24`, with an optional plain-URL fallback link.
8. Optional security-notice alert box.
9. `Regards,` / `Alpha Trade Centre` signature.
10. Dark footer with `alphatradecentre.com | mail@alphatradecentre.com`,
    `© 2026 Alpha Trade Centre. All rights reserved.`, and
    `This is an automated transactional email.`

### Compact OTP layout

Buyer, Admin, and Super Admin OTP emails contain a small official inline logo,
a purpose heading, the code, a five-minute expiry statement, and a short
non-sharing reminder. Greetings, notification labels, signatures, buttons,
contact links, and the corporate footer are omitted in HTML and plain text.
Buyer registration retains one short note about its separate email verification
link. Missing codes show localized recovery guidance instead of a code or expiry.

---

## 2. Full Catalog of Email Templates (27 Templates)

### Category A: Authentication, Verification & Security

#### 1. `verify-email`

**Purpose** Sent after a buyer's phone is verified during registration, or when a verified buyer requests email confirmation.
**Subject** `Verify your ALPHA TRADE CENTRE email` · **Preheader** `Confirm your email address to secure your Alpha Trade Centre account.` · **Title** `Verify your email address`
**Message** `Please confirm that this email address belongs to you before signing in.`
**Action Button** `Verify email address` (links to verification URL supplied in `data.url`)
**Security Notice** `If you did not create this account, you can safely ignore this email.`
**Data Fields** `name`: Recipient's display name; `url`: Secure verification callback URL

#### 2. `buyer-verification-otp`

**Purpose** Sent when a buyer uses email-based OTP verification code or requests a temporary authentication code.
**Subject** `Your ALPHA TRADE CENTRE buyer verification code: {code}` · **Title** `Complete your buyer registration`
**Message** `Expires in 5 minutes. Email sign-in needs the separate email verification link.`
**Code Display** 6-digit numeric verification code (`data.code`) in large monospace font.
**Security Notice** `Never share this code.`
**Data Fields** `name`: Recipient's display name; `code`: 6-digit verification code (e.g. `382914`)

#### 3. `reset-password`

**Purpose** Sent when an Admin or email-enabled account requests password recovery.
**Subject** `Reset your ALPHA TRADE CENTRE password` · **Preheader** `Use the secure link in this email to choose a new password.` · **Title** `Reset your password`
**Message** `We received a request to reset your password. Use the secure button below to choose a new one.`
**Action Button** `Reset password` (links to `data.url`)
**Security Notice** `If you did not request a password reset, ignore this email and your password will remain unchanged.`
**Data Fields** `name`: Recipient's display name; `url`: Single-use signed password reset URL

#### 4. `password-changed`

**Purpose** Security confirmation sent immediately after a password has been updated.
**Subject** `Your ALPHA TRADE CENTRE password was changed` · **Preheader** `Your Alpha Trade Centre account password has been updated.` · **Title** `Password changed successfully`
**Message** `Your password was changed successfully.`
**Security Notice** `If you did not make this change, contact Alpha Trade Centre immediately and secure your account.`
**Data Fields** `name`: Recipient's display name

#### 5. `new-session`

**Purpose** Security alert sent when a new session is established from a new browser or device.
**Subject** `New ALPHA TRADE CENTRE sign-in` · **Preheader** `A new session was created for your Alpha Trade Centre account.` · **Title** `New account sign-in`
**Message** `A new session was created for your account.`
**Security Notice** `If this was not you, change your password immediately and contact Alpha Trade Centre.`
**Data Fields** `name`: Recipient's display name

#### 6. `admin-otp`

**Purpose** High-security session-bound OTP gate required for Admin Console access (`admin.alphatradecentre.com`).
**Subject** `Your ALPHA TRADE CENTRE Admin verification code: {code}` · **Title** `Admin verification`
**Message** `Expires in 5 minutes.`
**Code Display** 6-digit numeric OTP code (`data.code`).
**Security Notice** `Never share this code.`
**Data Fields** `name`: Admin user's name; `code`: 6-digit session OTP code

#### 7. `super-admin-otp`

**Purpose** High-security challenge OTP required for Super Admin elevation and database/audit
actions. The auth service delivers it to the server-configured `SUPER_ADMIN_OTP_EMAIL` mailbox;
the portal does not display that destination.
**Subject** `Your ALPHA TRADE CENTRE Super Admin verification code: {code}` · **Title** `Super Admin verification`
**Message** `Expires in 5 minutes.`
**Code Display** 6-digit numeric OTP code (`data.code`).
**Security Notice** `Never share this code.`
**Data Fields** `name`: Super Admin user's name; `code`: 6-digit elevation OTP code

#### 8. `mfa-reset`

**Purpose** Security notice sent when MFA / Authenticator credentials have been reset by a Super Administrator.
**Subject** `Your ALPHA TRADE CENTRE MFA was reset` · **Preheader** `The MFA methods on your Alpha Trade Centre account were reset.` · **Title** `Multi-factor authentication reset`
**Message** `Your authenticator and backup codes were reset by a Super Administrator. Sign in and set up MFA again before accessing administrator features.`
**Security Notice** `If you did not expect this reset, contact Alpha Trade Centre immediately.`
**Data Fields** `name`: User's display name

### Category B: Buyer Onboarding & Account Lifecycle

#### 9. `application-received`

**Purpose** Sent to the applicant when a buyer profile is successfully submitted.
**Subject** `Your ALPHA TRADE CENTRE application was received` · **Preheader** `Your buyer application is now awaiting review.` · **Title** `Application received`
**Message** `Thank you for applying for an Alpha Trade Centre buyer account. Your application is now waiting for administrator approval.`
**Structured Details Box** `Business account`: Business name (`data.businessName`)
**Data Fields** `name`: Contact person's name; `businessName`: Name of the wholesale business/shop

#### 10. `application-approved`

**Purpose** Sent when an Admin approves the buyer's application in the Admin Console.
**Subject** `Your ALPHA TRADE CENTRE account is approved` · **Preheader** `Your Alpha Trade Centre buyer account is ready to use.` · **Title** `Your buyer account is approved`
**Message** `Your buyer account has been approved. You can now sign in, browse the wholesale catalogue, and place orders.`
**Structured Details Box** `Business account`: Business name (`data.businessName`)
**Action Button** `Open buyer portal` (links to buyer portal URL)
**Data Fields** `name`: Contact person's name; `businessName`: Registered wholesale business name

#### 11. `application-rejected`

**Purpose** Sent when an Admin rejects a buyer application (rejection reason is mandatory).
**Subject** `Update about your ALPHA TRADE CENTRE application` · **Preheader** `There is an update about your Alpha Trade Centre buyer application.` · **Title** `Application status update`
**Message** `Your buyer application was not approved at this time. Any available decision details are shown below.`
**Structured Details Box** `Business account`: Business name (`data.businessName`); `Reason / update`: Detailed rejection reason entered by Admin (`data.reason`)
**Data Fields** `name`: Contact person's name; `businessName`: Business name; `reason`: Admin explanation / document mismatch notes

#### 12. `account-suspended`

**Purpose** Sent when an Admin or Super Admin suspends a buyer's portal access.
**Subject** `Your ALPHA TRADE CENTRE account is suspended` · **Preheader** `Your Alpha Trade Centre portal access has been suspended.` · **Title** `Account access suspended`
**Message** `Your portal access has been suspended. Review the available details below and contact Alpha Trade Centre if you need assistance.`
**Structured Details Box** `Business account`: Business name (`data.businessName`); `Reason / update`: Suspension reason (`data.reason`)
**Security Notice** `Access remains unavailable until an administrator reactivates the account.`
**Data Fields** `name`: Contact person's name; `businessName`: Business name; `reason`: Explanation of account suspension

#### 13. `account-disabled`

**Purpose** Sent when an Admin or Super Admin disables a buyer account.
**Subject** `Your ALPHA TRADE CENTRE account is unavailable`
**Message** `Your buyer account is currently unavailable. Review the details below and contact Alpha Trade Centre support if you need the decision reviewed.`
**Structured Details Box** Business account and mandatory reason.
**Security Notice** Access remains unavailable until an administrator reactivates the account.
**Data Fields** `name`, `businessName`, `reason`

#### 14. `account-reactivated`

**Purpose** Sent when a `suspended`, `disabled`, or `rejected` account is restored to `active` status.
**Subject** `Your ALPHA TRADE CENTRE account is active again` · **Preheader** `Your Alpha Trade Centre buyer account has been reactivated.` · **Title** `Account access restored`
**Message** `Your portal access has been reactivated. You can sign in and continue using your buyer account.`
**Structured Details Box** `Business account`: Business name (`data.businessName`)
**Action Button** `Open buyer portal` (links to buyer portal URL)
**Data Fields** `name`: Contact person's name; `businessName`: Business name

### Category C: Wholesale Orders & Fulfillment

#### 15. `order-confirmation`

**Purpose** Sent to the buyer immediately after a wholesale order is submitted.
**Dynamic Subject** `Order #AT-XXXXXXXXXX received | ALPHA TRADE CENTRE` · **Preheader** `Your wholesale order has been submitted for review.` · **Title** `Order received`
**Message** `Thank you for your order. Our team has received it and will review and confirm it shortly.`
**Structured Details Box** `Business account`: Business name (`data.businessName`); `Order reference`: `#AT-XXXXXXXXXX` (`data.orderNumber`)
**Action Button** `View order history` (links to buyer order history screen)
**Data Fields** `name`: Buyer contact name; `businessName`: Wholesale business name; `orderNumber`: Unique alphanumeric order code (e.g. `AT-9B48E12F0A`)

#### 16. `order-status-update`

**Purpose** Sent whenever an order transitions in fulfillment (`approved`, `processing`, `dispatched`, `delivered`, `rejected`, `cancelled`).
**Dynamic Subject** `Order #AT-XXXXXXXXXX: {Status} | ALPHA TRADE CENTRE` (e.g.
`Order #AT-9B48E12F0A: Dispatched | ALPHA TRADE CENTRE`) · **Preheader**
`There is a new update for your wholesale order.` · **Title** `Order status updated`
**Message** `The status of your order has changed. The latest available details are shown below.`
**Structured Details Box** `Business account`: Business name (`data.businessName`);
`Order reference`: `#AT-XXXXXXXXXX` (`data.orderNumber`); `Current status`: Capitalized readable
status (`Approved`, `Processing`, `Dispatched`, `Delivered`, `Rejected`); `Reason / update`:
Optional tracking note, dispatch courier, or rejection reason (`data.reason`)
**Action Button** `View order history` (links directly to order history)
**Data Fields** `name`: Buyer contact name; `businessName`: Business name; `orderNumber`: Order
reference code; `status`: New order status (`approved`, `dispatched`, etc.); `reason`: Optional
tracking number, courier info, or rejection note

### Category D: Admin Alerts

#### 17. `admin-order-submitted`

**Purpose** Instant alert sent to administrators when a buyer submits a new wholesale order.
**Dynamic Subject** `[New Order Alert] Order #AT-XXXXXXXXXX submitted | ALPHA TRADE CENTRE` ·
**Preheader** `A new wholesale order has been submitted by a buyer and requires review.` ·
**Title** `New order received`
**Message** `A buyer has submitted a new wholesale order awaiting administrative approval and processing.`
**Structured Details Box** `Business account`: Business name (`data.businessName`);
`Order reference`: `#AT-XXXXXXXXXX` (`data.orderNumber`); `Order total`: Total amount in
currency (e.g. `LKR 125,000.00`) (`data.totalAmount`, `data.currency`); `Items count`: Number of
line items (`data.itemCount`); `Contact person`: Buyer contact name (`data.contactName`);
`Delivery address`: Buyer's delivery address (`data.deliveryAddress`)
**Action Button** `Open Admin Console`
**Data Fields** `name`, `businessName`, `orderNumber`, `totalAmount`, `currency`, `itemCount`, `contactName`, `deliveryAddress`

#### 18. `admin-order-cancelled`

**Purpose** Instant alert sent to administrators when a buyer cancels their submitted order before approval.
**Dynamic Subject**
`[Order Cancelled] Order #AT-XXXXXXXXXX cancelled by buyer | ALPHA TRADE CENTRE` · **Preheader**
`An order has been cancelled by the buyer before approval.` · **Title**
`Order cancelled by buyer`
**Message** `The buyer has cancelled their submitted order. Any inventory reservations have been released.`
**Structured Details Box** `Business account`: Business name (`data.businessName`);
`Order reference`: `#AT-XXXXXXXXXX` (`data.orderNumber`); `Order total`: Total amount in
currency (`data.totalAmount`, `data.currency`); `Cancellation reason`: Buyer's stated reason
(`data.reason`)
**Action Button** `Open Admin Console`
**Data Fields** `name`, `businessName`, `orderNumber`, `totalAmount`, `currency`, `reason`

### Category E: Promotional Campaigns

#### 19. `promo-new-products`

**Purpose** Broadcast sent to buyers as the email channel of a `new_products` promotional campaign.
**Subject** `New products have arrived at ALPHA TRADE CENTRE` · **Preheader** `Fresh wholesale inventory is now available on the Alpha Trade Centre portal.` · **Title** `New products just landed`
**Message** `We are excited to announce that new products have arrived and are now available for wholesale ordering on the Alpha Trade Centre portal. Browse the latest additions and stock up today.`
**Structured Details Box** `Campaign`: `New Products Arrived`; `For account`: Business name (`data.businessName`)
**Action Button** `Shop New Arrivals` (links to the buyer portal)
**Data Fields** `name`, `businessName`

#### 20. `promo-promotional-offers`

**Purpose** Broadcast sent to buyers as the email channel of a `promotional_offers` campaign.
**Subject** `Exclusive promotional offers are live at ALPHA TRADE CENTRE` · **Preheader**
`Special promotional deals are now live on the Alpha Trade Centre portal.` · **Title**
`Exclusive offers just for you`
**Message** `Don't miss out on our latest exclusive promotional offers available now on the Alpha Trade Centre portal. Log in to discover special deals curated for wholesale buyers like you.`
**Structured Details Box** `Campaign`: `Promotional Offers`; `For account`: Business name (`data.businessName`)
**Action Button** `View Offers` (links to the buyer portal)
**Data Fields** `name`, `businessName`

#### 21. `feedback-notification`

**Purpose** Internal notification sent to the configured feedback mailbox when an authenticated Buyer or Admin submits portal feedback.
**Dynamic Subject** `[AlphaTradeCentre Feedback] Buyer Portal · Bug · Search issue` · **Preheader** `A new feedback submission requires Super Admin review.` · **Title** `Portal feedback received`
**Structured Details Box** Feedback reference, source portal, category, submitted time, subject, message, submitter snapshot, business account, and optional page path.
**Action Button** `Open feedback in Super Admin Portal` when the configured `SUPER_ADMIN_BASE_URL` is valid.
**Data Fields** `feedbackId`, `submittedAt`, `sourcePortal`, `category`, `subject`, `message`, `submitterName`, `submitterEmail`, `submitterRole`, `businessName`, `pagePath`, `url`

#### 22. `system-alert`

**Purpose** Internal operational alert emitted when automated host storage health changes state or recovers.
**Dynamic Subject** `[AlphaTradeCentre System] Storage Critical`
**Structured Details Box** Severity, root disk usage, available disk, dedicated CI cache usage, check time, and recommended action.
**Action Button** `Open Backup & Recovery` links to the Super Admin portal.
**Data Fields** `severity`, `rootDiskUsage`, `diskAvailable`, `ciCacheUsage`, `checkedAt`, `recommendedAction`, `url`

#### 23. `claim-notification`

**Purpose** Notify a buyer when a replacement or damaged-item claim is submitted or changes state.
**Dynamic Subject** `Claim #AT-XXXXXXXXXX: {Status} | ALPHA TRADE CENTRE`
**Structured Details Box** `Order reference`: Claim order number (`data.orderNumber`);
`Current status`: Localized claim status (`data.status`); `Reason / update`: Claim reason or
state explanation (`data.reason`)
**Action Button** `View order history`
**Data Fields** `name`, `businessName`, `orderNumber`, `status`, `reason`

#### 24. `stock-alert`

**Purpose** Notify a buyer when a subscribed product becomes available again.
**Dynamic Subject** `{productName} back in stock | ALPHA TRADE CENTRE`
**Structured Details Box** `Product`: Product name (`data.productName`)
**Action Button** `Open buyer portal`
**Data Fields** `name`, `productName`

#### 25. `image-enhancement-ready`

**Purpose** Notify the Admin or Super Admin who requested an image enhancement that the queued candidate is ready for review.
**Preheader** The enhanced image is ready for authenticated review in the Admin Console.
**Structured Content** Side-by-side original and enhanced image previews using immutable public media URLs.
**Action Buttons** `Review to approve`, `Review to reject`, and `Open review in Admin Console`
open the authenticated review interface. Email links never mutate approval state; the reviewer
must confirm the decision in the Admin Console so mail scanners cannot approve or reject an
image.
**Data Fields** `name`, `imageLabel`, `originalImageUrl`, `enhancedImageUrl`, `approveReviewUrl`, `rejectReviewUrl`, `reviewUrl`

---

### Catalog Staff welcome email (`catalog-staff-welcome`)

Sent to the Admin-provided staff email when an account is created or an invitation
is resent. Contains the staff name, email address, temporary password and configured
Admin dashboard sign-in link. Email OTP and replacement of the temporary password
are mandatory before catalog access. Temporary passwords are never written to audit
logs or stored in plaintext. If delivery fails, the account remains gated and Admins
can resend; resending rotates the password and revokes existing sessions.

Group 1 retains this welcome template and existing verification/reset ownership;
no new permission policy is granted by an email link. Account creation with its
access assignment must be atomic before provider delivery. `invitation_sent`
continues to report the mail result independently of committed identity state;
failed delivery/rotation must not be described as an account rollback or retried
as new account creation. [Access control](./ACCESS_CONTROL.md) records the local
implementation and still-open invitation/setup failure acceptance.

### Selected Admin low-stock email (`staff-low-stock`)

Transactional inventory alert for an explicitly selected active Admin with current
`inventory.read`. Catalog Staff retain in-app delivery only. The queue is created
in the same transaction as the low-stock notification and delivery record; replay
of a processed delivery does not enqueue again. Existing stable email-outbox keys
and bounded retry/provider fallback apply. Immediately before each provider call,
the worker revalidates selection, active Admin role, inventory permission, matching
portal/auth email and verified email ownership under the policy/configuration
locks. Removed or ineligible recipients become terminal failed outbox entries
with `LOW_STOCK_RECIPIENT_INELIGIBLE`, with no provider call or retry loop.

English/Tamil/Sinhala templates include `productName`, crossing-time `available`,
`threshold` and `unit`. These are episode snapshots, not a claim of current stock;
the email asks the recipient to review current inventory. No price, Buyer details,
authentication token or state-changing action link is included. This addition is
implemented locally; production email delivery remains unverified and undeployed.

## 3. Data Fields Summary Matrix

| Template Name              | `name` | `code` | `url` | `businessName` | `orderNumber` | `status` | `reason` |
| :------------------------- | :----: | :----: | :---: | :------------: | :-----------: | :------: | :------: |
| `catalog-staff-welcome`    |   ✓    |   —    |   ✓   |       —        |       —       |    —     |    —     |
| `verify-email`             |   ✓    |   —    |   ✓   |       —        |       —       |    —     |    —     |
| `buyer-verification-otp`   |   ✓    |   ✓    |   —   |       —        |       —       |    —     |    —     |
| `reset-password`           |   ✓    |   —    |   ✓   |       —        |       —       |    —     |    —     |
| `password-changed`         |   ✓    |   —    |   —   |       —        |       —       |    —     |    —     |
| `new-session`              |   ✓    |   —    |   —   |       —        |       —       |    —     |    —     |
| `admin-otp`                |   ✓    |   ✓    |   —   |       —        |       —       |    —     |    —     |
| `super-admin-otp`          |   ✓    |   ✓    |   —   |       —        |       —       |    —     |    —     |
| `mfa-reset`                |   ✓    |   —    |   —   |       —        |       —       |    —     |    —     |
| `application-received`     |   ✓    |   —    |   —   |       ✓        |       —       |    —     |    —     |
| `application-approved`     |   ✓    |   —    |   —   |       ✓        |       —       |    —     |    —     |
| `application-rejected`     |   ✓    |   —    |   —   |       ✓        |       —       |    —     |    ✓     |
| `account-suspended`        |   ✓    |   —    |   —   |       ✓        |       —       |    —     |    ✓     |
| `account-disabled`         |   ✓    |   —    |   —   |       ✓        |       —       |    —     |    ✓     |
| `account-reactivated`      |   ✓    |   —    |   —   |       ✓        |       —       |    —     |    —     |
| `order-confirmation`       |   ✓    |   —    |   —   |       ✓        |       ✓       |    —     |    —     |
| `order-status-update`      |   ✓    |   —    |   —   |       ✓        |       ✓       |    ✓     |    ✓     |
| `admin-order-submitted`    |   ✓    |   —    |   —   |       ✓        |       ✓       |    —     |    —     |
| `admin-order-cancelled`    |   ✓    |   —    |   —   |       ✓        |       ✓       |    —     |    ✓     |
| `promo-new-products`       |   ✓    |   —    |   —   |       ✓        |       —       |    —     |    —     |
| `promo-promotional-offers` |   ✓    |   —    |   —   |       ✓        |       —       |    —     |    —     |
| `feedback-notification`    |   —    |   —    |   ✓   |       ✓        |       —       |    —     |    —     |
| `system-alert`             |   ✓    |   —    |   ✓   |       —        |       —       |    —     |    —     |
| `claim-notification`       |   ✓    |   —    |   —   |       ✓        |       ✓       |    ✓     |    ✓     |
| `staff-low-stock`          |   —    |   —    |   —   |       —        |       —       |    —     |    —     |
| `stock-alert`              |   ✓    |   —    |   —   |       —        |       —       |    —     |    —     |
| `image-enhancement-ready`  |   ✓    |   —    |   ✓   |       —        |       —       |    —     |    —     |

---

## 4. Delivery Infrastructure & Fallback Architecture

1. **Transactional Outbox Guarantee**: backend business actions write to
   `email_outbox` in the same database transaction; the background worker
   processes rows asynchronously via
   `backend/app/modules/notifications/outbox.py` (imported as `outbox_service`
   in `backend/app/modules/notifications/worker.py`) with automatic retries,
   exponential backoff, and scheduled retry timestamps (`next_attempt_at`).
2. **Primary Provider (UseSend HTTPS API)**: centralized sender
   `mail@alphatradecentre.com`, display name `Alpha Trade Centre`, and
   high-priority headers (`X-Priority: 1`) on authentication/OTP messages.
3. **Secondary Provider (Resend Fallback)**: if UseSend errors or times out, the
   auth-service mailer falls back to Resend (`MAIL_FALLBACK_PROVIDER=resend`)
   using the same durable idempotency key; SMTP remains available as
   `MAIL_FALLBACK_PROVIDER=smtp` for development/rollback. No message is lost
   during a provider outage while a fallback is configured.
