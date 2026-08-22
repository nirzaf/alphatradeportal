# Portal Feedback

> **Status:** Current implementation
> **Owner:** Backend feedback module, shared feedback dialog, and Super Admin portal
> **Migration:** `035_portal_feedback`

Portal feedback is an authenticated channel for Buyer Portal and Admin Console
users to report a general question, bug, feature request, or support issue. It
is not an anonymous contact form and does not accept attachments, analytics
identifiers, or arbitrary recipient addresses.

## Submission contract

The browser sends only `category`, `subject`, `message`, and an optional
relative `pagePath`. The server determines the source portal and snapshots the
authenticated portal identity at submission time. Subjects are trimmed and
bounded to 160 characters; messages are trimmed and bounded to 5,000
characters; page paths must begin with `/` and cannot contain a scheme,
protocol-relative host, or control character.

Buyer submissions use `POST /api/v1/feedback`. Admin submissions use
`POST /api/v1/admin/feedback` and require the existing Admin role and email-OTP
session gate. Anonymous users and non-active accounts are rejected.

## Transaction and mail behavior

The feedback row and exactly one pending `feedback-notification` email outbox
row are created in the same database transaction. The request never calls the
mail provider synchronously. The recipient is the configured
`FEEDBACK_NOTIFICATION_EMAIL` (default `quadrtate.lk@gmail.com`); it is never
supplied by the browser. The email includes escaped submission details and a
Super Admin deep link when `SUPER_ADMIN_BASE_URL` is valid.

The notification template is centralized in
`auth-service/src/templates.ts`, uses the official branded shell, and omits
optional empty fields. Full feedback messages are never written to application
logs or audit metadata.

## Super Admin review

Super Admin uses the protected `/api/v1/super-admin/feedback` list/detail/update
routes. The UI supports bounded newest-first filtering by status, source,
category, search, and pagination. A Super Admin can move an entry through
`new`, `in_review`, `resolved`, or `dismissed`, and can save internal notes.
Notes are never returned to the Buyer or Admin submission surfaces and are not
copied into audit events. Updates use a row lock, preserve resolution metadata,
and create a sanitized `super_admin_feedback_updated` audit event.

The portal navigation section is `feedback`. A detail deep link is
`/?section=feedback&feedbackId=<id>`. No raw database browser entity, delete
operation, attachment, public share link, or provider credential is exposed.

## Configuration and operations

Set `FEEDBACK_NOTIFICATION_EMAIL` in the production environment and keep it
root-only with the other deployment configuration. `SUPER_ADMIN_BASE_URL` is
used only to build the review link in queued notification data. Mail delivery,
retry, provider webhooks, and delivery auditing continue to use the existing
centralized outbox and mail transaction pipeline.

Validate the feature with:

```bash
npm run check:docs
npm run check:api-contract
npm run build
npm run test:backend -- --no-cov backend/tests/test_feedback.py
pnpm --filter @alphatrade/shared run test
pnpm --filter alpha-trade-portal run typecheck
pnpm --filter alpha-trade-admin run typecheck
pnpm --filter alpha-trade-super-admin run typecheck
```
