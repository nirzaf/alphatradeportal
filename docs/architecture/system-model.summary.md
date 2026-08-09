# System Model — Summary

**Scope:** ALPHA TRADE CENTRE Buyer, Admin, and Super Admin portals — current
state, monorepo at `C:\Users\mfmfazrin\repos\AlphaTradeBuyersPortal`, live on VPS
`DEPLOYMENT_HOST_REDACTED` behind Cloudflare Tunnel.
**Skills:** `explore` → `system-modeler` (primary) + `graphviz` (foundation);
Business Application Fitness applied.
**Date:** 2026-08-09

## The model in one paragraph

A B2B wholesale ordering platform served as three React SPAs (buyer, admin,
and super admin)
through a single nginx reverse proxy, with Better Auth (Node) handling
identity/sessions/JWTs and FastAPI (Python) handling commerce and portal
business logic, both backed by one PostgreSQL database. All inbound traffic
arrives via an outbound-only Cloudflare Tunnel; TLS terminates at the edge.
Mail uses two paths: auth-service sends verification/reset mail directly via
nodemailer; the app queues order mail in `email_outbox`, a background flusher
drains it through `POST /internal/mail/send` to auth-service, which relays via
nodemailer. Buyer approval/rejection mail is sent directly from the buyers
router without queueing. Orders are idempotency-keyed with a strict state
machine; admin actions require the admin role + MFA.

## Key relationships (evidence-backed)

1. **nginx → auth-service** for `/api/auth/*`; **nginx → FastAPI** for
   `/api/*` — two distinct upstreams, one API subdomain.
2. **auth-service ↔ FastAPI trust chain**: JWKS-fetched JWT verification,
   `sub` mapped to `portal_users.auth_user_id`; admin endpoints add role+MFA.
3. **Request handlers → email_outbox → flusher → SMTP**: at-least-once mail
   delivery decoupled from HTTP request time.
4. **Order state machine + order_status_history + idempotency_keys**: every
   transition recorded with actor/reason/request_id; submission replay-safe
   for 24h.
5. **Co-located l4l stack is outside the model** — hard-isolated per the
   deployment contract.

## Confidence

- **High:** containers, routing, auth chain, order lifecycle, idempotency,
  outbox, data model, deployment topology.
- **Medium:** admin approval UI specifics, buyer-facing approval emails,
  production `enable_inventory` flag.
- **Low/unknown:** outbox retry semantics, suspension lifecycle triggers,
  notification delivery surface, retention cadence (U1–U6 in the
  evidence index).

## Next actions (validation tasks)

1. Trace admin approval UI + mail templates end-to-end (U1).
2. Read `outbox_service.py` retry/backoff + app lifespan (U2).
3. Check VPS `.env` for `enable_inventory` (U3).
4. Inventory notification routes/templates (U4); suspension paths (U5);
   retention scheduler (U6).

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

This model is a **current-state snapshot** (2026-08-09). Re-run the architecture
graph workflow after any architecture-affecting change
(new container, routing change, auth change, schema migration) to keep it
fresh.
