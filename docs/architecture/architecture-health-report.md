# Architecture Health Report — ALPHA TRADE CENTRE Model

**Date:** 2026-08-09 · **Skill:** `architecture-health` (architecture-visualization plugin)
**Validated artifacts:** `docs/architecture/` — `system-context.dot`, `system-containers.dot`, `business-flow.dot`, `architecture-understanding.md`, `system-model.evidence.md`, `system-model.summary.md`
**Controlling evidence:** backend routers/services/models, auth-service source, nginx config, docker-compose files, docs (DEPLOYMENT.md, VPS-INFRASTRUCTURE.md), git history

## 1. What was checked

Every claim in the model was re-checked against code/config with direct greps:
mail topology, buyer lifecycle, order state machine, idempotency, JWT/JWKS chain,
routing, outbox, audit, retention, and deployment topology. See
[system-model.evidence.md](system-model.evidence.md) for the full evidence index
(updated with this review's findings).

## 2. Findings — stale or unverified claims (corrected)

| # | Claim in model | Verdict | Evidence |
|---|---|---|---|
| S1 | "auth-signup writes email_outbox row" (`business-flow.dot` edge) | **STALE — corrected** | auth-service sends verification/reset mail **directly** via nodemailer (`auth-service/src/mailer.ts`); it has **no** `email_outbox` access. Only the FastAPI app writes the outbox (`outbox_service.py`, called from `orders.py`) |
| S2 | "verification email (outbox → flusher → SMTP)" node label | **STALE — corrected** | verification mail is direct SMTP from auth-service, not outbox-queued |
| S3 | "Outbox flusher drains `email_outbox` → SMTP" (summary/understanding) | **STALE — corrected** | flusher drains → `mail_service.send_business_mail` → `POST /internal/mail/send` (x-internal-mail-token) on auth-service → nodemailer → SMTP (`backend/app/services/mail_service.py`, `auth-service/src/server.ts:31`) |
| S4 | Buyer approval mail path missing | **GAP — added** | `buyers.py` calls `send_business_mail` **directly** on status change (templates `application-approved`/`application-rejected`) — a third mail path, not outbox-queued |
| S5 | "Exact admin approval flow unknown (U1)" | **RESOLVED (partially)** | `PATCH /api/buyers/{id}/status` confirmed with `VALID_BUYER_STATUSES` + `REASON_REQUIRED_STATUSES`; mail templates confirmed; only the exact admin UI interaction remains unverified |
| S6 | "Outbox retry/backoff unknown (U2)" | **RESOLVED (partially)** | `MAX_ATTEMPTS`, `retry_count`, `status=pending/failed` in `outbox_service.py`; 15s flush interval, batch 20 in `config.py` |
| S7 | "enable_inventory unknown (U3)" | **RESOLVED (partially)** | code default is `enable_inventory: bool = False` (`config.py:17`); only the VPS `.env` override remains unverified |
| S8 | Retention: "writer/cadence" | **NEW GAP** | `portal.py` **reads** `RetentionSnapshot` for KPIs, but **no producer/scheduler** was found in services/main — snapshot writer unknown |

## 3. What can be trusted now (high confidence)

- **Container topology & routing** — nginx server blocks, `api.conf` upstreams (`/api/auth/*` → auth-service :3000, `/api/*` → FastAPI :8000), compose services, prod port overrides.
- **Auth trust chain** — Better Auth identity tables, JWT EdDSA/JWKS (10m), TOTP 2FA, backend `jwt_verifier.py` + `jwks_cache.py`, admin role + MFA gate.
- **Order state machine** — `ORDER_TRANSITIONS` exactly as modeled; reason-required reject/cancel; `order_status_history` per transition; idempotency-keyed submission (24h).
- **Buyer lifecycle** — status enum, onboarding → `pending_approval`, admin status PATCH with reasons.
- **Deployment topology** — tunnel, hostnames, SMTP (Office365), Neon backup, l4l isolation.

## 4. Corrections applied

1. `business-flow.dot` — auth→verify edge relabeled "nodemailer → SMTP (direct)"; verify-mail node label corrected; outbox node label now shows the full path `email_outbox → flusher → POST /internal/mail/send → SMTP`; new node `admin_approve_mail` for direct approval/rejection mail.
2. `system-context.dot` — SMTP edge now shows both paths (auth direct + app via internal endpoint).
3. `architecture-understanding.md` §5.1/§5.2 — rewritten with the three-path mail topology and current three-portal deployment.
4. `system-model.evidence.md` — outbox rows corrected; approval-mail row added; retention writer gap added; unknowns U1/U2/U3 updated; U6 reworded.
5. `system-model.summary.md` — mail paragraph corrected.

## 5. Remaining unknowns (validation tasks)

| ID | Unknown | Validation |
|---|---|---|
| U1 | Exact admin UI interaction for buyer status changes | admin-frontend buyer screens; E2E |
| U3 | Production `enable_inventory` override | VPS `/opt/ckc/.env` |
| U4 | Notification delivery surface (which events mail vs in-app) | notifications router + templates |
| U5 | Suspended/disabled side effects | users/buyers routers + tests |
| U6 | Retention snapshot **writer/cadence** — reader exists, producer not found | grep repo for `RetentionSnapshot` writers; cron/CI evidence |

## 6. Trust level

**Trust now:** container/routing/auth/order/buyer-lifecycle claims (all re-verified).
**Update before next use:** none blocking — this review corrected the model in place.
**Needs evidence:** U3 (one env value), U6 (a producer that may exist in an unvisited script or cron).

## 7. Artifacts produced

| File | Purpose |
|---|---|
| `architecture-health-report.md` | This report |
| `living-architecture-checks.md` | CI/periodic checks to keep the model aligned |
| `regeneration-summary.md` | How to refresh the model safely |
| `system-model.evidence.md` (updated) | Corrected evidence index |
| `business-flow.dot`, `system-context.dot` (updated) | Corrected diagrams |
