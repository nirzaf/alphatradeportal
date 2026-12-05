# Documentation handbook

> **Last code audit:** 2026-10-30
> **Backend migration head:** `076_coordinated_pwa_updates`

This handbook is the single index for every tracked Markdown file. It says how
much to trust each document, which document owns each subject, and what must
change alongside the code. It is not a second source of business logic:
executable code, migrations, generated OpenAPI, manifests, Compose files, and
tests remain authoritative. When a document and executable evidence disagree,
verify the checkout and correct the document in the same change.

## Start here

| If you need…                                   | Read                                                                                                |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Product overview and local setup               | [Root README](../README.md)                                                                         |
| Commands, ownership boundaries, coding rules   | [AGENTS.md](../AGENTS.md)                                                                           |
| What the product does and where code lives     | [Project features](./PROJECT_FEATURES.md) (canonical)                                               |
| Account, order, inventory, invoice rules       | [Business lifecycles](./BUSINESS_LIFECYCLES.md) (canonical)                                         |
| HTTP routes, auth, and error contracts         | [API guide](./API.md) over [`openapi.json`](./openapi.json) (generated)                             |
| Shipping, verifying, or rolling back a release | [Deployment runbook](./DEPLOYMENT.md) (canonical)                                                   |
| Diagnosing an incident                         | [Debugging guide](./DEBUGGING.md), then [Reliability](./RELIABILITY.md)                             |
| Changing test gates or CI workflows            | [Test automation status](./TEST_AUTOMATION_STATUS.md), [GitHub CI/CD](./GITHUB_CI_CD_OPERATIONS.md) |
| Super Admin cross-portal support               | [Portal access](./PORTAL_ACCESS.md)                                                                 |
| Architecture model and evidence                | [Architecture understanding](./architecture/ARCHITECTURE_UNDERSTANDING.md)                          |

## Question routing

Start from the question, not from a filename. Each row names the document and the
section that answers it today.

| Question                                                              | Read                                                                                                                   |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Which command do I run, and what does it gate?                        | [`AGENTS.md`](../AGENTS.md) Common Workflows, then [`TEST_AUTOMATION_STATUS.md`](./TEST_AUTOMATION_STATUS.md)          |
| Why did a cart line's price or unit change at submit?                 | [`PROJECT_FEATURES.md`](./PROJECT_FEATURES.md) §8.2, then [`API.md`](./API.md)                                         |
| Can this actor move this order to this state?                         | [`BUSINESS_LIFECYCLES.md`](./BUSINESS_LIFECYCLES.md), then [`PROJECT_FEATURES.md`](./PROJECT_FEATURES.md) §9           |
| What happens to stock on approve, dispatch, or cancel?                | [`PROJECT_FEATURES.md`](./PROJECT_FEATURES.md) §7.2 and [`BUSINESS_LIFECYCLES.md`](./BUSINESS_LIFECYCLES.md)           |
| Which worker runs this job, and how does a stale claim recover?       | [`RELIABILITY.md`](./RELIABILITY.md) durable background work                                                           |
| Which template or route sends this email or SMS?                      | [`EMAIL_TEMPLATES.md`](./EMAIL_TEMPLATES.md) §3 data-field matrix, then §11.1                                          |
| Is this route callable by Catalog Staff, or Super Admin only?         | [`PROJECT_FEATURES.md`](./PROJECT_FEATURES.md) §4 and §10.3, then [`PORTAL_ACCESS.md`](./PORTAL_ACCESS.md)             |
| Where is the Super Admin endpoint surface mapped?                     | [`PROJECT_FEATURES.md`](./PROJECT_FEATURES.md) §10.3                                                                   |
| Why is a route absent from `openapi.json`?                            | [`API.md`](./API.md), then [`FRONTEND_API_TRANSPORT_INVENTORY.md`](./architecture/FRONTEND_API_TRANSPORT_INVENTORY.md) |
| How do I release, and what stops a bad release?                       | [`DEPLOYMENT.md`](./DEPLOYMENT.md) health gates and post-activation Recovery Point                                     |
| How do buyers search and navigate deep category trees?                | [`CATEGORY_HIERARCHY.md`](./CATEGORY_HIERARCHY.md) contracts and navigation                                            |
| What is the current coverage floor, suite list, or quarantine policy? | [`TEST_AUTOMATION_STATUS.md`](./TEST_AUTOMATION_STATUS.md)                                                             |
| Which file do I edit for feature X?                                   | [`PROJECT_FEATURES.md`](./PROJECT_FEATURES.md) §23–§24                                                                 |
| May I rename a section, a document, or move content?                  | This handbook, Writing rules                                                                                           |
| Is a production fact stated here still true?                          | Source-of-truth order below; never treat a dated document as live evidence                                             |

For Group 1 user management, finite staff permissions, session security and the
60-task acceptance register, start at [Access control](./ACCESS_CONTROL.md). Its
local implementation and verification labels do not certify a deployed release.

For Group 2 sales metrics, attribution, targets, adjustments, controlled export and
the 51-task/75-scenario register, start at
[Reporting & Sales Targets](./REPORTING_SALES_TARGETS.md). Local implementation
and verification are separate from production acceptance.

## Code path to owning documents

Use this table when you arrive from a file rather than a question. It is keyed by
path; the [Consolidation rules](#consolidation-rules) table is keyed by subject
and the [Change-impact map](#change-impact-map) by change type. The middle column
is the executable authority, which always outranks prose.

| Code path                                                             | Authority                                                    | Documents                                                                                                                                                |
| --------------------------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/app/modules/orders/`                                         | `state_machine.py`, `lifecycle.py`                           | §9, §10.2, [`BUSINESS_LIFECYCLES.md`](./BUSINESS_LIFECYCLES.md)                                                                                          |
| `backend/app/modules/catalog/`                                        | `validation.py`, `service.py`, `products_router.py`          | §7, [`API.md`](./API.md), [`CATALOG_ROBUSTNESS.md`](./CATALOG_ROBUSTNESS.md)                                                                             |
| `backend/app/modules/inventory/`                                      | `services.py`                                                | §7.2, [`EDGE_CASE_ANALYSIS_AND_HANDLING.md`](./EDGE_CASE_ANALYSIS_AND_HANDLING.md)                                                                       |
| `backend/app/modules/buyers/`                                         | `lifecycle.py`, `onboarding_router.py`, `features_router.py` | §6, §8.4, [`REGISTRATION_EDGE_CASES.md`](./REGISTRATION_EDGE_CASES.md)                                                                                   |
| `backend/app/modules/administration/`                                 | `router.py`, `recovery_router.py`, `runtime_settings.py`     | §10.3, [`PORTAL_ACCESS.md`](./PORTAL_ACCESS.md), [Access control](./ACCESS_CONTROL.md)                                                                   |
| `backend/app/modules/notifications/`                                  | `outbox.py`, `realtime.py`, `router.py`                      | §11, [`RELIABILITY.md`](./RELIABILITY.md)                                                                                                                |
| `backend/app/modules/feedback/`, `media/`, `reporting/`, `analytics/` | each package's service module                                | [`PORTAL_FEEDBACK.md`](./PORTAL_FEEDBACK.md), [`BUYER_CATALOG_ANALYTICS.md`](./BUYER_CATALOG_ANALYTICS.md), §10.3                                        |
| `backend/app/platform/auth/`                                          | `access.py`, `dependencies.py`, `jwt_verifier.py`            | §5, §10.3, [`PORTAL_ACCESS.md`](./PORTAL_ACCESS.md), [Access control](./ACCESS_CONTROL.md)                                                               |
| `backend/app/platform/settings/`                                      | `config.py`, `runtime_values.py`                             | §7, [`PRODUCTION_DEPLOYMENT.md`](./PRODUCTION_DEPLOYMENT.md)                                                                                             |
| `backend/app/migrations/versions/`                                    | the revision files themselves                                | §14, [`RELIABILITY.md`](./RELIABILITY.md) release safety                                                                                                 |
| `auth-service/src/`                                                   | `auth-factory.ts`, `mailer.ts`, `templates.ts`               | §5, [`EMAIL_TEMPLATES.md`](./EMAIL_TEMPLATES.md)                                                                                                         |
| `packages/shared/src/i18n.tsx`, `i18n/`                               | `translations.ts`                                            | §12, [`localization/`](./localization/SINHALA_TAMIL_GLOSSARY.md)                                                                                         |
| `packages/shared/src/api/`, `auth/`                                   | `client.ts`, `token-manager.ts`, `generated.ts`              | [`API.md`](./API.md), [`FRONTEND_API_TRANSPORT_INVENTORY.md`](./architecture/FRONTEND_API_TRANSPORT_INVENTORY.md)                                        |
| `buyers-frontend/`, `admin-frontend/`, `super-admin-frontend/`        | each `src/App.tsx` and its feature components                | §23–§24, [`PORTAL_ACCESS.md`](./PORTAL_ACCESS.md)                                                                                                        |
| `nginx/`                                                              | `nginx.conf`, `snippets/api.conf`                            | [`PRODUCTION_DEPLOYMENT.md`](./PRODUCTION_DEPLOYMENT.md), [`API.md`](./API.md)                                                                           |
| `docker-compose*.yml`, `infra/`                                       | Compose files, `github-runners/deploy-commit`, `systemd/`    | [`DEPLOYMENT.md`](./DEPLOYMENT.md), [`VPS-INFRASTRUCTURE.md`](./VPS-INFRASTRUCTURE.md), [`CI_CD_SELF_HOSTED_RUNNERS.md`](./CI_CD_SELF_HOSTED_RUNNERS.md) |
| `observability/`                                                      | `vector/vector.toml`                                         | [`MAINTAINER_LOG_OPERATIONS.md`](./MAINTAINER_LOG_OPERATIONS.md), [`AWS_MONITORING.md`](./AWS_MONITORING.md)                                             |
| `e2e/`, `playwright.config.ts`                                        | `playwright.config.ts` projects and worker settings          | [`TEST_AUTOMATION_STATUS.md`](./TEST_AUTOMATION_STATUS.md), [`CI_CD_SELF_HOSTED_RUNNERS.md`](./CI_CD_SELF_HOSTED_RUNNERS.md)                             |
| `scripts/`                                                            | the script itself                                            | [`AGENTS.md`](../AGENTS.md), this handbook Validation section                                                                                            |

Section numbers in [`PROJECT_FEATURES.md`](./PROJECT_FEATURES.md) are stable
identifiers referenced by [`AGENTS.md`](../AGENTS.md), the root
[`README.md`](../README.md), and this handbook; never renumber them.

## Authority and classification

The Authority and Classification columns use one closed vocabulary, so readers
and the documentation gate agree on what a document is.

| Value                              | Meaning                                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `Current`                          | Describes the present checkout. Update it when the behavior it describes changes.                       |
| `Current procedure`                | Explains how to refresh or operate something, rather than what the system is.                           |
| `Canonical`                        | The single normative source for its subject. Other documents link here instead of restating it.         |
| `Generated`                        | Produced from source. Regenerate rather than edit; `openapi.json` is the route authority over `API.md`. |
| `Historical`                       | Dated evidence. Addenda and link repairs only; never rewrite a dated result to look current.            |
| `Historical with current addendum` | Dated evidence with a prominent correction block that prevents unsafe current use.                      |
| `Point-in-time audit`              | Dated audit pinned to a named commit SHA. The SHA is part of the evidence and must not change.          |

### Source-of-truth order

When sources conflict, resolve in this order:

1. Migrations and constraints in `backend/app/migrations/versions/`.
2. Runtime code and route composition in `backend/app/`, `auth-service/src/`,
   the three frontend `src/` trees, and `packages/shared/src/`.
3. Generated contracts: `docs/openapi.json` and `packages/shared/src/api/generated.ts`.
4. Manifests, workflows, Compose files, Nginx configuration, and executable scripts.
5. Automated tests that exercise the exact behavior being described.
6. Current-state documents in the catalog below.
7. Historical audits and snapshots. They explain past decisions but are not release authority.

Production observations prove only the inspected release and time. Never use a
historical screenshot, test count, deployed SHA, provider result, or migration
state as proof of the current checkout.

## Document catalog

Every tracked Markdown file appears exactly once below. The documentation gate
fails when a tracked file is missing from this catalog.

### Product and business rules

| Document                                                                                                      | Classification | Covers                                                                                                             | Update when                                                                                |
| ------------------------------------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| [Project features](./PROJECT_FEATURES.md)                                                                     | Canonical      | Product contract, status matrix (§22), navigation guide (§24), feature-to-file map (§23)                           | Any user-visible feature or ownership path changes                                         |
| [UI feedback coverage ledger](./UI_FEEDBACK_COVERAGE.md)                                                      | Current        | Reachable portal feedback owners, atomic remediation tasks and evidence disposition                                | UI error-feedback source audit or remediation status changes                               |
| [AlphaTradeCentre checklist](./IMPLEMENTATION-CHECKLIST.md)                                                   | Current        | Group 1 locally verified requirements; Group 2 implementation acceptance; Groups 3–8 planning backlog              | Scope or acceptance evidence changes                                                       |
| [Outstanding-work implementation specification](./specs/01-NO-EXTERNAL-DEPENDENCIES-OUTSTANDING-WORK.spec.md) | Historical     | Point-in-time task sequence and bounded local-development defaults; current progress is recorded in the checklist. | Retain the supplied specification; update current evidence in the checklist.               |
| [Business lifecycles](./BUSINESS_LIFECYCLES.md)                                                               | Canonical      | Actor permissions and state transitions for accounts, orders, inventory, invoices                                  | Account, order, inventory, invoice, catalog, communication, or security lifecycle changes  |
| [Category hierarchy](./CATEGORY_HIERARCHY.md)                                                                 | Current        | Three-level category model and product assignment                                                                  | Category schema, assignment, or navigation behavior changes                                |
| [Catalog robustness](./CATALOG_ROBUSTNESS.md)                                                                 | Current        | Catalog write integrity and security decisions                                                                     | Catalog write paths, validation, or authorization change                                   |
| [Buyer catalog analytics](./BUYER_CATALOG_ANALYTICS.md)                                                       | Current        | Privacy-safe event ingestion, retention, and aggregate Grafana reporting                                           | Analytics route, migration, worker, or dashboard changes                                   |
| [Scheduled product offers](./SCHEDULED_PRODUCT_OFFERS.md)                                                     | Current        | One-window offer policy, UTC contract, and checkout safety                                                         | Offer schema, pricing, or checkout behavior changes                                        |
| [SKU auto-generation](./SKU_AUTO_GENERATION_USER_STORY.md)                                                    | Current        | Implemented SKU generation specification and acceptance criteria                                                   | Acceptance criteria or SKU rules change                                                    |
| [Access control](./ACCESS_CONTROL.md)                                                                         | Current        | Group 1 permission defaults, delegation, task/acceptance register and cutover gaps                                 | Staff policy, sessions, security APIs, authorization or acceptance evidence changes        |
| [Reporting & Sales Targets](./REPORTING_SALES_TARGETS.md)                                                     | Current        | Group 2 local implementation policy, metrics, permissions, task and acceptance register                            | Sales attribution, reporting, targets, adjustments, exports or acceptance evidence changes |
| [Registration edge cases](./REGISTRATION_EDGE_CASES.md)                                                       | Current        | Buyer identity and duplicate-account guarantees                                                                    | Registration, normalization, OTP, onboarding, or profile linking changes                   |
| [Edge-case handling](./EDGE_CASE_ANALYSIS_AND_HANDLING.md)                                                    | Current        | Cross-domain resilience for ordering, inventory, uploads, messaging, concurrency                                   | Ordering, inventory, upload, messaging, or concurrency semantics change                    |
| [Portal feedback](./PORTAL_FEEDBACK.md)                                                                       | Current        | Buyer/Admin feedback, transactional notice, and Super Admin review                                                 | Feedback routes, model, outbox template, filters, or review workflow change                |
| [Email templates](./EMAIL_TEMPLATES.md)                                                                       | Current        | Mail and SMS message catalog and delivery ownership                                                                | Template keys, fields, subjects, channels, or provider routing change                      |

### API and contracts

| Document                           | Classification | Covers                                                              | Update when                                                    |
| ---------------------------------- | -------------- | ------------------------------------------------------------------- | -------------------------------------------------------------- |
| [API guide](./API.md)              | Current        | Business and auth endpoints, status and error contracts, pagination | Routes, auth requirements, contracts, or OpenAPI change        |
| [OpenAPI contract](./openapi.json) | Generated      | Route-level contract authority                                      | Regenerate after route changes (see [Validation](#validation)) |

### Release and operations

| Document                                                     | Classification | Covers                                                                                | Update when                                                                        |
| ------------------------------------------------------------ | -------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [Deployment runbook](./DEPLOYMENT.md)                        | Canonical      | Tunnel-aware release, verification, preservation, and rollback procedure              | Workflow, Compose, host, secrets, migration, health, backup, or rollback change    |
| [Production deployment](./PRODUCTION_DEPLOYMENT.md)          | Current        | Production configuration reference, providers, database profile, certificate strategy | Production variables, providers, or certificate strategy change                    |
| [GitHub CI/CD operations](./GITHUB_CI_CD_OPERATIONS.md)      | Current        | Workflow triggers, workflow inventory, and gate ownership                             | A workflow is added, renamed, removed, or its triggers change                      |
| [Self-hosted runners](./CI_CD_SELF_HOSTED_RUNNERS.md)        | Current        | Runner trust boundaries, images, labels, and caches                                   | Runner images, labels, mounts, credentials, or workflow behavior change            |
| [VPS infrastructure](./VPS-INFRASTRUCTURE.md)                | Current        | Host topology, ports, projects, and preservation boundaries                           | VPS services, ports, tunnel, storage, or security posture change                   |
| [Maintainer log operations](./MAINTAINER_LOG_OPERATIONS.md)  | Current        | Daily health and log observation, escalation, and remediation loop                    | Logging, Loki, diagnostics, or maintenance procedures change                       |
| [AWS monitoring](./AWS_MONITORING.md)                        | Current        | Off-host CloudWatch and SNS checks, and the GitHub incident bridge                    | AWS monitoring resources, incident contracts, or cloud credential procedure change |
| [Pull request template](../.github/PULL_REQUEST_TEMPLATE.md) | Current        | Change, verification, and release-safety evidence fields                              | Review governance or release-evidence requirements change                          |

### Reliability, debugging, quality, and access

| Document                                                                    | Classification | Covers                                                                        | Update when                                                                          |
| --------------------------------------------------------------------------- | -------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| [Reliability contract](./RELIABILITY.md)                                    | Current        | Invariants, failure matrix, retry policy, shutdown, and residual risks        | Transactions, timeouts, retries, shutdown, constraints, or recovery change           |
| [Debugging guide](./DEBUGGING.md)                                           | Current        | Health-route semantics and request-to-provider troubleshooting                | Error contracts, diagnostics, health checks, or service boundaries change            |
| [Portal access](./PORTAL_ACCESS.md)                                         | Current        | Super Admin cross-portal access and authenticated browser-debugging procedure | Portal roles, cross-portal links, elevation policy, or agent access change           |
| [Performance](./PERFORMANCE.md)                                             | Current        | Database, worker, API, frontend, caching, and measurement contract            | Query shape, pool budget, worker composition, cache policy, or bundle budgets change |
| [Performance implementation matrix](./PERFORMANCE_IMPLEMENTATION_MATRIX.md) | Current        | Requirement-by-requirement implementation and evidence ledger                 | A performance-remediation phase changes state or gains proof                         |
| [Test automation status](./TEST_AUTOMATION_STATUS.md)                       | Current        | Blocking gates, Playwright suites, coverage policy, and quarantine            | Test workflows, thresholds, E2E suites, or release-gate behavior change              |

### Localization

| Document                                                                 | Classification    | Covers                                                | Update when                                               |
| ------------------------------------------------------------------------ | ----------------- | ----------------------------------------------------- | --------------------------------------------------------- |
| [Sinhala and Tamil glossary](./localization/SINHALA_TAMIL_GLOSSARY.md)   | Current           | Approved Sinhala and Tamil terminology                | Translation keys, terminology, or critical wording change |
| [Translation UAT checklist](./localization/TRANSLATION_UAT_CHECKLIST.md) | Current procedure | Manual acceptance journey for Buyer and Admin locales | Buyer/Admin localization or locale propagation changes    |

### Architecture

| Document                                                                                                | Classification                   | Covers                                                                          |
| ------------------------------------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------- |
| [Architecture understanding](./architecture/ARCHITECTURE_UNDERSTANDING.md)                              | Current                          | System context, containers, modules, flows, data topology, and model confidence |
| [System model evidence](./architecture/SYSTEM_MODEL_EVIDENCE.md)                                        | Current                          | Claim-to-source evidence index                                                  |
| [Living architecture checks](./architecture/LIVING_ARCHITECTURE_CHECKS.md)                              | Current                          | Repeatable model and staleness checks                                           |
| [Frontend API transport inventory](./architecture/FRONTEND_API_TRANSPORT_INVENTORY.md)                  | Current                          | Endpoint response ownership, generated mappings, and OpenAPI gaps               |
| [Regeneration summary](./architecture/REGENERATION_SUMMARY.md)                                          | Current procedure                | How and when to refresh architecture artifacts                                  |
| [Architecture health report](./architecture/ARCHITECTURE_HEALTH_REPORT.md)                              | Historical with current addendum | Original model-quality review and later corrections                             |
| [Modular-monolith final report](./architecture/MODULAR_MONOLITH_FINAL_REPORT.md)                        | Historical with current addendum | Refactor rationale, final boundaries, and enforcement evidence                  |
| [Exported architecture understanding](../outputs/architecture/ALPHATRADE_ARCHITECTURE_UNDERSTANDING.md) | Historical                       | Generated architecture overview snapshot                                        |
| [Exported architecture evidence index](../outputs/architecture/ALPHATRADE_EVIDENCE_INDEX.md)            | Historical                       | Generated claim-to-source evidence snapshot                                     |

### Agent tooling and rules

| Document                                                                        | Classification    | Covers                                                                    |
| ------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------- |
| [AGENTS.md](../AGENTS.md)                                                       | Current           | Coding-agent rules, Git workflow, complete command reference              |
| [AI-agent modernization](./AI_AGENT_MODERNIZATION.md)                           | Current           | Phase-gated modernization audit, tooling decisions, and release evidence  |
| [Zoho Notebook MCP setup](./ZOHO_NOTEBOOK_MCP.md)                               | Current procedure | Read-only Zoho Notebook connection for development secrets                |
| [Agent collaboration rules](../.claude/rules/AGENT_COLLABORATION.md)            | Current           | Collaboration norms for Claude tooling                                    |
| [Repository governance rules](../.claude/rules/REPOSITORY_GOVERNANCE.md)        | Current           | Repository scope, working rules, and deployment safety for Claude tooling |
| [Agent collaboration rules (Codex)](../.codex/rules/AGENT_COLLABORATION.md)     | Current           | Same collaboration norms for Codex tooling                                |
| [Repository governance rules (Codex)](../.codex/rules/REPOSITORY_GOVERNANCE.md) | Current           | Same governance rules for Codex tooling                                   |

The four rule files are repository-owned. The gate accepts their Setext
headings and permits host paths only in them. Prettier leaves their existing
formatting intact; every other document must follow the repository Prettier
policy.

### Historical and point-in-time records

These records preserve the scope and evidence of a specific audit. Their dated
test results, scores, and SHAs are historical. Use the current commands in
[Validation](#validation) for release decisions.

| Document                                                                                           | Classification                   | Covers                                                                                                                                           |
| -------------------------------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| [Ponytail over-engineering audit](./PONYTAIL_AUDIT.md)                                             | Point-in-time audit              | Complexity and bloat cuts for the 2026-08-30 snapshot, with a disposition addendum                                                               |
| [Code review](./CODE_REVIEW.md)                                                                    | Historical                       | Findings, dispositions, and remediation history                                                                                                  |
| [Phase 2 architectural audit](./PHASE2_ARCHITECTURAL_AUDIT.md)                                     | Historical                       | Ordering-phase architecture outcome                                                                                                              |
| [Mobile responsiveness audit](./MOBILE_RESPONSIVENESS_AUDIT.md)                                    | Historical with current addendum | Viewport findings, live responsive-shell addendum, and the authenticated browser recipe                                                          |
| [Test automation baseline](./testing/TEST_AUTOMATION_PHASE0_PRECHANGE.md)                          | Point-in-time audit              | Pre-change automation audit; re-run current tools, never overwrite the baseline                                                                  |
| [Test automation gap plan](./testing/TEST_AUTOMATION_GAP_PLAN.md)                                  | Historical                       | Original gap-closure plan, superseded by [Test automation status](./TEST_AUTOMATION_STATUS.md)                                                   |
| [Verification log — October 2026](./testing/VERIFICATION_LOG_2026-10.md)                           | Point-in-time audit              | Dated local verification evidence; not proof of production acceptance                                                                            |
| [VPS infrastructure audit report](../VPS_INFRASTRUCTURE_AUDIT_REPORT.md)                           | Point-in-time audit              | Host posture and remediation evidence observed 2026-08-26; re-verify live state before acting                                                    |
| [Manage Products security audit, 2026-10-13](../output/audits/manage-products-2026-10-13/AUDIT.md) | Point-in-time audit              | Findings and unapplied remediation candidates; not current release evidence                                                                      |
| [Manage Products media findings](../output/audits/manage-products-2026-10-13/media/FINDINGS.md)    | Point-in-time audit              | Media audit evidence for the same review                                                                                                         |
| [Text.lk sender-ID package](../output/textlk-sender-id-package/README.md)                          | Historical                       | Provider application evidence bundle. Not runtime configuration, contains no credentials, and does not prove sender-ID approval or live delivery |

## Boundaries — what each document does not cover

Each Current document below deliberately excludes the subject in the right-hand
column. Read the owner instead of assuming the topic is missing.

| Document                                                  | Does not cover — go here instead                                                                                                                                                                                                                                                                                  |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [API guide](./API.md)                                     | Business rules and state transitions ([Business lifecycles](./BUSINESS_LIFECYCLES.md)); the generated [`openapi.json`](./openapi.json) outranks this prose                                                                                                                                                        |
| [Project features](./PROJECT_FEATURES.md)                 | Retry/timeout guarantees ([Reliability](./RELIABILITY.md)); release steps ([Deployment](./DEPLOYMENT.md)); per-route contracts ([API guide](./API.md))                                                                                                                                                            |
| [Implementation checklist](./IMPLEMENTATION-CHECKLIST.md) | Gate, suite and coverage ownership ([Test automation status](./TEST_AUTOMATION_STATUS.md)); current product behavior ([Project features](./PROJECT_FEATURES.md) §22.4); per-task Group 1 and Group 2 registers ([Access control](./ACCESS_CONTROL.md), [Reporting & Sales Targets](./REPORTING_SALES_TARGETS.md)) |
| [Test automation status](./TEST_AUTOMATION_STATUS.md)     | Requirement wording and acceptance status ([Implementation checklist](./IMPLEMENTATION-CHECKLIST.md)); runtime invariants ([Reliability](./RELIABILITY.md)); workflow triggers ([GitHub CI/CD operations](./GITHUB_CI_CD_OPERATIONS.md))                                                                          |
| [Business lifecycles](./BUSINESS_LIFECYCLES.md)           | HTTP contracts and status codes ([API guide](./API.md)); category model internals ([Category hierarchy](./CATEGORY_HIERARCHY.md))                                                                                                                                                                                 |
| [Category hierarchy](./CATEGORY_HIERARCHY.md)             | Catalog write integrity and authorization ([Catalog robustness](./CATALOG_ROBUSTNESS.md)); the release procedure ([Deployment](./DEPLOYMENT.md))                                                                                                                                                                  |
| [Catalog robustness](./CATALOG_ROBUSTNESS.md)             | Commit, deploy, or release state — it records no release evidence; also not the category model ([Category hierarchy](./CATEGORY_HIERARCHY.md))                                                                                                                                                                    |
| [Buyer catalog analytics](./BUYER_CATALOG_ANALYTICS.md)   | Admin or Super Admin reporting surfaces ([Project features](./PROJECT_FEATURES.md) §10.3)                                                                                                                                                                                                                         |
| [Reliability contract](./RELIABILITY.md)                  | Step-by-step release and rollback ([Deployment](./DEPLOYMENT.md)); interactive triage ([Debugging guide](./DEBUGGING.md))                                                                                                                                                                                         |
| [Debugging guide](./DEBUGGING.md)                         | Retry policy and invariants ([Reliability](./RELIABILITY.md)); the log pipeline itself ([Maintainer log operations](./MAINTAINER_LOG_OPERATIONS.md))                                                                                                                                                              |
| [Deployment runbook](./DEPLOYMENT.md)                     | Production variable reference ([Production deployment](./PRODUCTION_DEPLOYMENT.md)); workflow triggers ([GitHub CI/CD operations](./GITHUB_CI_CD_OPERATIONS.md))                                                                                                                                                  |
| [Production deployment](./PRODUCTION_DEPLOYMENT.md)       | The release, verification, and rollback procedure ([Deployment](./DEPLOYMENT.md))                                                                                                                                                                                                                                 |
| [VPS infrastructure](./VPS-INFRASTRUCTURE.md)             | Production variables and the service/health matrix ([Production deployment](./PRODUCTION_DEPLOYMENT.md)); the release and rollback procedure ([Deployment](./DEPLOYMENT.md))                                                                                                                                      |
| [GitHub CI/CD operations](./GITHUB_CI_CD_OPERATIONS.md)   | Runner trust, images, and caches ([Self-hosted runners](./CI_CD_SELF_HOSTED_RUNNERS.md))                                                                                                                                                                                                                          |
| [AGENTS.md](../AGENTS.md)                                 | Architecture rationale ([Architecture understanding](./architecture/ARCHITECTURE_UNDERSTANDING.md)); per-route contracts ([API guide](./API.md))                                                                                                                                                                  |

## Consolidation rules

Keep one authoritative procedure per concern. Link to the owning page instead
of copying its commands or lists into another Markdown file.

| Subject                                               | Owner                                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------ |
| Full release, verification, preservation, rollback    | [Deployment runbook](./DEPLOYMENT.md)                                    |
| Workflow triggers, inventory, and gate ownership      | [GitHub CI/CD operations](./GITHUB_CI_CD_OPERATIONS.md)                  |
| Runner trust, images, labels, and caches              | [Self-hosted runners](./CI_CD_SELF_HOSTED_RUNNERS.md)                    |
| Production configuration and service/health matrix    | [Production deployment](./PRODUCTION_DEPLOYMENT.md)                      |
| Host topology, ports, filesystem, and preservation    | [VPS infrastructure](./VPS-INFRASTRUCTURE.md)                            |
| Daily health and log observation, escalation          | [Maintainer log operations](./MAINTAINER_LOG_OPERATIONS.md)              |
| Health-route semantics and request-to-provider triage | [Debugging guide](./DEBUGGING.md)                                        |
| Invariants, retry policy, failure matrix, guarantees  | [Reliability contract](./RELIABILITY.md)                                 |
| Route contracts and error envelope                    | [API guide](./API.md) over [`openapi.json`](./openapi.json)              |
| Mail and SMS template catalog and delivery ownership  | [Email templates](./EMAIL_TEMPLATES.md)                                  |
| Blocking gates, suites, and coverage policy           | [Test automation status](./TEST_AUTOMATION_STATUS.md)                    |
| Dated local verification waves                        | [Verification log — October 2026](./testing/VERIFICATION_LOG_2026-10.md) |
| Off-host cloud monitoring and the incident bridge     | [AWS monitoring](./AWS_MONITORING.md)                                    |
| Complete verbatim command reference                   | [AGENTS.md](../AGENTS.md)                                                |
| File-level code map                                   | [Project features](./PROJECT_FEATURES.md) §23–§24                        |

The Vector and Loki container list has one owner, `MAINTAINER_LOG_OPERATIONS.md`.
The 2026-08-30 audit found three copies drifting behind
`observability/vector/vector.toml`, so the gate now checks every document named
in `operationalLoggingDocuments` in `scripts/check-docs.mjs`. Do not add a fourth
copy.

## Change-impact map

When changing code or configuration, review every document in the right-hand
column in the same change.

| Code or config change                                | Documentation that must be reviewed                                                                                                                                                                                         |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FastAPI routes or schemas                            | `API.md`, generated OpenAPI, `PROJECT_FEATURES.md`, architecture evidence                                                                                                                                                   |
| Image-provider adapter or model registry             | `PROJECT_FEATURES.md` §22–§24, `BUSINESS_LIFECYCLES.md`, `PRODUCTION_DEPLOYMENT.md`, `API.md` and generated OpenAPI when response schemas change                                                                            |
| Better Auth or Hono routes or policy                 | `API.md`, `PROJECT_FEATURES.md`, `REGISTRATION_EDGE_CASES.md`, `EMAIL_TEMPLATES.md`, architecture evidence                                                                                                                  |
| Migration or database constraint                     | `PROJECT_FEATURES.md`, `DEPLOYMENT.md`, `RELIABILITY.md`, architecture model                                                                                                                                                |
| Migration safety metadata or the derived head        | `RELIABILITY.md` (release safety), `DEPLOYMENT.md`, `PROJECT_FEATURES.md`, the head stamp in this handbook                                                                                                                  |
| Buyer, Admin, or Super Admin UX                      | `PROJECT_FEATURES.md`, root README, and any relevant audit or operator guide                                                                                                                                                |
| Portal navigation, routing, or URL state             | `PROJECT_FEATURES.md` §22 and §24, architecture understanding §11, `TEST_AUTOMATION_STATUS.md`                                                                                                                              |
| Realtime SSE delivery or the notification listener   | `API.md`, `PROJECT_FEATURES.md`, `RELIABILITY.md`, `DEPLOYMENT.md`, frontend transport inventory                                                                                                                            |
| i18n dictionaries or the locale runtime              | `AGENTS.md`, `PROJECT_FEATURES.md` §12, both localization documents, `EDGE_CASE_ANALYSIS_AND_HANDLING.md`                                                                                                                   |
| Email or SMS template or provider                    | `EMAIL_TEMPLATES.md`, `API.md`, `PROJECT_FEATURES.md`, `RELIABILITY.md`, `DEPLOYMENT.md`                                                                                                                                    |
| Worker loop added, removed, renamed, or regrouped    | `backend/app/worker.py` loop map and `WORKER_GROUP` services, `scripts/documentation-facts.mjs`, `RELIABILITY.md`, architecture understanding, and every prose count in `README.md`, `AGENTS.md`, and the architecture docs |
| Worker retry, timeout, or shutdown behavior          | `RELIABILITY.md`, `DEBUGGING.md`, `PERFORMANCE.md`, `DEPLOYMENT.md`, architecture documents                                                                                                                                 |
| Compose, Nginx, tunnel, runner, or backup behavior   | `DEPLOYMENT.md`, `PRODUCTION_DEPLOYMENT.md`, `VPS-INFRASTRUCTURE.md`, `CI_CD_SELF_HOSTED_RUNNERS.md`, `MAINTAINER_LOG_OPERATIONS.md`                                                                                        |
| Vector or Loki container selection                   | `MAINTAINER_LOG_OPERATIONS.md` (owner), then every document in `operationalLoggingDocuments` in `scripts/check-docs.mjs`                                                                                                    |
| New, renamed, or removed GitHub workflow             | `GITHUB_CI_CD_OPERATIONS.md` inventory, `CI_CD_SELF_HOSTED_RUNNERS.md`, `TEST_AUTOMATION_STATUS.md`, `AGENTS.md`                                                                                                            |
| AWS monitoring or cloud credentials                  | `AWS_MONITORING.md`, `DEPLOYMENT.md`, `PRODUCTION_DEPLOYMENT.md`, `VPS-INFRASTRUCTURE.md`, CI/CD docs                                                                                                                       |
| Root or workspace script                             | `AGENTS.md` (command authority), root README scripts table, `TEST_AUTOMATION_STATUS.md`, affected-selector runbook                                                                                                          |
| Any tracked Markdown file added, renamed, or removed | This catalog, every inbound link, and `scripts/check-docs.mjs` when the file is gate-named                                                                                                                                  |

Authorization policy, security-session or staff lifecycle changes additionally
require [Access control](./ACCESS_CONTROL.md), `API.md`, `PORTAL_ACCESS.md`,
`PROJECT_FEATURES.md` §22/§24, reliability, deployment and architecture review.

## Validation

Run the documentation gates before committing documentation, or code that
changes documented behavior:

```bash
pnpm run check:docs
pnpm run format:check
pnpm run check:api-contract
```

`check:docs` validates every tracked Markdown file for a single top-level
title, relative links, catalog coverage, portable paths, and the current
migration head. It also derives facts from the checkout and fails when a
document contradicts them:

| Derived from                                                     | What the gate requires                                                                                   |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `backend/app/worker.py`                                          | Every supervised loop is named in the architecture understanding or the reliability contract             |
| `auth-service/src/templates.ts`                                  | Every stated mail-template count equals the catalog size, and the catalog matrix lists exactly its names |
| Root and workspace `package.json`                                | Every documented `pnpm run <name>` exists                                                                |
| `package.json` `packageManager`                                  | No bare npm command, except in a dated baseline or an explicit prohibition                               |
| `.github/workflows/`                                             | Every workflow file and `name:` value appears in the CI/CD operations owner                              |
| `scripts/migration_head.py`                                      | No revision other than the derived head is described as current                                          |
| `git ls-files -- "*.md"`                                         | No hard-coded tracked-Markdown count disagrees with the real count                                       |
| `docker-compose.prod.yml` and `observability/vector/vector.toml` | Every production worker container is centrally ingested and named in the debugging guide                 |

The derivations and matchers live in `scripts/documentation-facts.mjs` and are
tested by `scripts/check-docs.test.mjs` through `pnpm run test:docs-tooling`,
which `pnpm run check:agent` runs. When the gate reports a derived failure, fix
the document or the source. Do not weaken the assertion.

Route changes additionally require the OpenAPI export and the generated client:

```bash
PYTHONPATH=backend python3 scripts/export_openapi.py
pnpm run generate:api
```

Use `pnpm run test:ci` for the complete local release gate. Do not replace it
with test counts copied from an audit document.

## Writing rules

- **Current versus historical.** Describe implemented behavior as current, and
  label snapshots and production observations with a date and scope.
- **Counts.** Prose counts (loops, scripts, templates, workflows) drift first.
  Prefer naming the source file, or update every copy in the same change.
- **Headers.** Use `> **Last code audit:** YYYY-MM-DD` on current documents, and
  ``> **Backend migration head:** `<head>` `` on migration-owned documents.
  Historical documents keep their original `**Snapshot:**` header, because the
  date is the evidence.
- **Names.** New documents use `UPPER_SNAKE_CASE.md` (or kebab-case inside
  `architecture/`), contain no spaces, and are added to the catalog before
  merge. One tracked file still violates this: `VPS-INFRASTRUCTURE.md`, which
  uses a hyphen (`zoho-notebook-mcp.md` was already migrated). Clearing the
  violation means renaming the file, updating every inbound link and this
  catalog, and editing the gate-named path list in `scripts/check-docs.mjs` in
  the same change, because that script reads the path directly. Do not
  half-rename: a partial rename breaks the documentation gate.
- **Links.** Index links use the inline `](./path)` or `](../path)` form. The
  gate matches that exact substring, so reference-style links or
  percent-encoded spaces silently fail catalog coverage. Prefer stable symbols,
  routes, and paths over source line numbers.
- **Commands.** Write repository commands as `pnpm run <name>` and keep them
  executable from the directory stated immediately above them. The root
  manifest pins `packageManager`, so npm does not work here.
- **Secrets.** Use placeholders. Never paste provider tokens, passwords, private
  keys, OTP values, personal contact data, or production `.env` output.
- **Feature changes.** Update the status matrix and code navigation map in
  `PROJECT_FEATURES.md` in the same change.
- **Boundaries.** Preserve the separate `l4l` stack boundary in every
  production procedure.
