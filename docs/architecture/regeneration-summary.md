# Regeneration Summary — ALPHA TRADE CENTRE Architecture Model

**Current baseline:** three frontends, six Cloudflare public hostnames, and
Alembic head `011_catalog_performance_indexes` (updated 2026-08-12).

How to safely refresh `docs/architecture/` after architecture-affecting changes.

## Trigger conditions

Re-run the `system-modeler` workflow (via `/plugin:architecture-visualization`)
when any of these change:

1. **Routing/containers** — `nginx/*.conf`, `nginx/snippets/*`, `docker-compose*.yml`, new service/container.
2. **Auth chain** — `auth-service/src/auth-factory.ts`, `auth.ts`, `server.ts`, `mailer.ts`, `config.ts`; backend `security/`.
3. **Business rules** — `backend/app/services/order_state.py`, routers (`orders`, `buyers`, `onboarding`, `products`, `admin_orders`, `notifications`), models, migrations.
4. **Mail topology** — `outbox_service.py`, `mail_service.py`, `main.py` lifespan, auth mailer.
5. **Deployment** — six tunnel hostnames, proxied DNS, Cloudflare Origin CA
   certificate, backup scripts, VPS layout, and key-only SSH access.

## Required evidence before regenerating

- The final change set (git diff) and which claims it touches.
- The controlling sources above, read at the current revision.
- For business claims: the route/model/service that proves the behavior — do not
  infer from folder names or UI alone.

## Regeneration steps

1. `git status` clean of uncommitted architecture changes (or consciously include them).
2. Re-run claim verification (grep smoke in `living-architecture-checks.md` §2).
3. Update the three `.dot` diagrams: nodes/edges that changed, confidence labels preserved.
4. Update `system-model.evidence.md`: changed rows, resolved unknowns, new gaps.
5. Update `architecture-understanding.md` business flow sections.
6. Regenerate SVGs: `dot -Tsvg <file>.dot -o <file>.svg`.
7. Re-run the staleness gate and diagram syntax checks.

## Manual review points (do not automate blindly)

- **Mail topology** — three paths exist (auth direct, app outbox→internal endpoint,
  buyers direct). Any new mail call site must be classified, not assumed.
- **Inventory module** — `enable_inventory` gates stock effects; model both states.
- **Retention snapshots** — reader exists in `portal.py`; the writer/cadence (U6)
  is still unidentified — do not draw the producer until found.
- **Admin approval UI** — endpoint and mail are confirmed; the admin-frontend
  interaction (U1) is not — label as unverified in diagrams.

## Known gaps to close

| Gap | Evidence needed | Where to record |
|---|---|---|
| U3 production `enable_inventory` | VPS `/opt/ckc/.env` | `system-model.evidence.md` |
| U6 retention writer | grep for `RetentionSnapshot` producer; cron/CI | `system-model.evidence.md` |
| U4 notification surface | notifications router + templates | `architecture-understanding.md` |
| U5 suspend/disable side effects | users/buyers routers + tests | `system-model.evidence.md` |
