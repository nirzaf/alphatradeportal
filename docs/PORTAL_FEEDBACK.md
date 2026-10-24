# Portal Feedback

Use this document for authenticated Buyer/Admin feedback capture, the
transactional notification, private artifact handling, and Super Admin review. It
does not define the review permission model
([Project features](./PROJECT_FEATURES.md) §10.3) or the notification outbox
retry policy ([Reliability](./RELIABILITY.md)).

> **Status:** Current implementation
> **Last code audit:** 2026-09-03
> **Owner:** Backend feedback module, shared feedback dialog, private artifacts, and Super Admin portal
> **Feature migration:** `037_feedback_artifact_retention` (not the repository head)

Portal feedback is an authenticated channel for Buyer Portal and Admin Console
users. It accepts multipart text fields, a sanitized viewport screenshot when
capture succeeds, and a strict diagnostic JSON report.

## Submission contract

Buyer submissions use `POST /api/v1/feedback` and require an active Buyer role.
Admin Console submissions use `POST /api/v1/admin/feedback`. Admins and Catalog
Staff use the email-OTP gate; Catalog Staff must also complete initial password
setup and retain a live verified session. Elevated Super Admin access is unchanged.
Catalog Staff may submit feedback but cannot read, review or manage feedback. Anonymous users, non-active accounts,
and cross-role callers are rejected. Source portal and submitter identity are
always assigned server-side.

The client captures only the designated visible portal root. The feedback
dialog is excluded, form values and marked sensitive elements are masked, and
diagnostics are kept in a bounded in-memory ring buffer. Diagnostics include
React boundary errors, window errors, unhandled rejections, authenticated API
failures, request IDs, and genuine stacks only when an error supplied one. No
console history, browser storage, user agent, tokens, cookies, request bodies,
or arbitrary server logs are captured.

Page paths are canonical same-application pathnames: no query, fragment, host,
scheme, backslash, percent-decoded backslash, or control character.

Buyer and Admin use the same shared capture implementation. The capture engine
supports the modern CSS color functions emitted by Tailwind CSS 4, including
`oklch()`, and renders at a bounded 1x scale so high-density displays do not
produce unexpectedly oversized uploads. Before rendering, cross-origin and
invalid images, CSS background URLs, SVG image nodes, video, and iframe content
are neutralized in the cloned document; image loading is bounded to two seconds.
If the first render still fails, a second attempt neutralizes all images before
rendering. This prevents a slow or misconfigured CDN asset from making feedback
capture fail or hang while preserving the surrounding UI evidence.

Capture dimensions must be finite, positive, and bounded to the visible
viewport at 1x scale, including when the portal root is scrolled or partially
outside the viewport. Screenshot-dimension regression checks must inspect the
resulting image rather than treating a successful capture promise as proof.

## Dialog and save-protection contract

The approved UI fixes require capture/submission progress and actionable errors
to remain visible in the feedback dialog, with submission success clearly
acknowledged. Pending submission prevents duplicate sends and accidental
dismissal; recoverable failures preserve the draft for retry. Unsaved feedback
requires discard confirmation, and field validation identifies and focuses the
invalid input.

Super Admin feedback review preserves its draft and saved baseline during
background refreshes. While saving, review fields are disabled and dismissal
is blocked; a successful save installs the returned baseline. Review success
and failure messages appear inside the active detail dialog, while list-fetch
errors remain in the list. Screenshot previews use positive attachment width
and height metadata when available and retain responsive size constraints;
missing or invalid dimensions are omitted. These control requirements do not
constitute a full accessibility conformance assessment.

## Transaction, storage, and mail behavior

The feedback row, one diagnostics attachment, optional screenshot attachment,
and exactly one pending `feedback-notification` email outbox row are created in
the same database transaction. Diagnostics are mandatory. A screenshot is
normally mandatory, with an explicit client capture-failure acknowledgement
allowing a trusted diagnostics-only submission.

Screenshots are validated, metadata-stripped, resized, and re-encoded as WebP.
Diagnostic JSON is strictly validated, redacted server-side, wrapped with
trusted server metadata, and canonically serialized. The configured
`FEEDBACK_DIAGNOSTICS_MAX_BYTES` limit is enforced before and after canonical
serialization; the default is 256 KiB. Both artifacts use unpredictable keys
in the private `FEEDBACK_STORAGE_BUCKET`, which must be distinct from
`RUSTFS_BUCKET`. No public or pre-signed URL is returned.

The email goes to `FEEDBACK_NOTIFICATION_EMAIL`, which production Compose
requires explicitly; `.env.example` and the local default use
`superadmin@example.com`. It includes feedback identity, status, user ID,
capture status, diagnostic event count, the authenticated Super Admin deep
link, and the canonical redacted diagnostic JSON as one bounded attachment.
The screenshot remains available only through authenticated Super Admin
retrieval and is never attached to email. Bucket names, object keys, and
storage URLs are not sent to the mail service. Full feedback content and
artifact content are excluded from application log metadata.

## Super Admin review

Super Admin uses the protected list/detail/update routes and
`GET /api/v1/super-admin/feedback/{feedback_id}/attachments/{attachment_id}`
for private authenticated artifact retrieval. The UI supports bounded filters,
debounced and abort-safe list loading, screenshot preview, diagnostic download,
legacy-missing and diagnostics-only states, and one explicit combined status /
internal-notes save. Unsaved drafts are preserved after recoverable errors and
warn before closing. Submitted page paths are rendered as plain text.

The private bucket has a mandatory lifecycle of no more than 14 days. The
application and worker wait for private-bucket initialization to complete. The
worker also removes referenced artifact objects and metadata after 14 days,
marks the feedback artifact state as expired, and reconciles unreferenced
objects. Orphan reconciliation lists only the `feedback/` prefix, scans every
storage page before deleting anything, and selects only the globally oldest
eligible objects up to the configured batch size. Listing failures and
malformed continuation responses fail closed, while individual delete failures
do not stop the remaining bounded attempts. Logs contain counts and durations,
never object keys or continuation tokens.

## Validation

```bash
pnpm run check:docs
pnpm run check:api-contract
pnpm run build
python3 -m pytest -m "not integration" backend/tests
PYTHONPATH=backend python3 -m pytest -q \
  backend/tests/test_feedback_artifact_cleanup.py \
  backend/tests/test_feedback_diagnostics_limits.py \
  backend/tests/test_feedback_authorization_http.py
pnpm --filter @alphatrade/shared run test
pnpm exec playwright test e2e/feedback-screenshot.spec.ts --project=chromium
```
