# Living Architecture Checks — ALPHA TRADE CENTRE

Deterministic checks to keep `docs/architecture/` aligned with the codebase.
Run locally before a manual deployment or as an operator-invoked pre-commit
check. The repository has no hosted CI workflows; tests run locally via the
`scripts/run-*-tests.sh` runners and the coverage gate in `scripts/run-coverage.sh`,
and deployment remains manual — neither GitHub Actions nor Woodpecker is a
deployment mechanism.

## 1. Diagram syntax gate

```bash
# Requires graphviz
for f in docs/architecture/*.dot; do
  dot -Tsvg "$f" -o /dev/null || exit 1
done
```

Fails if a `.dot` diagram no longer parses.

## 2. Claim-to-code smoke (evidence freshness)

The highest-drift claims and their controlling sources — re-run when any
controlling source changes:

| Model claim | Controlling source | Smoke check |
|---|---|---|
| nginx routes `/api/auth/*` → auth-service, `/api/*` → app | `nginx/snippets/api.conf` | `grep -q proxy_pass http://better_auth nginx/snippets/api.conf` and `grep -q proxy_pass http://fastapi nginx/snippets/api.conf` |
| Auth = Better Auth + JWT/JWKS; Admin and Super Admin use session-bound email OTP | `auth-service/src/auth-factory.ts`, `auth-service/src/app.ts` | `grep -q 'mfaVerifiedAt' auth-service/src/auth-factory.ts` and `grep -q 'superAdminVerifiedAt' auth-service/src/auth-factory.ts` and `grep -q '/api/auth/admin/request-otp' auth-service/src/app.ts` |
| Order transitions (submitted→approved/rejected→processing→dispatched→delivered) | `backend/app/modules/orders/state_machine.py` | `grep -q '"submitted": {"approved", "rejected"}' backend/app/modules/orders/state_machine.py` |
| Idempotency-key required | `backend/app/modules/orders/router.py` | `grep -q 'Idempotency' backend/app/modules/orders/router.py` |
| Buyer status enum | `backend/app/modules/buyers/models.py` | `grep -q 'pending_approval' backend/app/modules/buyers/models.py` |
| Admin status PATCH with reason | `backend/app/modules/buyers/admin_router.py` | `grep -q 'REASON_REQUIRED_STATUSES' backend/app/modules/buyers/admin_router.py` |
| App mail via outbox → internal endpoint | `backend/app/platform/email/service.py` | `grep -q '/internal/mail/send' backend/app/platform/email/service.py` |
| Auth/internal mail selects Resend HTTPS or SMTP | `auth-service/src/config.ts`, `auth-service/src/mailer.ts` | `grep -q 'MAIL_PROVIDER' auth-service/src/config.ts` and `grep -q 'sendWithResend' auth-service/src/mailer.ts` and `grep -q 'sendMail' auth-service/src/mailer.ts` |
| Outbox flusher background loop | `backend/app/worker.py` | `grep -q '_outbox_flush_loop' backend/app/worker.py` |
| Inventory optional (default off) | `backend/app/platform/settings/config.py` | `grep -q 'enable_inventory: bool = False' backend/app/platform/settings/config.py` |
| Catalog V2 returns cursor metadata and preferred images | `backend/app/modules/catalog/products_router.py`, `backend/app/modules/catalog/service.py` | `grep -q 'nextCursor' backend/app/modules/catalog/products_router.py` and `grep -q 'preferred_image_urls' backend/app/modules/catalog/service.py` |
| Dependency-aware readiness | `backend/app/main.py`, `nginx/snippets/api.conf`, `docker-compose.yml` | `grep -q '/api/health/ready' backend/app/main.py` and `grep -q 'api/health/ready' nginx/snippets/api.conf docker-compose.yml` |
| Observability is loopback-only; production Grafana password is required | `docker-compose.yml`, `docker-compose.prod.yml` | `grep -q '127.0.0.1:3100:3100' docker-compose.yml` and `grep -q '127.0.0.1:3001:3000' docker-compose.yml` and `grep -q 'GRAFANA_ADMIN_PASSWORD:?' docker-compose.prod.yml` |

Current deployment smoke checks:

| Deployment claim | Controlling source | Smoke check |
|---|---|---|
| Six public hosts share the Cloudflare Tunnel origin | `docs/DEPLOYMENT.md`, `docs/VPS-INFRASTRUCTURE.md` | Verify `${BASE_DOMAIN}`, `www.${BASE_DOMAIN}`, `admin.${BASE_DOMAIN}`, `superadmin.${BASE_DOMAIN}`, `api.${BASE_DOMAIN}`, and `cdn.${BASE_DOMAIN}` are present in the tunnel dashboard and route to `http://127.0.0.1:8081` |
| Current Alembic head follows buyer billing address, invoices/SMS outbox, media library, identity normalization, outbox retry scheduling, outbox processing state, correlation, optimistic locking, staged uploads, and PostgreSQL performance observability | `backend/app/migrations/versions/022_buyer_billing_address.py`, `021_invoices_and_sms_outbox.py`, `020_media_library.py`, `019_identity_normalization.py`, `018_outbox_retry_schedule.py`, `017_add_outbox_processing_state.py`, `015_add_outbox_correlation_fields.py`, `014_product_optimistic_lock.py`, `013_staged_product_uploads.py`, `012_postgres_performance_observability.py` | `cd backend && alembic heads`; expect `022_buyer_billing_address` |
| Runtime is pinned to PostgreSQL 18.4 with a dedicated volume | `docker-compose.yml`, `docker-compose.prod.yml` | `grep -q 'postgres:18.4-alpine' docker-compose.yml` and `grep -q 'pgdata18:/var/lib/postgresql' docker-compose.yml` |
| Migration 012 creates `pg_stat_statements` | `backend/app/migrations/versions/012_postgres_performance_observability.py` | `grep -q 'CREATE EXTENSION IF NOT EXISTS pg_stat_statements' backend/app/migrations/versions/012_postgres_performance_observability.py` |
| Super Admin database access is allowlisted, read-only, bounded, redacted, and audited | `backend/app/modules/administration/database_inspector.py`, `backend/app/modules/administration/router.py` | `grep -q 'ENTITY_REGISTRY' backend/app/modules/administration/database_inspector.py` and `grep -q 'SET TRANSACTION READ ONLY' backend/app/modules/administration/database_inspector.py` and `grep -q 'super_admin_database_records_viewed' backend/app/modules/administration/router.py` |
| Super Admin logs are Loki-backed, filtered, bounded, exported, and audited | `backend/app/modules/administration/router.py`, `super-admin-frontend/src/components/LogsPanel.tsx` | `grep -q '/logs/export' backend/app/modules/administration/router.py` and `grep -q '_enforce_log_window_limit' backend/app/modules/administration/router.py` and `grep -q 'super_admin_logs_query' backend/app/modules/administration/router.py` |
| Loki/Vector state survives restarts and Loki retention is enabled | `docker-compose.yml`, `observability/loki/loki-config.yaml`, `observability/vector/vector.toml` | `grep -q 'vector-state:/var/lib/vector' docker-compose.yml` and `grep -q 'retention_enabled: true' observability/loki/loki-config.yaml` and `grep -q 'wal:' observability/loki/loki-config.yaml` |
| Maintenance automation is non-interactive and fail-safe | `docs/MAINTAINER_LOG_OPERATIONS.md` | `grep -q 'This loop is non-interactive' docs/MAINTAINER_LOG_OPERATIONS.md` and `grep -q 'stop before any mutation' docs/MAINTAINER_LOG_OPERATIONS.md` |
| Production origin certificate is Cloudflare Origin CA | `docs/DEPLOYMENT.md`, VPS `nginx/ssl/fullchain.pem` | `openssl x509 -in /opt/ckc/nginx/ssl/fullchain.pem -noout -issuer -subject -enddate` |

## 3. Git-change staleness detector

When a controlling source changes, the corresponding diagram must change or the
check fails (run from repo root):

```bash
#!/usr/bin/env bash
# architecture-staleness.sh — fails if a controlling source changed but the
# diagram/report that cites it was not updated in the same change set.
set -euo pipefail
BASE="${1:-origin/main}"
map_source_to_artifact() {
  case "$1" in
    nginx/*|docker-compose*.yml)          echo docs/architecture/system-containers.dot ;;
    auth-service/src/auth-factory.ts|auth-service/src/auth.ts|auth-service/src/server.ts|auth-service/src/mailer.ts)
                                          echo docs/architecture/system-containers.dot docs/architecture/business-flow.dot ;;
    backend/app/modules/orders/state_machine.py)  echo docs/architecture/business-flow.dot docs/architecture/system-model.evidence.md ;;
    backend/app/modules/orders/router.py|backend/app/modules/buyers/admin_router.py|backend/app/modules/buyers/onboarding_router.py)
                                          echo docs/architecture/business-flow.dot docs/architecture/architecture-understanding.md ;;
    backend/app/modules/*/models.py|backend/app/migrations/versions/*.py)
                                          echo docs/architecture/system-containers.dot docs/architecture/system-model.evidence.md ;;
    backend/app/platform/settings/config.py)                echo docs/architecture/system-model.evidence.md ;;
    backend/app/worker.py|backend/app/modules/notifications/outbox.py|backend/app/platform/email/service.py)
                                          echo docs/architecture/business-flow.dot docs/architecture/system-model.evidence.md ;;
  esac
}
changed=$(git diff --name-only "$BASE"...HEAD)
for src in $changed; do
  artifacts=$(map_source_to_artifact "$src")
  [ -z "$artifacts" ] && continue
  for artifact in $artifacts; do
    if ! echo "$changed" | grep -q "^$artifact$"; then
      echo "STALE: $src changed but $artifact was not updated" >&2
      exit 1
    fi
  done
done
echo "architecture artifacts up to date"
```

## 4. Unknowns checklist (manual review every 30 days)

- [ ] U3: VPS `.env` `enable_inventory` value recorded in the evidence index
- [ ] U4: notification delivery surface (which events mail vs in-app) resolved
- [ ] U5: suspended/disabled side effects resolved
- [ ] U6: retention snapshot writer/cadence identified (producer not found yet)
- [ ] U7: PostgreSQL 18.4 tuning reviewed against production
      `pg_stat_statements`, I/O timing, and connection-pressure evidence
- [ ] Diagrams regenerated: `dot -Tsvg docs/architecture/*.dot`
- [ ] `system-model.evidence.md` claims re-verified against current code

## 5. Manual release gate

Before the existing manual deployment procedure, run the diagram syntax gate,
the claim-to-code checks above, `npm run test`, `npm run build`, Compose
configuration validation, and `git diff --check`. After deployment, verify
`/api/health/ready`, all portal hostnames, the selected mail provider, and that
ports 3001/3100 are reachable only through loopback/SSH tunnelling. Do not add a
GitHub Actions or Woodpecker deployment workflow unless the deployment policy
changes. Existing GitHub workflows remain validation-only.
