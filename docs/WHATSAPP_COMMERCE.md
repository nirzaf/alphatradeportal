# WhatsApp commerce

This register records local implementation and verification. AlphaTrade has no active WhatsApp commerce channel from this work.

In Admin → Marketing Hub → WhatsApp, **Reason for this action** is optional
for reviewed campaign confirmation and staff transfers. A supplied note must
contain 10–500 characters after trimming. The actor, approval, recipient
consent, assignment and exact retry checks still apply. After an uncertain
response, the original command retains the note, including an empty one.

## Super Admin ordering controls — local candidate

The fixed Super Admin routes are separate from Admin → Marketing Hub.
Support sessions cannot use them. Super Admin → System settings → WhatsApp
ordering requires current elevation, with recent verification for changes
and provider checks. Save replaces all credentials while disabled and resets
pilot evidence. The encrypted record in system settings is versioned and
excluded from public settings. Credentials and recipients are write-only.
Disable the channel before rotating the connection or replacing mappings.
Refresh saved state after any interrupted change. No action retries a send.

**Templates.** Use the versioned JSON format shown in the form. Map each
of `pilot_test`, `submitted`, `approved`, `rejected`, `processing`,
`dispatched`, `delivered` and `cancelled` to distinct approved UTILITY
name and language pairs for en, ta and si. Use body-only positional templates.
The pilot has no variables. Other mappings permit `order_reference`,
`order_status` and `portal_link` in their reviewed order. Submit and
approve templates in Meta. The portal reads approval metadata only.

**Pilot and launch.** Confirm the exact deployment, webhook, consent,
three-language checkout, order and inventory, tracking, notification, billing,
business, app and operational evidence. The operator must independently
review and retain that evidence before granting time-limited approval. The
server requires a processed signed inbound message, delivered pilot utility,
attributed order and delivered update for its transition on the same linked
conversation during this pilot. A test fixture is never production evidence.
The owner binds the displayed review ID and a UTC Unix expiry to the
deployment via `WHATSAPP_OWNER_APPROVAL=<review-id>:<expiry-seconds>` and
the two deployment switches. Expiry cannot exceed seven days from pilot
start. The authorized Super Admin then checks the connection and explicitly
confirms LIVE. The worker verifies provider membership, templates and any
enabled Flow before processing. Configuration changes, a different release
or an expired approval block live operations. Disable and repeat qualification
for a new pilot. A disabled record overrides environment credentials. If the
record is unreadable, keep deployment switches off and recover the original
encryption key without deleting evidence.

**Verification boundaries.** Disposable PostgreSQL coverage in
`backend/tests/integration/test_whatsapp_control.py` covers encrypted
persistence, version races, step-up, receipt matching and expiry. Chromium
in `e2e/whatsapp-settings.spec.ts` covers the Super Admin form and cancellation.
The signed synthetic buyer journeys in `e2e/whatsapp-commerce.spec.ts` cover
English, Tamil and Sinhala. The real business app association, provider
approval, paid delivery and production pilot require separate evidence.

## Release evidence — December 12, 2026

Local and remote main reached `c287e2d0094ba73e41da7bd2e8c858d09add12d3` after the approved push. [Release Gate](https://github.com/nirzaf/alphatradeportal/actions/runs/48887056025) passed all four jobs. Hosted coverage measured 88.41% lines, 74.99% branches and 85% changed lines. Browser jobs passed 18 PWA, 133 desktop and 108 responsive cases with one existing skip. [Security Checks](https://github.com/nirzaf/alphatradeportal/actions/runs/48887056136) passed. [Production CD](https://github.com/nirzaf/alphatradeportal/actions/runs/48888833314) stopped at `high_risk_automatic_release` for both 078 and 079. The host reported release `22c69f44f0cf54a7e1503d929410282e7c3442ad`, schema `077_facebook_publication_history` and no activation marker. The public storefront returned HTTP 200.

The last local zero-retry CI run passed 3,206 backend unit tests, 1,706 PostgreSQL cases, 18 PWA cases and 241 Playwright cases with one existing skip. Backend branches reached 75.00% and changed lines reached 85%. The synthetic media filename constant was renamed before commit and the native rehearsal was repeated. The hosted runs above qualify the committed source.

**WC-027 remains partial.** The committed native recovery probe and 456 recovery, operator and migration policy tests passed. Separate isolated Docker rehearsals built backend, auth and auth migration images from a Git archive of the candidate for ARM64 and AMD64. Both restored a synthetic PostgreSQL 18.7 dump to a separate database, ran 077 → 078 → 079, verified the schema guards and compared retained row counts and content hashes. With auth unavailable, readiness returned 503 and the workers stayed stopped. The same candidate restarted at 079 without another migration. Readiness and public business content returned 200, anonymous catalog access returned 401, and notification, media and maintenance heartbeats advanced. The AMD64 rehearsal also verified the maintenance nginx configuration returned 503 for storefront, auth and API paths. The internal network had no published ports. These checks used synthetic data and disabled WhatsApp.

At the c287e2d0 deployment check, the installed host policy lacked a 079 profile. In that candidate, `recovery_release_plan.validate_evidence` rejects profile 6 for activation, and `recovery-controlled-release.sh` excludes it from trusted builds and activation. A reviewed root runner must bind candidate images, a release-specific database and media checkpoint, live writer fencing, forward recovery, restart and marker clearance. Isolated checks cannot authorize that transition. Preserve 077 and keep WhatsApp disabled until those requirements pass.

### WC-027 follow-up qualification

[Profile 7](./DEPLOYMENT.md#profile-7-for-the-whatsapp-release-from-077-through-079) separates the candidate-only root release from profile 6. The new image runner checks the approved image graph, synthetic restore, 077 → 079 upgrade, 078 receipt retention, private outage and restart. The operator requires hosted evidence, a verified checkpoint, disabled channel settings, root review and the existing writer fence. Current local rehearsal results cover the application and auth images built from c287e2d0, with independent synthetic PostgreSQL and nginx. The complete protected host image set and live recovery evidence remain required. No pilot or live delivery is authorized by this work.

## Historical intake — December 11, 2026

Local `main`, `origin/main`, and `git ls-remote origin refs/heads/main` agreed at
`3a0a068e5995d4c8f8f66b9e1e0c4a8c104ff351`. The single worktree was clean;
its pre-change binary diff was saved and empty. No candidate commit was made.
The source schema at start was 078, not evidence of a production schema. All
four activation flags default false; an empty pilot list allows nobody.

GitHub's exact-SHA Release Gate **48834460400** and Security Checks
**48834460247** succeeded on December 11. Production CD **48837639965** failed
closed with `high_risk_automatic_release` for 078. It was not rerun. The
43.99% result below is a historical local result, not the hosted result or a
measurement of this worktree. No production inspection, checkpoint or Meta
account check was performed. Do not activate this worktree.

### Local checks and acceptance boundaries

- Baseline: **173** focused backend tests and **9** WhatsApp PostgreSQL cases passed.
  Bun 1.4.5, Node 26.13.0. Disposable private PG 18.6 with Alembic and real
  Better Auth migrations for narrow tests; Python 3.13.2, dependencies installed
  from both hashed locks in a private virtualenv. The scripted integration
  stack uses its separate pinned PG image.
- **WC-002 (WA-003/013/018/021/022):** additive 079 preserves 078 and all twelve
  tables; exact link/action context, immutable HMAC payload identity, nullable
  campaign review/recipient evidence. No sensitive backfill. `high_risk`,
  irreversible, requires Recovery Point; older active writers are incompatible.
  Recorded **41 passed** (migration-safety, payload-identity and completion
  migration suites). Fallback rehearsal ran actual disabled 078 application
  code on 079, checked canonical order/attribution and accepted send receipts
  before/after marker downgrade and re-upgrade. Five 10,000-row fixture query
  plans used indexes; only the parent campaign claim index was added. This is
  not a production or recovery-controller rehearsal.
- **WC-003/004 (WA-007/008/009/016):** `actions.py`, `authority.py`, Buyer
  preferences and verified STOP handle live grants, sender/link instance,
  expiry after waits, independent consent versions and cancellation. The
  focused authority suite added **23 real-PG cases**; its run together with
  existing channel PG/unit cases was **114 passed**. Action helper coverage is
  not evidence that every interactive commerce handler invokes it.
- **WC-007 (WA-006/021):** `send_staff_reply` now compares a retained canonical
  keyed digest. `test_staff_takeover_cancels_pending_bot_action_and_requires_version`
  checks exact replay and different-content conflict after display text erasure.
- **WC-012/013 (WA-011–014):** `prepare_checkout` stores a versioned, encrypted
  `OrderCreate` plus choice and identity basis; `submit_buyer_order` compares
  cart lines/version and freshly reads the locked profile only for default
  addresses. `test_channel_confirm_has_one_canonical_order_and_reservation`
  passed both variants on disposable PG, including observed lock waits, explicit
  replacement, rejection of an old body, replay after idempotency deletion,
  and one canonical order/reservation. This does not prove all UI detail entry.
- **WC-015/016 (WA-004/018–020):** signed encrypted transport and template
  matching are separately tested: **32 passed** in the Flow transport and
  template suites. Neither encrypted ping nor mock template metadata establishes
  a published checkout Flow, real approval or delivery permission.
- **WC-022 (WA-023):** `channel_analytics` aggregates only attributed canonical
  orders, active link records, separate consents, distinct snapshotted campaign
  buyers and current outbox states. `test_report_counts_current_facts_once_with_half_open_utc_boundaries`
  passed in real PG. No recipient identities, private text or paid-revenue claim.
- **WC-026 (WA-027):** new provider route has an exact inventory owner. The
  original Nginx API access log exposed synthetic challenge/verify values via
  a referrer in an isolated container. Same fixture after the change: API and
  auth routing preserved; neither sentinel present. Application and forwarded
  log redaction also cover the handshake. OpenAPI and TS generated from source.
- Baseline regression runs, **not final release qualification**: Auth **145 passed,
  8 optional PG tests skipped** without a DB URL; shared **455**, Buyer **388**,
  Admin **809**, Super Admin **199** passed. Gate counts are not substitutes for
  the new provider-free browser acceptance scenarios.

### Historical continuation checks

- The Admin inbox requests the cursor response for conversation and message history. The connection panel displays server-reported consent and delivery aggregates and lets an operator explicitly review and queue an eligible pilot template. An unconfirmed attempt retains the exact command for replay.
- The pilot write route uses the existing business-content authorization policy with support sessions forbidden. The regenerated OpenAPI contract and 93 authorization and contract tests passed.
- The focused WhatsApp and recovery tests passed (536). The 077→079 runtime probe passed against a disposable PostgreSQL restore and local media fixture. The probe explicitly leaves production activation, fallback deployment and host resume unqualified.
- The isolated Chromium navigation suite passed all 23 scenarios, including cursor paging, staff takeover, explicit pilot review and same-command retry with stubbed provider-facing responses. This is UI regression evidence only.
- An earlier local CI run passed 3,160 backend unit and 1,690 PostgreSQL integration tests. It stopped at 43.14% backend branch coverage against the unchanged 45% floor, before aggregate browser execution.
- Campaign review, fanout and cancellation have PostgreSQL evidence. The typed Admin campaign client has a focused request serialization test covering exact replay and explicit writes. The Admin campaign panel supports explicit preview, exact in-memory replay, paged history, receipt counts and cancellation confirmation. WhatsApp workspace views and campaign selection/pagination are URL-owned and covered by focused navigation unit tests. Full inbox assignment/filter work, public Buyer entry acceptance and the complete three-language provider-free browser journey remain open.

## Local continuation audit — December 12, 2026

`HEAD` and fetched `origin/main` both resolved to `2997d7f47a710f934a8ee4274d1e3d7e554727a1` with zero commits ahead or behind. The December 11 reference was superseded. At this intake the earlier WhatsApp continuation was already on main. The uncommitted storefront work, including category artwork, and the local reference specification were preserved. New fixes and tests remain local. [Hosted Release Gate](https://github.com/nirzaf/alphatradeportal/actions/runs/48909574145) and [Security Checks](https://github.com/nirzaf/alphatradeportal/actions/runs/48909574131) passed for the base alone. [Production CD](https://github.com/nirzaf/alphatradeportal/actions/runs/48910854383) refused automatic activation of 078 and 079.

**Implemented** covers the local application and its tests. WC-027 separates local recovery evidence from the protected host procedure. Provider status is tracked below. Backend modules are relative to `backend/app/modules/whatsapp/`, administration is its sibling, and the migration lives under `backend/app/migrations/versions/`. Named PostgreSQL tests live in `backend/tests/integration/test_whatsapp_{analytics,authority,commerce,completion_migration,control,navigation,reliability}.py`. Unit tests are under `backend/tests/`. Admin components, query helpers and tests are under `admin-frontend/src/components/dashboard/` and `admin-frontend/src/test/`.

| Task   | Disposition | Local evidence and boundary                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------ | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WC-001 | Implemented | Git comparison against `3a0a068e` found the continuation in `c287e2d0`, controls in `02f28d40`, ingress protection in `89085359` and inbox navigation in `2997d7f4`. See the exact baseline above.                                                                                                                                                                                                                                             |
| WC-002 | Implemented | `079_whatsapp_completion.py` and `models.py` add reviewed context and immutable identity; `test_retained_schema_and_receipts` and `test_postgres_enforces_review_bounds_and_immutable_digest` passed on PostgreSQL.                                                                                                                                                                                                                            |
| WC-003 | Implemented | `authority.py:linked_buyer_authority`, `actions.py`; `test_old_link_even_same_version_and_public_context_cannot_authorize_private_action` and `test_private_catalog_rereads_authority_after_actual_pricing_wait` passed.                                                                                                                                                                                                                       |
| WC-004 | Implemented | `buyer_router.py:_preferences`, signed STOP processing in `worker.py`; `test_patch_stop_and_relink_are_serialized` and `test_expired_link_stop_cancels_only_optional_unsent_and_does_not_recall` passed.                                                                                                                                                                                                                                       |
| WC-005 | Implemented | `POST /api/v1/webhooks/whatsapp`, `webhook_router.py:receive_whatsapp_webhook`, `worker.py:process_whatsapp_batch`. PostgreSQL passed `test_webhook_envelope_limits_disabled_and_failed_transaction` and `test_poison_rolls_back_event_only_and_expired_claim_recovers`.                                                                                                                                                                       |
| WC-006 | Implemented | `worker.py` status reconciliation, `dispatch.py:_finalize` and `receipts.py:project_receipt`; `test_receipt_before_finalize_then_read_cannot_regress` and `test_signed_callback_reconciles_lost_post_only_by_exact_attempt` passed.                                                                                                                                                                                                            |
| WC-007 | Implemented | `dispatch.py:_dispatch_one/_authorized_payload/_finalize`. PostgreSQL passed `test_service_dispatch_commits_attempt_and_never_replays_timeout`, `test_committed_attempt_survives_worker_loss_before_finalize` and `test_confirmed_throttle_blocks_only_new_sends_for_same_number`.                                                                                                                                                             |
| WC-008 | Implemented | `retention.py:retire_expired_rows`; `test_disabled_retention_preserves_leases_and_permanent_receipts` and `test_retention_skips_locked_context_and_bounds_batch` passed.                                                                                                                                                                                                                                                                       |
| WC-009 | Implemented | `messages.py`, `conversation.py`; `test_menu_language_unknown_unlink_and_public_recovery` and `test_stale_expired_prompts_and_exact_order_status_locales` passed.                                                                                                                                                                                                                                                                              |
| WC-010 | Implemented | `catalog_chat.py:categories/products/product`; `test_catalog_paging_hierarchy_search_and_safe_image` passed.                                                                                                                                                                                                                                                                                                                                   |
| WC-011 | Implemented | `cart_chat.py:cart_command` delegates to the shared Buyer cart writer; `test_shared_cart_set_edit_remove_clear_and_web_conflict` passed.                                                                                                                                                                                                                                                                                                       |
| WC-012 | Implemented | `checkout_chat.py:render_review`, `checkout_details.py`, `checkout.py:prepare_checkout`. PostgreSQL passed `test_checkout_private_field_limits_review_and_cancel`. Chromium passed explicit address review and confirmation replay in all three languages.                                                                                                                                                                                     |
| WC-013 | Implemented | `checkout.py:confirm_checkout` uses canonical order submission; `test_channel_confirm_has_one_canonical_order_and_reservation` and `test_rejected_checkout_rolls_back_effects_and_retains_review_basis` passed.                                                                                                                                                                                                                                |
| WC-014 | Implemented | `tracking_chat.py:tracking_command`; `test_order_tracking_pages_and_foreign_denial` and three-locale tracking unit cases passed.                                                                                                                                                                                                                                                                                                               |
| WC-015 | Implemented | `POST /api/v1/webhooks/whatsapp/flows`, `flow_router.py:exchange_checkout_flow`, `flows.py:handle_flow_exchange`. `test_whatsapp_flow_transport.py` and `test_checkout_flow_review_and_chat_confirmation` cover encrypted exchange against `flow_definitions/checkout.json`, the terminal screen and separate confirmation in all three languages. Meta publication is external.                                                               |
| WC-016 | Implemented | `GET /api/v1/admin/whatsapp/templates`, `templates.py:mapping_checks/select_template`. `test_whatsapp_templates.py` and Chromium exercise approved mappings, absent approvals and mismatches through synthetic inventory. Provider approval remains external.                                                                                                                                                                                  |
| WC-017 | Implemented | `order_updates.py:enqueue_order_update/render_order_update`, `dispatch.py:_dispatch_one`. `test_outside_window_utility_template_rechecks_consent` covers consent and contention. A locked owned order defers an unsent job within its expiry. Chromium verifies utility delivery beyond 24 hours and live-window updates through the fake provider.                                                                                            |
| WC-018 | Implemented | `POST /api/v1/admin/whatsapp/connection/check` and `POST /api/v1/admin/whatsapp/test-message`, `admin_router.py:_reauthorize_operator`, `pilot.py:enqueue_pilot`. `test_metadata_reads_reauthorize_after_provider_io` covers revoked access during both reads. Chromium confirms explicit review, accepted and delivered states.                                                                                                               |
| WC-019 | Implemented | `admin_router.py:read_conversations/read_messages/change_mode/assign_conversation/send_staff_reply` under `/api/v1/admin/whatsapp/conversations`. `test_inbox_keyset_ties_filters_principal_and_message_scope` and `test_reviewed_staff_job_does_not_survive_authority_loss` passed. Chromium covers takeover, transfer, reply and release.                                                                                                    |
| WC-020 | Implemented | `administration/business_content_router.py:preview_whatsapp_campaign/commit_whatsapp_campaign/read_whatsapp_campaigns/read_whatsapp_campaign`, `campaigns.py:campaign_audience/persist_campaign`. `test_reviewed_campaign_fanout_and_dispatch` covers HTTP preview, current owner controls, exclusion counts, concurrent commit and replay conflict. `test_campaign_http_routes_reject_buyer_before_reading_campaigns` covers all five routes. |
| WC-021 | Implemented | `POST /api/v1/admin/whatsapp/campaigns/{campaign_id}/cancel`, `campaigns.py:fanout_campaign_batch/cancel_campaign`, `dispatch.py:_dispatch_one`. The same parameterized PostgreSQL test covers two workers, two dispatchers, consent, disabled marketing, unavailable templates, cancellation, in-flight and ambiguous results. A repeated cancellation preserves one audit. Completed work rejects cancellation.                              |
| WC-022 | Implemented | `GET /api/v1/admin/whatsapp/analytics`, `analytics.py:channel_analytics`; `test_report_counts_current_facts_once_with_half_open_utc_boundaries` passed. Admin renders aggregate counts.                                                                                                                                                                                                                                                        |
| WC-023 | Implemented | `BusinessContentSection.tsx`, `adminDashboardQuery.ts` and `WhatsAppConnectionPanel.tsx`, `WhatsAppInboxPanel.tsx`, `WhatsAppCampaignPanel.tsx`. `WhatsAppConnectionPanel.test.tsx`, `WhatsAppCampaignPanel.test.tsx`, navigation regressions and Chromium cover six views, campaign selection, confirmed actions and Back navigation.                                                                                                         |
| WC-024 | Implemented | `buyers-frontend/src/App.tsx`, `WhatsAppLinkDialog.tsx`, `WhatsAppSettings.tsx`, `GET /api/v1/business-content` and `GET/PATCH /api/v1/buyer/whatsapp/preferences`. Chromium passed actual sign-in and linking in all locales and rejected a forwarded link. The localized header uses the configured public destination.                                                                                                                      |
| WC-025 | Implemented | `backend/tests/browser/whatsapp_app.py` and `e2e/whatsapp-commerce.spec.ts:sendChat/verifyDelivery/drainOrderUpdate`. Four Chromium tests passed. See journey detail below. Signed encrypted Flow exchange is tested over HTTP separately.                                                                                                                                                                                                     |
| WC-026 | Implemented | `backend/app/platform/auth/route_inventory.json`, `docs/openapi.json`, `packages/shared/src/api/generated.ts` and `backend/app/worker.py`. `check:phase`, `test_architecture.py` and `test_migration_safety.py` passed. Additive fields only. Migration 078 remains unchanged.                                                                                                                                                                 |
| WC-027 | Partial     | `scripts/recovery_release_plan.py` profile 7 and `scripts/recovery-controlled-release.sh`. `test_079_evidence_and_resume_bind_exact_source_and_images`, `test_079_expired_media_requires_fresh_checkpoint` and `test_079_fenced_resume_and_clear_marker_only_for_exact_candidate` passed. Host qualification requires protected images, a current checkpoint and root review.                                                                  |
| WC-028 | Implemented | This register, the WA crosswalk, the owner checklist below, [API contract](./API.md) and [controlled release procedure](./DEPLOYMENT.md#profile-7-for-the-whatsapp-release-from-077-through-079) separate test evidence from activation. The documentation gate checks the owned files and links.                                                                                                                                              |

### Local verification detail

- Chromium ran four cases against disposable PostgreSQL, actual portal login and a signed test-only fake transport. One rejected a forwarded link and invalid signature. Each English, Tamil and Sinhala journey linked an approved Buyer, paged and searched the catalogue, synchronized cart edits, removed and cleared items, rejected an old action, reviewed an address and confirmed twice. The database held one submitted order and one reservation.
- The same journeys approved, processed, dispatched and delivered the order, verified tracking and duplicate delivery callbacks, checked account and template diagnostics, reviewed the pilot message, transferred the conversation, replied and released it. They reviewed a promotion, committed and dispatched to opted-in recipients, cancelled a second campaign, checked aggregate outcomes, sent STOP and unlinked. All recipients and provider approvals were synthetic.
- The focused PostgreSQL selection passed 19 cases including concurrent campaign operations, encrypted Flow exchange, locked orders and revoked metadata access. The broader focused backend, architecture, migration and recovery run passed 768 tests using `python3 -m pytest -q` on the WhatsApp modules, orders, stock visibility, Buyer contracts, worker, architecture, recovery plan, operator, writer fence and migration safety suites. The Admin connection and campaign selectors passed three tests. `bun run check:phase` passed on an isolated snapshot with the storefront changes and without the untracked reference document.
- The endpoint, schema, review UI and worker tests exercise the same code used for real delivery. Local testing does not verify WABA ownership, grants, subscriptions, billing, template approvals, Flow publication, a customer pilot or production credentials. Marketing and live delivery remain disabled by default.

### Verification record for the local code snapshot

The uncommitted checkout on `main` retains its original index. The validation copy uses the same base and includes the preserved storefront diff, all newly added code and no untracked input specification or local secrets. Its Git tree ID is `77881068954e0dd62c3fdd741ba6dc124208779f`. This identifies local content only. The verification notes were added after the build. No candidate commit or push was made.

- `PYTHONPATH=backend python3 scripts/export_openapi.py` and `bun run generate:api` regenerated the contract. `bun run check:api-contract` passed. The existing 245 paths are unchanged. New response fields describe approval mapping coverage, campaign asset and excluded totals.
- `bun run check:phase` passed, including `check:agent`, `check:migrations`, `test:migration-safety` (36), `check:docs` and `check:i18n` (15). `bun run check:compose` passed with synthetic test settings.
- `bun run test:shared`, `bun run test:buyers-frontend`, `bun run test:admin-frontend` and `bun run test:super-admin-frontend` passed 455, 398, 817 and 206 cases respectively. `bun run test:auth` passed 145 with eight optional database cases skipped. `bun run test:integration` passed 1,716 backend cases and 61 auth cases on disposable PostgreSQL with zero skips.
- The first CI build rejected the Tamil chunk at 501,560 bytes. Moving 94 WhatsApp keys per language to `packages/shared/src/i18n/translations/whatsapp.ts` brought it to 488,299 bytes. All 3,292 final entries in each dictionary matched the pre-split values. The 500,000-byte limit is unchanged.
- `bun run test:ci` exited 0 on this tree with 3,266 backend unit cases and 1,716 real PostgreSQL cases in four shards. The channel suites accounted for 163 unit and 96 integration cases. The merged report measured 88.61% lines and 75.36% branches against 55% and 45% floors. Changed-line coverage was 93% against 80% (13 missed of 197). The coverage inventory now includes the channel dictionary. After an initial 75% changed-line measurement, additional tests cover category menu keyboard focus, nested selection, touch gestures and failed promotion media. No gate or threshold was relaxed.
- `bun run test:navigation` passed 24 Chromium cases. `bun run test:e2e:blocking` with zero retries and the browser stage of `test:ci` each passed 18 PWA and 245 Playwright cases, including the three WhatsApp journeys. Each Compose run conditionally skipped the loopback-only `internal-features-pwa.spec.ts`. It passed separately under `E2E_REAL_PWA=true` against the local production build and isolated test services. The container auth coverage run passed 175 with one documentation-only check omitted in the image. The same MCP documentation check passed in the standalone checkout.
- The native `python3 scripts/recovery-forward-runtime-077-to-079.py` exercise restored a synthetic PostgreSQL archive to a separate database and checked copied media. The isolated AMD64 exercise invoked the profile 7 image runner's `rehearse` and `_validate_079_data_preservation` with locally built API, auth and migration images, disposable PostgreSQL and nginx. It retained 077 and 078 evidence through 079. All three ingress probes stayed at 503 before, during and after the simulated auth outage while private service was restored. Private readiness, anonymous protected catalogue and public content returned 200, 401 and 200. Maintenance, media and notification workers advanced.
- These exercises used a local tree label, synthetic data and no production pre-change image set. They produce no activation receipt. Both 078 and 079 are high-risk. Automatic CD must remain closed. Before any future release, identify the actual live schema and compatible source fallback. Require the exact committed image graph, green hosted evidence, fresh verified database and media Recovery Point, disabled channel controls, writer fence and root review in the [profile 7 runbook](./DEPLOYMENT.md#profile-7-for-the-whatsapp-release-from-077-through-079). Resume the same reviewed plan after schema advancement. Never start an incompatible source or delete receipts to roll back.

## Historical local evidence — December 11, 2026

The subsequent CI snapshot passed 3,205 backend unit and 1,693 PostgreSQL integration tests and stopped at 43.32% branch coverage (45% required). That run measured unit branches at the aggregate floor: Docker integration XML was used only for changed-line coverage. The updated runner combines actual unit and PostgreSQL branch arcs before checking the unchanged floor. The updated runner passed 3,206 unit and 1,699 PostgreSQL integration tests and measured 87.99% lines and 74.41% branches. The full run stopped at 79% changed-line coverage against the unchanged 80% floor. Focused Admin tests now exercise explicit pilot review, exact replay, isolated template reads, and inbox pagination serialization. Recomputing changed-line coverage with the refreshed Admin report and the prior reports measured 2,318 of 2,863 lines (80.96%) and passed the 80% gate. The subsequent full run passed the changed-line gate at 81% and started browser tests. It predates staff transfer. Earlier local evidence: `check:phase` passed; `test:ci` passed 3,203 backend unit cases and 1,690 PostgreSQL integration cases before stopping at 43.51% branch coverage against 45%. The independent blocking desktop Chromium suite passed 128 cases with one existing skip and no retries; it does not clear the aggregate CI gate. No production activation was attempted.

### Earlier local gate evidence

The WC-024 localized greeting candidate passed zero-retry full CI with 3,206 backend unit tests, 1,705 PostgreSQL tests, 74.99% backend branch coverage, 85% changed-line coverage, 18 PWA passes and 241 Playwright passes with one existing skip.

The next candidate extends the forwarded-link browser test with an invalid-signature delivery. It asserts HTTP 403, no processed events or fake-provider output, and no persisted inbound event or link challenge before testing a valid delivery. That run passed 3,206 backend unit and 1,705 PostgreSQL tests, coverage, and all four WhatsApp commerce browser cases. The aggregate exited 1 because the separate inbox navigation test called Back before the takeover dialog closed. That test now waits for dismissal and checks the resulting URL and hidden conversation. The Chromium navigation rerun exited 0 with all 24 tests passing. The subsequent zero-retry aggregate exited 0 with 3,206 backend unit tests, 1,705 PostgreSQL integration tests, 88.40% backend line coverage, 74.99% backend branch coverage, 85% changed-line coverage, 18 PWA passes, and 241 Playwright passes with one existing skip. The formerly failing navigation case and the four WhatsApp commerce cases passed.

- Local and remote main both resolve to `3a0a068e5995d4c8f8f66b9e1e0c4a8c104ff351`. The continuation is uncommitted, including new files. A combined rerun of the six WhatsApp PostgreSQL modules passed all 86 tests. Published migration 078 has no worktree diff.

- `bun run check:phase` passed with the duplicate untracked reference spec temporarily outside the worktree. The reference copy was restored byte-for-byte. CI fixture variables were used for the separate Compose topology and interpolation checks, which passed.
- `bun run test:ci` exited 0 on the pre-transfer snapshot: 3,206 backend unit tests, 1,699 PostgreSQL tests, 73.91% backend branch coverage, 81% changed-line coverage, 18 PWA tests, and 240 Chromium tests passed with one existing skip. The newer full run includes reassignment and the Flow integration cases. Its backend stages passed 3,206 unit tests and 1,703 PostgreSQL tests, with 88.33% line coverage and 74.84% branch coverage. Changed-line coverage passed at 85% (2,529 of 2,970 lines), and the run reached its browser stage. The newer full run exited 0 with 18 PWA tests and 241 Playwright passes with one existing skip. The separate zero-retry blocking run also exited 0 with 18 PWA tests and 241 Playwright passes with one existing skip, including the forwarded-link case and all three locale journeys.
- The focused Chromium transfer run passed all three locales. The signed, encrypted HTTP Flow suite passed all three locales separately. The focused forwarded-link Chromium test and the two PostgreSQL utility-template dispatch and consent cases passed.
- The synthetic profile 6 rehearsal passed from a restored PostgreSQL and media fixture through migration 079. Exact production host/fallback qualification and Meta acceptance remain external gates.

### WA-to-WC acceptance crosswalk

The statuses below cover the local implementation and map each original requirement to the current WC test evidence above. Partial rows retain the protected-host recovery or external owner steps. No row records a production release or real provider approval.

| Original task | Local disposition | Completion tasks          | Acceptance target                                                                           |
| ------------- | ----------------- | ------------------------- | ------------------------------------------------------------------------------------------- |
| WA-001        | Implemented       | WC-001, 028               | Current source/worktree/evidence and complete register                                      |
| WA-002        | Implemented       | WC-001, 018               | Disabled defaults, configuration, recipient and qualified activation barrier                |
| WA-003        | Partial           | WC-002, 008, 027          | Existing records plus minimal additive fields, verified constraints, retention and recovery |
| WA-004        | Implemented       | WC-005–007, 015–016       | Official bounded provider payloads/metadata and safe uncertainty                            |
| WA-005        | Implemented       | WC-005–006, 008           | Signed scoped ingress, committed acknowledgement, dedup/reconciliation and retention        |
| WA-006        | Implemented       | WC-005–008, 017, 021      | Bounded durable dispatch, backpressure and exact attempt/receipt identity                   |
| WA-007        | Implemented       | WC-003, 024               | Secure matching-phone link/revoke, expiry/replay and real Buyer UX                          |
| WA-008        | Implemented       | WC-003, 010–013           | Fresh typed authority with PG lock-wait/revocation and web parity tests                     |
| WA-009        | Implemented       | WC-004, 017, 020–021, 024 | Independent consent, STOP/withdrawal and send-time enforcement                              |
| WA-010        | Implemented       | WC-009–010                | Complete localized browse/category/search/paging/media and visibility parity                |
| WA-011        | Implemented       | WC-010–013                | Exact canonical quote for contextual/quantity prices and reviewed snapshot                  |
| WA-012        | Implemented       | WC-011, 013               | Shared cart controls and concurrent web/channel correctness                                 |
| WA-013        | Implemented       | WC-012–013                | One canonical order/reservation/history/audit/attribution and durable receipt replay        |
| WA-014        | Implemented       | WC-012–013, 015           | Complete address/options review and explicit final confirmation                             |
| WA-015        | Implemented       | WC-014                    | Owned tracking pages and foreign-reference denial                                           |
| WA-016        | Implemented       | WC-003, 009–015, 019      | Finite conversation flow, safe actions, menu and human handover                             |
| WA-017        | Implemented       | WC-009, 023–025           | All chat/UI/errors/locale scenarios verified in en/ta/si                                    |
| WA-018        | Implemented       | WC-015, 018, 025          | Actual encrypted Flow endpoint/definition and fallback, provider approval separately        |
| WA-019        | Implemented       | WC-006–007, 016–017       | Utility delivery inside/outside window with consent, receipts and dedup                     |
| WA-020        | Implemented       | WC-016, 018, 023          | Honest readiness, approved mapping inventory and reviewed pilot send path                   |
| WA-021        | Implemented       | WC-007, 019, 023          | Staff bounded inbox, assignment, version, manual reply and bot suppression                  |
| WA-022        | Implemented       | WC-020–021, 023           | Reviewed consent-based campaigns, exact membership, cancellation and evidence               |
| WA-023        | Implemented       | WC-022–023                | Bounded authoritative order/consent/delivery/campaign aggregates                            |
| WA-024        | Implemented       | WC-023, 025–026           | Full permissioned responsive Marketing Hub with URL/back/forward parity                     |
| WA-025        | Implemented       | WC-004, 008, 024          | Safe public entry, account settings, privacy/retention/deletion                             |
| WA-026        | Implemented       | WC-025                    | Real browser, backend and PostgreSQL journey with a fake provider                           |
| WA-027        | Partial           | WC-025–027                | Current exact candidate gates, contract/security and recovery qualification                 |
| WA-028        | Partial           | WC-018, 027–028           | Local acceptance complete, external approval and release evidence accurately separated      |

## Historical baseline before this continuation

The starting worktree and fetched `main` matched `53a91fd4c01e57d2ef6fe539fbb6f20e63d8ce61` with no user edits. This supersedes the specification's reviewed baseline. The starting Alembic head was `077_facebook_publication_history`. No production environment was accessed for this implementation.

Baseline `bun run build`, `bun run check:migrations` and 99 focused order, stock visibility, order webhook and architecture tests passed using the existing repository environment.

## Historical implementation register (original WA task IDs)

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

## Historical verification (pre-continuation)

- Repository baseline used the same source tree as the current remote merge tip. Worktree edits from the previous local implementation were preserved.
- `bun run check:phase` exited 0 on the updated worktree. It includes migration safety, formatting, lint, workspace type checks, route/API contract, documentation and localization.
- Disposable PostgreSQL tests run using the repository test-integration image with the pinned Python dependencies. Nine focused cases covered concurrent ingress, committed acknowledgement, ambiguous dispatch, Buyer linking and consent, exact checkout, disabled Admin diagnostics and staff takeover/reply identity. Earlier related PostgreSQL regression run passed 126 selected tests.
- `bun run test:ci` exited 1 at the backend branch threshold. Application builds and PostgreSQL execution passed before the gate failed. No verification threshold was changed.
- The Buyer link and Admin diagnostics browser cases passed in Chromium on the isolated stack. Their app API responses were stubbed to exercise the UI. The signed webhook and canonical order tests independently use real backend code and PostgreSQL. The complete staff workflow is outstanding.
- `bun run test:e2e:blocking` passed the 18-test PWA stage. The following suite reported 121 passed, one skipped, one failed and 108 did not run. The failing session termination test waited for the current session's **End session** control for 90 seconds on both attempts. A fresh-stack focused rerun passed that case alongside Buyer linking and Admin diagnostics. A separate Chromium run passed Admin diagnostics and inbox takeover. The full blocking suite remains open.

## Provider and activation

The operator reports the number ending 7281 is Connected. Provider permissions, webhook subscription, template approval and Flow publication have not been independently verified. Meta documents Graph `v26.0` as available. The implementation pins this version for the initial channel contract. The app owner's actual version, WABA ownership, phone-number connection, app permissions, approved template locales and Flow publication remain unverified. See the [Graph API versions](https://developers.facebook.com/docs/graph-api/changelog/versions), [WhatsApp Cloud API overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/), [webhooks guide](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/), [Flows changelog](https://developers.facebook.com/documentation/business-messaging/whatsapp/flows/changelog), and [Business Messaging Policy](https://business.whatsapp.com/policy).

Keep both `WHATSAPP_ENABLED` and `WHATSAPP_LIVE_ENABLED` false until the implementation and activation are separately qualified. Current code can authenticate and retain events, dispatch bounded service replies, and invoke shared checkout operations from trusted channel code. The Buyer and staff journeys have local fake-provider evidence. A live pilot remains outstanding. A valid local configuration does not confirm provider connection or authorization. The pilot set defaults to empty, which authorizes no recipient. Provider access, consent and current buyer authorization are separate checks.

Migration 078 adds empty channel-owned tables. Source rollback must retain the schema and receipts. The old source cannot run the WhatsApp worker or reconcile an active dispatch, so the forward migration is classified recovery controlled. No production migration or rollback has been rehearsed by this implementation.

## Owner onboarding and disable procedure

1. In Meta Business Settings, confirm that the app, WABA and test phone number
   belong to the intended business. Confirm the API credential's assigned
   WABA and messaging/management grants. Complete any owner-required identity,
   contact verification or App Review in Meta. Use the Admin membership check
   as independent WABA evidence. The membership check does not verify
   messaging grants or app mode. Verify the number registration in WhatsApp
   Manager → Phone numbers. Check the assigned app and WABA in Business
   Settings → Accounts → WhatsApp accounts. Confirm
   [`whatsapp_business_messaging` and `whatsapp_business_management`](https://developers.facebook.com/documentation/business-messaging/whatsapp/permissions)
   for the required messaging and metadata operations. Check the app's
   permission access, business verification and mode in the Developer Dashboard.
2. Keep all channel switches off through the controlled release. After owner
   approval, use Super Admin → System settings → WhatsApp ordering to save
   the complete connection with ordering disabled. Enter credentials only
   in the protected form. Set a dedicated runtime encryption key first.
   Leave legacy credentials and marketing off. Use **Test connection** to
   compare WABA membership and the public number. A successful check sends
   no message. Set the outer pilot switch only after release verification.
   Start the pilot with an explicit list of consenting numbers.
3. The subscription callback is
   `https://api.<BASE_DOMAIN>/api/v1/webhooks/whatsapp`. In the WhatsApp
   product, verify the callback and subscribe that WABA to the messages
   field. Require a signed synthetic or separately authorized pilot receipt
   before recording successful subscription. The Flow callback
   `https://api.<BASE_DOMAIN>/api/v1/webhooks/whatsapp/flows` is implemented locally. Keep Flows disabled until the deployed endpoint,
   protected key registration and published Flow are verified. Register only
   the business public key for the number per the [Flow endpoint procedure](https://developers.facebook.com/documentation/business-messaging/whatsapp/flows/guides/implementingyourflowendpoint).
   Mount the private key read-only at the absolute server path named by
   `WHATSAPP_FLOW_PRIVATE_KEY_FILE`. Verify the key signature, encrypted ping,
   Flow ID and publication in WhatsApp Manager → Flows. Signed test fixtures
   verify the local Flow JSON 7.3 and Data API 4.0 exchange only. Use chat
   while these external checks are open. Keep access, signing and webhook
   verification secrets in the owner-controlled encrypted configuration.
   Never add key material to source, client variables or support evidence.
4. Review each proposed utility template in WhatsApp Manager.
   Record the approved name, category, exact locale, variable definitions
   and date for English, Tamil and Sinhala. Use the approved provider name
   and exact language code in each versioned purpose mapping. Utility order
   variables are limited to `order_reference`, `order_status` and `portal_link`.
   The pilot test has no variables. A future reviewed marketing mapping may
   use only `promotion_caption` and `promotion_link`. Keep marketing disabled. Check utility mappings against approved provider metadata before sending. Confirm the current provider rates before enabling a chargeable
   pilot. [Meta pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/)
5. The local test suite uses a fake provider and separate PostgreSQL data.
   For a separately authorized production pilot, keep global live mode off
   and limit recipients to the reviewed allowlist. If paused or rolled back,
   turn the feature flags off through normal controlled deployment. Preserve
   existing queued and historical receipts for investigation. Treat in-flight
   or unconfirmed outcomes as unknown until reconciled. Source rollback must
   preserve channel tables. Follow the [deployment runbook](./DEPLOYMENT.md)
   for any migration or recovery-controlled activation. Cancel unsent campaign
   work through the authorized cancellation action. Retain the original
   attempt identifiers and contact the operator for unknown results.
   Follow the [retention rules](./RELIABILITY.md) for expiring sensitive
   payloads, encrypted display text and inactive sender data. Never purge
   order or dispatch evidence as part of disabling the channel.
