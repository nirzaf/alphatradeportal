# Debugging AlphaTrade safely

Start with the user-visible/request reference and move through the actual
request path. Do not begin by changing data or restarting the stack.

## Fast path

```bash
# Local Compose
npm run diagnose -- --correlation-id corr-a1b2c3d4
npm run diagnose -- --order-id AT-123456
npm run diagnose -- --job-id 42

# /opt/ckc production Compose override
npm run diagnose -- --production --correlation-id corr-a1b2c3d4
```

The command is read-only. It does not read or print `.env`; identifiers are
strictly validated; focused log output redacts credentials, tokens, email,
phone, recipient, payload, cookie, IP, and user-agent fields. It reports:

- deployed release and repository-derived Alembic head;
- bounded readiness response and dependency checks;
- Compose service/health state;
- live database migration;
- safe order/outbox or job status when requested;
- at most 200 sanitized matching log events from a bounded tail.

An unavailable readiness endpoint makes the command exit non-zero. Diagnostic
output is evidence, not authorization to mutate production.

## Request path map

```text
Browser
  -> Nginx host/path routing
    -> /api/auth/* -> auth-service -> PostgreSQL / mail / SMS
    -> /api/v1/*   -> FastAPI      -> PostgreSQL / RustFS
                                      -> transactional outbox
                                          -> worker -> auth-service -> provider
```

At every hop compare `x-correlation-id`, `x-request-id`, action, entity ID,
attempt, duration, outcome, and status. A changed/missing correlation ID is a
diagnostic defect; do not infer causality from timestamps alone.

## Failure workflow

1. Record UTC time, portal hostname, operation, safe entity identifier, HTTP
   status, error code, and request/correlation ID. Never copy OTPs, tokens,
   signed URLs, cookies, provider keys, full phone numbers, or email bodies.
2. Run the focused diagnostic command. Confirm `.deployed-commit`, health
   release metadata, Compose health, and Alembic head agree.
3. Trace the same ID through Nginx, auth/FastAPI, outbox claim, provider request,
   and completion/failure event. For a background retry, also follow job ID and
   entity ID because each worker cycle has its own correlation ID.
4. Confirm transaction outcome in PostgreSQL using only the diagnostic summary:
   order state, invoice presence, and email/SMS queue counts/statuses.
5. Classify the boundary before acting: validation/authorization, database,
   auth/JWKS, object storage, provider, worker lease, frontend render, or deploy.
6. Reproduce in an isolated test with the matching fault. Add a deterministic
   regression test before changing behavior.
7. Run the verification gates from `AGENTS.md`. For production releases, retain
   the exact CI SHA and the rollback evidence.

## Symptom routing

| Symptom | First evidence | Next check |
| --- | --- | --- |
| Browser says unexpected error | Error reference plus closest API request ID | Browser console event, then `--correlation-id` |
| API 500/503 | Response request ID and readiness | Database/auth dependency event and duration |
| Login/OTP failure | Auth response request ID and stable code | Auth log, SMS/mail acceptance, no retained partial account |
| Order duplicated/missing | Order number and idempotency key metadata (never the secret/session) | Order/idempotency row count and transaction rollback test |
| Notification delayed | Order number | Email/SMS pending/processing/failed counts, attempt, next due time |
| Possible duplicate email/SMS | Outbox ID/delivery key and provider acceptance time | Communication ledger, provider response, crash window; do not resend manually until classified |
| Image enhancement stalled | Job ID | Status, attempt, lease expiry, safe error code, RustFS/provider event |
| Deploy unhealthy | Release SHA and readiness metadata | Deployment output; confirm automatic rollback result and `.deployed-commit` |
| Migration drift | Expected vs live head | Stop deployment; run migration job or restore approved release procedure |

## Manual commands after the safe snapshot

Use the documented Super Admin trace endpoint or the local Loki `query_range`
API for broader analysis. Loki/Grafana remain loopback-only. Do not use instant
`/query` for log ranges and do not paste authorization tokens into tickets.

For a failed provider row, use the audited Super Admin retry control only after
the provider acceptance/ledger state is known. For destructive database or
restore work, follow `docs/DEPLOYMENT.md`; never use `down --volumes`, and never
touch the co-located `l4l` Compose project.
