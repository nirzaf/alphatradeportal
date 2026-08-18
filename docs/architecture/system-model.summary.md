# System Model — Summary

**Scope:** ALPHA TRADE CENTRE Buyer, Admin, and Super Admin portals — current
state, monorepo at `/Users/qts/Repos/AlphaTradeBuyersPortal`, live on VPS
`DEPLOYMENT_HOST_REDACTED` behind Cloudflare Tunnel.
**Skills:** `explore` → `system-modeler` (primary) + `graphviz` (foundation);
Business Application Fitness applied.
**Date:** 2026-08-09 · **Current-state refresh:** 2026-08-14, current worktree

## The model in one paragraph

A B2B wholesale ordering platform served as three React SPAs (buyer, admin,
and super admin)
through a single nginx reverse proxy, with Better Auth (Node) handling
identity/sessions/JWTs and FastAPI (Python) handling commerce and portal
business logic, both backed by one PostgreSQL database. All inbound traffic
arrives via an outbound-only Cloudflare Tunnel; TLS terminates at the edge.
Mail uses two call paths but one provider selector: auth-service sends
verification/reset/staff-OTP mail directly, while the app queues order mail in
`email_outbox` and drains it through authenticated `POST /internal/mail/send`.
Both terminate in `sendTemplateMail`, configured for Resend HTTPS API or
STARTTLS SMTP fallback. Buyer approval/rejection mail uses the internal path
without queueing. Orders are idempotency-keyed with a strict state machine.
Admin access requires a session-bound email OTP; Super Admin access requires a
separate email OTP that grants a 15-minute elevation.
The datastore is PostgreSQL 18.4 with migration 012 enabling
`pg_stat_statements`; the current Alembic head is `021_invoices_and_sms_outbox`. Super Admin adds audited, allowlisted, read-only database
inspection and bounded/redacted Loki operations; no SQL console or arbitrary
infrastructure control is exposed.

## Key relationships (evidence-backed)

1. **nginx → auth-service** for `/api/auth/*`; **nginx → FastAPI** for
   `/api/*` — two distinct upstreams, one API subdomain.
2. **auth-service ↔ FastAPI trust chain**: JWKS-fetched JWT verification,
   `sub` mapped to `portal_users.auth_user_id`; admin endpoints add live role,
   status, and session-bound email-OTP checks.
3. **Request handlers → email_outbox → flusher → internal mail endpoint →
   Resend/SMTP selector**: retrying business-mail delivery is decoupled from
   HTTP request time.
4. **Order state machine + order_status_history + idempotency_keys**: every
   transition recorded with actor/reason/request_id; submission replay-safe
   for 24h.
5. **Co-located l4l stack is outside the model** — hard-isolated per the
   deployment contract.
6. **Catalog V2** uses cursor pagination and returns SKU plus ordered preferred
   images, selecting approved enhancements with original/legacy fallback;
   migration 011 supplies aligned catalog indexes.
7. **Readiness and observability**: dependency-aware readiness gates Nginx and
   the app healthcheck; Grafana and Loki are loopback-only, with a required
   production Grafana password.
8. **PostgreSQL 18 operations**: migration 012 enables statement statistics;
   production Compose applies VPS-specific memory/I/O/WAL/autovacuum tuning
   and bounds FastAPI's aggregate connection pool.
9. **Privileged inspection**: the Super Admin database console uses a fixed
   entity/field registry, read-only transactions, pagination, redaction,
   timeout limits, and audit events; the log console provides filtered live
   Loki views, trace lookup, and bounded CSV/JSON export.
10. **Operational persistence**: `loki-init` prepares the log volume, Loki WAL
    and retention are enabled, Vector persists checkpoints, and a
    non-interactive fail-safe maintenance runbook governs daily review.
11. **Responsive interaction**: shared Lucide icon controls and tooltips keep
    compact actions named and touch-safe; Buyer filters, Admin navigation, and
    Super Admin navigation support persisted desktop collapse/expand state and
    mobile drawer behavior without changing portal ownership boundaries.

## Confidence

- **High:** containers, routing, email-OTP auth chain, provider-selectable mail,
  Catalog V2, readiness, loopback observability, order lifecycle, idempotency,
  outbox, PostgreSQL 18.4/migration 012, read-only database inspection,
  sanitized log operations, data model, and deployment topology.
- **Medium:** admin approval UI specifics, buyer-facing approval emails,
  production `enable_inventory` flag.
- **Low/unknown:** outbox retry semantics, suspension lifecycle triggers,
  notification delivery surface, retention cadence (U1–U6 in the
  evidence index).

## Next actions (validation tasks)

1. Check VPS `.env` for `enable_inventory` (U3).
2. Inventory notification routes/templates (U4); suspension paths (U5);
   retention scheduler (U6).
3. Exercise both mail-provider modes in isolation and verify provider failures
   remain secret-safe.
4. Verify readiness failure behavior and loopback port exposure after each
   manual deployment.
5. Review PostgreSQL query/I/O/connection evidence after representative load;
   source configuration alone does not prove the tuning outcome.

## Artifacts

| File | Purpose |
|---|---|
| `docs/architecture/architecture-understanding.md` | Business-oriented report (primary deliverable) |
| `docs/architecture/system-context.dot` | L1 system context diagram (Graphviz) |
| `docs/architecture/system-containers.dot` | L2 container diagram (Graphviz) |
| `docs/architecture/business-flow.dot` | Buyer journey + order lifecycle (Graphviz) |
| `docs/architecture/system-model.evidence.md` | Evidence index with confidence labels |
| `docs/architecture/system-model.summary.md` | This summary |

Regenerate SVGs: `dot -Tsvg <file>.dot -o <file>.svg` (graphviz CLI).

## Maintenance note

This model is a **current-state snapshot** (refreshed 2026-08-14). Re-run the architecture
graph workflow after any architecture-affecting change
(new container, routing change, auth change, schema migration) to keep it
fresh.

The 2026-08-14 Markdown refresh updates current facts without regenerating the
Graphviz assets. Their PostgreSQL/Super Admin/observability labels may therefore
lag this text. Deployment is manual; Woodpecker was removed and GitHub Actions
is not the deployment mechanism.
