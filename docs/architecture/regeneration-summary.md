# Regeneration Summary — ALPHA TRADE CENTRE Architecture Model

**Current baseline:** three frontends, six Cloudflare public hostnames, and
Alembic head `021_invoices_and_sms_outbox` (updated 2026-08-18).

**Current transport/auth baseline (2026-08-13):** `MAIL_PROVIDER` selects
Resend HTTPS API or STARTTLS SMTP; Admin verification is session-bound email
OTP; Super Admin email OTP grants a separate 15-minute elevation. Catalog V2,
dependency-aware readiness, and loopback-only Grafana/Loki must be represented
when diagrams are next regenerated. Deployment checks are manual; do not
introduce GitHub Actions or Woodpecker assumptions.

**Current hardening delta:** retain migration `012_pg18_performance` as the
`pg_stat_statements` owner, then represent migration 013 staged product uploads,
migration 014 optimistic product locking, and migration 015 outbox correlation
fields; the tuned production database/connection profile;
`loki-init`, Loki WAL/retention, and persistent Vector checkpoints; the audited
read-only Super Admin database console; the sanitized Loki live/export/trace
console; the non-interactive maintenance runbook; and the scoped Admin/Buyer UI
refreshes. Preserve earlier review statements as historical notes instead of
silently rewriting their dates or scores.

How to safely refresh `docs/architecture/` after architecture-affecting changes.

## Trigger conditions

Re-run the `system-modeler` workflow (via `/plugin:architecture-visualization`)
when any of these change:

1. **Routing/containers** — `nginx/*.conf`, `nginx/snippets/*`, `docker-compose*.yml`, new service/container.
2. **Auth chain** — `auth-service/src/auth-factory.ts`, `auth.ts`, `app.ts`,
   `server.ts`, `mailer.ts`, `config.ts`; backend `security/`. Distinguish the
   retained Better Auth two-factor plugin/schema from active staff email OTP.
3. **Business rules** — `backend/app/modules/orders/state_machine.py`, routers (`orders`, `buyers`, `onboarding`, `products`, `admin_orders`, `notifications`), models, migrations.
4. **Mail topology** — `outbox_service.py`, `mail_service.py`, `main.py`
   lifespan, auth mailer/config, and both provider branches.
5. **Deployment** — six tunnel hostnames, proxied DNS, Cloudflare Origin CA
   certificate, backup scripts, VPS layout, readiness probes, loopback-only
   observability, key-only SSH access, and manual release procedure.
6. **Privileged operations** — `database_inspector.py`, Super Admin database
   and log endpoints/schemas/clients, Loki query limits and redaction, exported
   formats, and audit events. Keep read-only inspection distinct from existing
   management APIs.
7. **Operational persistence/maintenance** — PostgreSQL 18 volume/tuning,
   migrations 012–015, `loki-init`, Loki WAL/retention, Vector state, and the
   non-interactive daily maintenance runbook. Do not infer an in-repository
   scheduler when only the runbook is present.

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

- **Mail topology** — three call paths exist (auth direct, app
  outbox→internal endpoint, buyers direct), but all terminate in the same
  configurable Resend/SMTP selector. Any new call site must be classified.
- **Catalog V2** — preserve cursor semantics, ordered preferred images, SKU,
  enhanced-image approval/fallback, and migration 011's indexed expression.
- **Operations** — keep liveness separate from readiness and never describe
  loopback Grafana/Loki as publicly exposed services.
- **Database console** — never model it as SQL or shell access. It is a fixed
  entity/field registry with read-only transactions, two-second statement
  timeout, pagination, redaction/truncation, audit events, and links to
  separately authorized management workflows.
- **Log console** — model service/level/text/time filtering, cursor live polls,
  trace lookup, and bounded CSV/JSON exports; raw LogQL and public Loki access
  remain prohibited.
- **PostgreSQL profile** — distinguish the portable 18.4 runtime pin and
  `pg_stat_statements` migration from the VPS-specific memory/I/O/pool tuning.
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
| U7 PostgreSQL tuning effectiveness | production `pg_stat_statements`, I/O timing, connection and slow-query evidence | `system-model.evidence.md` |
| U4 notification surface | notifications router + templates | `architecture-understanding.md` |
| U5 suspend/disable side effects | users/buyers routers + tests | `system-model.evidence.md` |
