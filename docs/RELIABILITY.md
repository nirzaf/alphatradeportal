# Reliability and recoverability contract

This document defines the failure behavior of the existing AlphaTrade modular
monolith. It does not introduce new distributed infrastructure. PostgreSQL is
the transaction boundary, the auth service remains the identity and provider
gateway, and the dedicated worker owns durable background work.

## Audit classification

| Area | Baseline classification | Current evidence and disposition |
| --- | --- | --- |
| Feature-oriented modular monolith | EXISTING | `backend/app/modules/*` owns domain behavior; `backend/app/platform/*` owns cross-cutting infrastructure. No service split is justified. |
| Structured backend/auth logs | EXISTING | JSON events carry service, environment, component, action, outcome, status, duration, IDs, and safe error classification. Dynamic values are not Loki labels. |
| Browser-to-worker correlation | EXISTING | Nginx preserves request headers; FastAPI and auth return `x-correlation-id`/`x-request-id`; outbox rows persist correlation and entity IDs; provider gateway calls propagate them. |
| Stable error contract | PARTIAL → HARDENED | Existing `detail` values remain compatible; `code`, safe `message`, and `request_id` are now consistently additive for validation and unhandled failures. Auth unhandled errors report the actual 500 status. |
| Database transaction boundaries | EXISTING | Request-scoped commit/rollback, row locks, ordered product locking, idempotency uniqueness, atomic audit/notification/outbox writes, and PostgreSQL concurrency tests already existed. |
| Database invariants | PARTIAL → HARDENED | Migration `025_reliability_invariants` adds checks for valid order/outbox states and non-negative/positive pricing, stock, order, fulfilment, and retry values. |
| Database failure bounds | PARTIAL → HARDENED | Pool acquisition, connect, command, and readiness checks now have explicit configurable limits. Slow queries remain operation/table-only diagnostics. |
| External provider bounds | PARTIAL → HARDENED | Auth, mail, SMS, Gemini, Loki, source-image downloads, and object storage use explicit timeouts. RustFS uses a bounded standard SDK retry budget. |
| Unsafe blind retries | INCORRECT → HARDENED | Outbox delivery keys are checked at the auth boundary; accepted replays return success without sending. Resend receives the same provider `Idempotency-Key`. Text.lk remains documented at-least-once because no provider idempotency contract is assumed. |
| Durable background jobs | EXISTING | Email, SMS, product-image, media, upload-cleanup, and reservation-expiry work use persisted status, bounded claims/batches, stale recovery or leases, and isolated failure handling. |
| Operator retry | PARTIAL → HARDENED | The audited Super Admin outbox action now resets terminal email and SMS rows; image/media reprocessing remains separately controlled. |
| Backlog health signals | PARTIAL → HARDENED | Backlog snapshots now cover pending, processing, and failed counts for email and SMS. Cockpit/Grafana remain bounded operator views. |
| Frontend unexpected failures | PARTIAL → HARDENED | Shared API errors retain server request IDs; all three SPAs have a localized root error boundary, safe client reference, and reload recovery action. |
| Liveness/readiness | PARTIAL → HARDENED | Liveness is process-only; readiness has bounded PostgreSQL and auth checks and includes service/version/release metadata without topology or secrets. |
| Graceful shutdown | PARTIAL → HARDENED | FastAPI logs lifespan shutdown, auth drains its HTTP server and pool, worker traps SIGTERM/SIGINT and cancels supervised loops, and Compose grants 30 seconds. Persisted leases recover interrupted jobs. |
| Release safety | INCORRECT → HARDENED | CI still selects the exact commit. Production now validates and builds in staging before live mutation, snapshots the old release, activates with `rsync`, and automatically restores/rebuilds the previous snapshot if health gates fail. |
| Restore drill migration check | INCORRECT → HARDENED | The operational drill derives the single Alembic head from the migration graph rather than comparing with stale revision `014`. |
| Focused diagnostics | MISSING → IMPLEMENTED | `npm run diagnose` reports sanitized health, Compose, migration, order/job state, and focused logs without reading `.env`. |
| New broker, service mesh, Kubernetes, or tracing platform | NOT JUSTIFIED | Current volume and topology are served by PostgreSQL durable queues, JSON/Loki correlation, and Compose recovery. These additions would increase failure modes without evidence of a bottleneck. |
| Generic circuit-breaker framework | NOT JUSTIFIED | Low-volume provider work already sheds load through persisted exponential backoff and terminal states. Internal auth/readiness failures fail closed. Add a circuit breaker only if measured provider saturation demonstrates a need. |

## Critical invariants

1. An order state is one of `submitted`, `approved`, `rejected`, `processing`,
   `dispatched`, `delivered`, or `cancelled`; normal transitions follow the
   state machine and rejected/cancelled transitions require a reason.
2. Product price and stock counters never become negative. Order increments,
   minimum quantities, and submitted line quantities are positive.
3. Fulfilled quantity remains between zero and the ordered quantity.
4. Idempotency keys uniquely identify an order-submission payload. A replay of
   the same buyer/payload returns the winner; a conflicting payload is rejected.
5. Order, history, inventory effects, audit records, in-app notifications, and
   provider outbox entries commit or roll back together.
6. Email/SMS outbox state is `pending`, `processing`, `sent`, or `failed`; retry
   counts are non-negative; only a claimed row is sent.
7. A provider-accepted delivery key is never intentionally sent again. Resend
   also deduplicates the request for its documented 24-hour key window.
8. Image/media originals remain immutable. Generated candidates become buyer
   visible only after approval; leases make abandoned work reclaimable.
9. Authorization fails closed: invalid/expired JWT, unavailable signing keys,
   inactive profiles, missing MFA/elevation, and wrong roles never grant access.
10. Readiness is false when PostgreSQL or auth cannot respond inside their
    configured bound. Liveness does not depend on external services.
11. A failed deployment either remains pre-activation or attempts an automatic
    restore of the previous source snapshot; persistent secrets, certificates,
    backups, and data volumes are excluded from release synchronization.

## Failure matrix

| Failure | Detection | User/operator behavior | Recovery and correctness |
| --- | --- | --- | --- |
| PostgreSQL unavailable or pool exhausted | Bounded connect/pool/command timeout; readiness 503; structured DB error | API returns safe 500/503 with request ID; deployment gate fails | Request transaction rolls back; no partial order side effects; restart/reconnect after DB recovery |
| Slow database query | Command timeout; slow-query event identifies operation/table and duration | Request fails safely or completes with a warning event | Optimize from `pg_stat_statements`; no SQL values are logged |
| Auth/JWKS unavailable | Bounded HTTP timeout; readiness 503; JWT verification fails closed | New authentication/unknown-key validation fails; no authorization bypass | Retry after auth recovery; cached known JWKS remains usable until refresh is required |
| Resend 429/5xx/timeout | Safe provider code and outbox failed attempt | Business request remains committed; notification is delayed | Persisted exponential backoff, five-attempt terminal state, audited manual retry; provider idempotency key prevents duplicate email in its key window |
| SMTP failure | Bounded connection/socket timeouts; safe `MAIL_DELIVERY_UNAVAILABLE` | Same as mail failure above | Outbox retry; SMTP has at-least-once semantics if acceptance is ambiguous |
| Text.lk rejection, 429, malformed response, or timeout | HTTP/provider acceptance check and safe transport classification | OTP request fails clearly; business SMS remains queued | Auth OTP does not create/retain an unusable account; business SMS retries from durable outbox. Ambiguous provider acceptance is at-least-once. |
| RustFS timeout/failure | Bounded SDK attempts and structured dependency event | Upload fails with stable code; failed cleanup is visible | Staged upload compensation/expiry cleanup retries later; database rows are not deleted before storage success |
| Gemini timeout/429/5xx/malformed image | Safe error code, persisted attempt/lease, worker event | Original image remains live | Retryable errors back off; terminal errors expose reprocess action; stale leases are reclaimed |
| Worker crash/restart during claim | Container restart plus stale claim/lease query | No request is blocked | Email/SMS processing rows reset after stale window; image/media leases reclaim; stable delivery keys reduce duplicate effects |
| Duplicate order submission | Unique idempotency key and request hash | Winner response is replayed | PostgreSQL race test proves one order and one reservation |
| Concurrent stock/cancel/update | Ordered row locks, state validation, optimistic product timestamp | One request wins; stale/invalid request gets 409 | No oversell, double release, or silent overwrite |
| Expired session/stale Super Admin elevation | JWT/session checks and explicit MFA/elevation codes | Frontend redirects or asks for step-up; privileged mutation is denied | Re-authenticate; no mutation occurs before denial |
| React render failure | Shared root boundary and client reference | Localized recovery screen with reload action | Reload; combine client reference/time with server request ID when reporting |
| Release build/config/health failure | Pre-activation build and post-activation health gates | Deployment fails closed | Before activation: live tree unchanged. After activation: prior snapshot is restored and restarted; manual path is printed if rollback itself fails. |

## Retry and dependency policy

| Boundary | Limit | Retry policy |
| --- | --- | --- |
| PostgreSQL pool/connect/command | 10 s / 10 s / 30 s defaults | Driver reconnect/pre-ping only; application does not replay mutations |
| Readiness PostgreSQL/auth | 3 s each | No retry inside one probe |
| Backend → auth mail/SMS | 10 s | One call per claimed row; durable outbox schedules later attempts |
| Resend API | 10 s default | No inline retry; optional SMTP fallback once; durable outbox retries with the same delivery key |
| Text.lk | 10 s default | No inline retry; OTP fails; business outbox retries later |
| RustFS | connect 5 s/read 15 s | SDK standard mode, at most two total attempts; unique object keys make PUT replay safe |
| Gemini | 120 s default | Persisted exponential backoff, bounded configured attempts; auth/invalid-source failures are terminal |
| Loki | 4 s | No blind retry; operator can repeat a bounded query |

## Operational signals

Keep dimensions low-cardinality: service, environment, component, action,
outcome, and status class. IDs remain JSON fields, not labels.

- Request rate, error rate, and latency; slow request/query counts.
- Auth failures, OTP failures, and privileged denials.
- Email/SMS pending, processing, failed, accepted, retry count, and oldest age
  when available from operator queries.
- Image/media queued, processing, completed, failed, attempt count, and lease age.
- Database readiness, pool/connect timeout events, restore-drill result, current
  migration, deployed release, and automatic rollback result.

## Known residual risks

- Text.lk and generic SMTP have no assumed end-to-end idempotency guarantee. An
  ambiguous provider timeout can produce an at-least-once duplicate. The
  stable internal delivery ledger suppresses later known-success replays.
- This is a single-VPS deployment. Host, disk, or tunnel loss affects all
  services; off-host backups and the documented restore process remain required.
- Frontend root-boundary references are local browser references. API errors
  provide the server-searchable request ID; a future client telemetry endpoint
  should be added only with an approved privacy/retention design.
- Automatic code rollback cannot reverse a destructive database migration.
  Production migrations must remain backward-compatible or use an approved
  backup/restore incident procedure.
