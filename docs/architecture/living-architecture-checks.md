# Living Architecture Checks — ALPHA TRADE CENTRE

Deterministic checks to keep `docs/architecture/` aligned with the codebase.
Run locally as a pre-commit hook or in CI (e.g. GitHub Actions on push to main).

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
| Auth = Better Auth + JWT/JWKS + TOTP | `auth-service/src/auth-factory.ts` | `grep -q 'jwt(' auth-service/src/auth-factory.ts` and `grep -q 'twoFactor(' auth-service/src/auth-factory.ts` |
| Order transitions (submitted→approved/rejected→processing→dispatched→delivered) | `backend/app/services/order_state.py` | `grep -q '"submitted": {"approved", "rejected"}' backend/app/services/order_state.py` |
| Idempotency-key required | `backend/app/routers/orders.py` | `grep -q 'Idempotency' backend/app/routers/orders.py` |
| Buyer status enum | `backend/app/models/user.py` | `grep -q 'pending_approval' backend/app/models/user.py` |
| Admin status PATCH with reason | `backend/app/routers/buyers.py` | `grep -q 'REASON_REQUIRED_STATUSES' backend/app/routers/buyers.py` |
| App mail via outbox → internal endpoint | `backend/app/services/mail_service.py` | `grep -q '/internal/mail/send' backend/app/services/mail_service.py` |
| Auth mail direct (nodemailer) | `auth-service/src/mailer.ts` | `grep -q nodemailer auth-service/src/mailer.ts` |
| Outbox flusher lifespan task | `backend/app/main.py` | `grep -q '_outbox_flush_loop' backend/app/main.py` |
| Inventory optional (default off) | `backend/app/config.py` | `grep -q 'enable_inventory: bool = False' backend/app/config.py` |

Current deployment smoke checks:

| Deployment claim | Controlling source | Smoke check |
|---|---|---|
| Six public hosts share the Cloudflare Tunnel origin | `docs/DEPLOYMENT.md`, `docs/VPS-INFRASTRUCTURE.md` | Verify `alphatradecentre.com`, `www`, `admin`, `superadmin`, `api`, and `cdn` are present in the tunnel dashboard and route to `http://127.0.0.1:8081` |
| Current Alembic head is catalog performance indexes | `backend/app/migrations/versions/011_catalog_performance_indexes.py` | `rg -n '011_catalog_performance_indexes' docs README.md AGENTS.md` |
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
    backend/app/services/order_state.py)  echo docs/architecture/business-flow.dot docs/architecture/system-model.evidence.md ;;
    backend/app/routers/orders.py|backend/app/routers/buyers.py|backend/app/routers/onboarding.py)
                                          echo docs/architecture/business-flow.dot docs/architecture/architecture-understanding.md ;;
    backend/app/models/*.py|backend/app/migrations/versions/*.py)
                                          echo docs/architecture/system-containers.dot docs/architecture/system-model.evidence.md ;;
    backend/app/config.py)                echo docs/architecture/system-model.evidence.md ;;
    backend/app/main.py|backend/app/services/outbox_service.py|backend/app/services/mail_service.py)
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
- [ ] Diagrams regenerated: `dot -Tsvg docs/architecture/*.dot`
- [ ] `system-model.evidence.md` claims re-verified against current code

## 5. CI wiring suggestion (GitHub Actions)

```yaml
name: architecture-health
on:
  push:
    branches: [main]
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: actions/setup-python@v5
        with: { python-version: "3.12" }
      - run: sudo apt-get install -y graphviz
      - name: Diagram syntax
        run: for f in docs/architecture/*.dot; do dot -Tsvg "$f" -o /dev/null; done
      - name: Claim smoke
        run: bash -eu <<'EOF'
          grep -q proxy_pass http://better_auth nginx/snippets/api.conf
          grep -q proxy_pass http://fastapi nginx/snippets/api.conf
          grep -q '"submitted": {"approved", "rejected"}' backend/app/services/order_state.py
          grep -q pending_approval backend/app/models/user.py
          grep -q '/internal/mail/send' backend/app/services/mail_service.py
          grep -q nodemailer auth-service/src/mailer.ts
          grep -q enable_inventory: bool = False backend/app/config.py
        EOF
      - name: Staleness gate
        run: bash docs/architecture/staleness-check.sh origin/main
```
