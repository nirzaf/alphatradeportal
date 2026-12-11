# WhatsApp commerce

This register records local implementation and verification. AlphaTrade has no active WhatsApp commerce channel from this work.

## Baseline

The starting worktree and fetched `main` matched `53a91fd4c01e57d2ef6fe539fbb6f20e63d8ce61` with no user edits. This supersedes the specification's reviewed baseline. The starting Alembic head was `077_facebook_publication_history`. No production environment was accessed for this implementation.

Baseline `bun run build`, `bun run check:migrations` and 99 focused order, stock visibility, order webhook and architecture tests passed using the existing repository environment.

## Implementation register

| Task   | Status      | Verified behavior or remaining acceptance                                                                                                                                                                                                                               |
| ------ | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WA-001 | Implemented | Local and remote `main` now agree at `67148062052168e51c393ea11058793292c7dd96`. Two incoming merge commits had no source-tree changes. Existing local edits were preserved.                                                                                            |
| WA-002 | Implemented | Flags default off. The empty pilot list authorizes zero recipients. Unit tests cover incomplete and malformed configuration.                                                                                                                                            |
| WA-003 | Partial     | Migration 078 adds twelve channel tables. Disposable PostgreSQL exercised schema upgrade, retained a synthetic receipt across source downgrade and re-upgrade, and enforced event and delivery uniqueness. Complete recovery qualification is open.                     |
| WA-004 | Partial     | Fixed-origin Graph API transport with bounded responses and sanitized outcomes. Fake transport covers accepted, confirmed rejection, timeout, throttling and unexpected responses. Provider approval and template variable checks remain open.                          |
| WA-005 | Partial     | Signed WABA and number validation, bounded encrypted intake, PostgreSQL deduplication and acknowledgement after commit. Exhaustive malformed and retention cases remain open.                                                                                           |
| WA-006 | Partial     | Inbound leases and durable service dispatch. A fake provider sees the committed attempt before I/O. Concurrent dispatch and subsequent polling make one call when a response is lost. Backpressure and template delivery remain open.                                   |
| WA-007 | Partial     | Verified-phone matching, live session, explicit single-use link, and revocation. PostgreSQL covers mismatch and replay. Chromium independently verified the link dialog and URL fragment removal against synthetic route responses.                                     |
| WA-008 | Partial     | Explicit live Buyer grant for private commerce and shared pricing/inventory, with no synthetic JWT. All lock-wait and revocation races remain to be exercised.                                                                                                          |
| WA-009 | Partial     | Separate versioned opt-ins default off. Withdrawal and signed STOP remove eligible optional work. Buyer profile can manage preferences and unlink. Optional outbound delivery is pending.                                                                               |
| WA-010 | Partial     | Signed Browse and product selection use the authorized shared catalogue. Canonical quantities and selling basis are shown. Category paging and stock-visibility parity coverage remain open.                                                                            |
| WA-011 | Partial     | Shared canonical quote and expected price/unit fields. Complete contextual and quantity-price parity coverage remains open.                                                                                                                                             |
| WA-012 | Partial     | Browse → Select → Quantity writes the same versioned cart as the Buyer portal. PostgreSQL verifies the write and checkout. Clear, remove, and full cross-surface race coverage remain open.                                                                             |
| WA-013 | Partial     | Shared order writer and inventory reservation. Direct concurrent and signed-duplicate confirmations produce one submitted order, one attribution and one reserve command. Broader rollback and expiry races remain open.                                                |
| WA-014 | Partial     | Chat reviews item quantities, units, line totals, order total and profile address before explicit confirmation. Oversized reviews fall back to the portal. Replacement addresses and optional order details remain open.                                                |
| WA-015 | Partial     | Owned recent orders and exact reference tracking reuse the order owner. Tests cover current status, localized label, missing reference and expired session. Paging and foreign-order acceptance remain open.                                                            |
| WA-016 | Partial     | Scoped product and checkout actions and three-language chat commands. Remaining menus, human handover, navigation, and action cases are open.                                                                                                                           |
| WA-017 | Partial     | English, Tamil and Sinhala for current Buyer/Admin surfaces and chat commands. Complete error catalogue and language switching remain open.                                                                                                                             |
| WA-018 | Pending     | Flow data-exchange endpoint, encryption vectors, screen definition, published Flow verification and chat fallback acceptance.                                                                                                                                           |
| WA-019 | Partial     | In-window optional updates queue from canonical order creation and transitions using an encrypted history reference. PostgreSQL verifies deduplication and consent withdrawal before send. Out-of-window approved-template delivery remains open.                       |
| WA-020 | Partial     | Authorized read-only WABA number membership check and approved template inventory. App mode, registration, webhook subscription and send authority remain unverified. Versioned template mappings are pending.                                                          |
| WA-021 | Partial     | Staff can view the bounded inbox, take over or release a conversation, and queue a reviewed reply. PostgreSQL verifies takeover cancels queued bot work and repeated reply operation IDs create one job. Cursor pagination and staff-to-staff reassignment remain open. |
| WA-022 | Pending     | Reviewed consent-based campaigns, recipient snapshot, cancellation and delivery proof. Marketing stays off.                                                                                                                                                             |
| WA-023 | Partial     | Authorized bounded order-source analytics report current status, count, distinct buyers and order value. Consent, campaign and delivery aggregates remain open.                                                                                                         |
| WA-024 | Partial     | Marketing Hub WhatsApp tab and diagnostics. Chromium verified an explicit check and browser Back with synthetic responses. Staff and campaign views remain open.                                                                                                        |
| WA-025 | Partial     | Buyer profile shows the masked connection, editable order-update and marketing preferences, and explicit unlink. Public entry and privacy disclosures remain open.                                                                                                      |
| WA-026 | Partial     | Signed webhook → shared catalogue/cart → checkout → duplicate confirmation on disposable PostgreSQL, fake-provider ambiguous dispatch, and separate Buyer/Admin Chromium journeys. Full tri-language workflow and staff operations remain open.                         |
| WA-027 | Blocked     | Contract and migration checks executed. Full CI passed 3,042 backend unit tests and 1,626 PostgreSQL tests on an earlier local snapshot, then failed branch coverage at 43.99% against 45%. The release gate remains open.                                              |
| WA-028 | Partial     | Disabled flags and provider evidence below. Full local acceptance, migration rehearsal and owner-side authorization remain outstanding.                                                                                                                                 |

## Verification

- Repository baseline used the same source tree as the current remote merge tip. Worktree edits from the previous local implementation were preserved.
- `bun run check:phase` exited 0 on the updated worktree. It includes migration safety, formatting, lint, workspace type checks, route/API contract, documentation and localization.
- Disposable PostgreSQL tests run using the repository test-integration image with the pinned Python dependencies. Nine focused cases covered concurrent ingress, committed acknowledgement, ambiguous dispatch, Buyer linking and consent, exact checkout, disabled Admin diagnostics and staff takeover/reply identity. Earlier related PostgreSQL regression run passed 126 selected tests.
- `bun run test:ci` exited 1 at the backend branch threshold. Application builds and PostgreSQL execution passed before the gate failed. No verification threshold was changed.
- The Buyer link and Admin diagnostics browser cases passed in Chromium on the isolated stack. Their app API responses were stubbed to exercise the UI. The signed webhook and canonical order tests independently use real backend code and PostgreSQL. The complete staff workflow is outstanding.
- `bun run test:e2e:blocking` passed the 18-test PWA stage. The following suite reported 121 passed, one skipped, one failed and 108 did not run. The failing session termination test waited for the current session's **End session** control for 90 seconds on both attempts. A fresh-stack focused rerun passed that case alongside Buyer linking and Admin diagnostics. A separate Chromium run passed Admin diagnostics and inbox takeover. The full blocking suite remains open.

## Provider and activation

The operator reports the number ending 7281 is Connected. Provider permissions, webhook subscription, template approval and Flow publication have not been independently verified. Meta documents Graph `v26.0` as available. The implementation pins this version for the initial channel contract. The app owner's actual version, WABA ownership, phone-number connection, app permissions, approved template locales and Flow publication remain unverified. See the [Graph API versions](https://developers.facebook.com/docs/graph-api/changelog/versions), [WhatsApp Cloud API overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/), [webhooks guide](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/), [Flows changelog](https://developers.facebook.com/documentation/business-messaging/whatsapp/flows/changelog), and [Business Messaging Policy](https://business.whatsapp.com/policy).

Keep both `WHATSAPP_ENABLED` and `WHATSAPP_LIVE_ENABLED` false until the implementation and activation are separately qualified. Current code can authenticate and retain events, dispatch bounded service replies, and invoke shared checkout operations from trusted channel code. The end-to-end buyer and staff experience is incomplete. A valid local configuration does not confirm provider connection or authorization. The pilot set defaults to empty, which authorizes no recipient. Provider access, consent and current buyer authorization are separate checks.

Migration 078 adds empty channel-owned tables. Source rollback must retain the schema and receipts. The old source cannot run the WhatsApp worker or reconcile an active dispatch, so the forward migration is classified recovery controlled. No production migration or rollback has been rehearsed by this implementation.

## Owner onboarding and disable procedure

1. In Meta Business Settings, confirm that the app, WABA and test phone number
   belong to the intended business. Confirm the API credential's assigned
   WABA and messaging/management grants. Complete any owner-required identity,
   contact verification or App Review in Meta. Use the Admin membership check
   as independent WABA evidence. The membership check does not verify
   messaging grants or app mode.
2. After separate release approval, supply `WHATSAPP_WABA_ID`,
   `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`
   and `WHATSAPP_WEBHOOK_VERIFY_TOKEN` using the existing server-side
   deployment secret mechanism. Use the intended scoped app credential and
   keep logs and browsers free of secret values. Populate
   `WHATSAPP_PILOT_RECIPIENTS` only with opted-in operator test numbers.
3. The subscription callback is
   `https://api.<BASE_DOMAIN>/api/v1/webhooks/whatsapp`. In the WhatsApp
   product, verify the callback and subscribe that WABA to the messages
   field. Require a signed synthetic or separately authorized pilot receipt
   before recording successful subscription. The Flow callback
   `https://api.<BASE_DOMAIN>/api/v1/webhooks/whatsapp/flows` is reserved by
   the specification and awaits implementation. Keep Flows disabled until
   the endpoint, protected key registration and published Flow are verified.
4. Review each proposed utility and marketing template in WhatsApp Manager.
   Record the approved name, category, exact locale, variable definitions
   and date for English, Tamil and Sinhala. Keep campaign and optional
   utility delivery off pending application-side template mapping and send-time
   verification. Confirm the current provider rates before enabling a chargeable
   pilot. [Meta pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/)
5. The local test suite uses a fake provider and separate PostgreSQL data.
   For a separately authorized production pilot, keep global live mode off
   and limit recipients to the reviewed allowlist. If paused or rolled back,
   turn the feature flags off through normal controlled deployment. Preserve
   existing queued and historical receipts for investigation. Treat in-flight
   or unconfirmed outcomes as unknown until reconciled. Source rollback must
   preserve channel tables. Follow the [deployment runbook](./DEPLOYMENT.md)
   for any migration or recovery-controlled activation.
