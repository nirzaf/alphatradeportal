# Documentation handbook

> **Status:** Current documentation map and maintenance contract  
> **Audience:** Engineers, reviewers, operators, incident responders, and coding agents  
> **Last code audit:** 2026-09-09
> **Backend migration head:** `048_catalog_staff_onboarding`

This directory explains the ALPHA TRADE CENTRE system as implemented. It is
not a second source of business logic: executable code, migrations, generated
OpenAPI, manifests, Compose configuration, and tests remain authoritative.
When documentation and executable evidence disagree, stop, verify the current
checkout, and correct the documentation in the same change.

## Start here

| Need                                     | Primary document                                                           | Authority |
| ---------------------------------------- | -------------------------------------------------------------------------- | --------- |
| Product and repository overview          | [Root README](../README.md)                                                | Current   |
| Coding-agent rules and command reference | [AGENTS.md](../AGENTS.md)                                                  | Current   |
| Feature status and code navigation       | [Project features](./PROJECT_FEATURES.md)                                  | Canonical |
| Buyer catalog UX and analytics           | [Buyer catalog analytics](./BUYER_CATALOG_ANALYTICS.md)                    | Current   |
| Buyer/order/inventory/invoice lifecycle  | [Business lifecycles](./BUSINESS_LIFECYCLES.md)                            | Canonical |
| Business API                             | [API guide](./API.md) and [`openapi.json`](./openapi.json)                 | Generated |
| Production release                       | [Deployment runbook](./DEPLOYMENT.md)                                      | Canonical |
| CI/CD triggers and gate ownership        | [GitHub CI/CD operations](./GITHUB_CI_CD_OPERATIONS.md)                    | Current   |
| Reliability guarantees                   | [Reliability contract](./RELIABILITY.md)                                   | Current   |
| Incident diagnosis                       | [Debugging guide](./DEBUGGING.md)                                          | Current   |
| Cross-portal support access              | [Portal access](./PORTAL_ACCESS.md)                                        | Current   |
| Test gates and coverage policy           | [Test automation status](./TEST_AUTOMATION_STATUS.md)                      | Current   |
| Architecture                             | [Architecture understanding](./architecture/architecture-understanding.md) | Current   |

### Authority vocabulary

The Authority and Classification columns use one closed set of values, so a
reader and the documentation gate agree on what a document is:

| Value                              | Meaning                                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `Current`                          | Describes the present checkout and must be updated when the behavior it describes changes.              |
| `Current procedure`                | Describes how to refresh or operate something, rather than what the system is.                          |
| `Canonical`                        | The single normative source for its subject; other documents link here instead of restating it.         |
| `Generated`                        | Produced from source; regenerate rather than edit. `openapi.json` is the route authority over `API.md`. |
| `Historical`                       | Dated evidence. Addenda and link repairs only; never rewrite a dated result to look current.            |
| `Historical with current addendum` | Dated evidence carrying a prominent correction block that prevents unsafe current use.                  |
| `Point-in-time audit`              | Dated audit pinned to a named commit SHA; the SHA is part of the evidence and must not change.          |

## Source-of-truth order

Use this order when resolving conflicting claims:

1. Database migrations and constraints in `backend/app/migrations/versions/`.
2. Runtime code and route composition in `backend/app/`, `auth-service/src/`,
   the three frontend `src/` trees, and `packages/shared/src/`.
3. Generated contracts: `docs/openapi.json` and
   `packages/shared/src/api/generated.ts`.
4. Manifests, workflows, Compose files, Nginx configuration, and executable
   scripts.
5. Automated tests that exercise the exact behavior being described.
6. Current-state documents in the tables below.
7. Historical audits and snapshots, which explain past decisions but are not
   release authority.

Production observations prove only the inspected release and time. Never use a
historical screenshot, test count, deployed SHA, provider result, or migration
state as proof of the current checkout.

## Current-state documents

| Document                                                                    | Purpose                                                                                | Update when                                                                                                                                |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| [API](./API.md)                                                             | Human-readable business and auth endpoint guide                                        | Routes, auth requirements, status/error contracts, pagination, or generated OpenAPI change                                                 |
| [Business lifecycles](./BUSINESS_LIFECYCLES.md)                             | Actor/state transition tables and side-effect invariants                               | Account, order, inventory, invoice, catalog, communication, or security lifecycle changes                                                  |
| [Project features](./PROJECT_FEATURES.md)                                   | Product contract, status matrix, and feature-to-file map                               | Any user-visible feature or ownership path changes                                                                                         |
| [Deployment](./DEPLOYMENT.md)                                               | Full tunnel-aware production release, verification, and rollback procedure             | Workflow, Compose, host, secrets, migration, health, backup, or rollback behavior changes                                                  |
| [Production deployment](./PRODUCTION_DEPLOYMENT.md)                         | Compact production configuration reference                                             | Production variables, providers, database profile, or certificate strategy changes                                                         |
| [Self-hosted runners](./CI_CD_SELF_HOSTED_RUNNERS.md)                       | Runner trust boundaries and setup                                                      | Runner images, labels, mounts, credentials, or workflow behavior changes                                                                   |
| [GitHub CI/CD operations](./GITHUB_CI_CD_OPERATIONS.md)                     | Active GitHub self-hosted release operations                                           | CI/CD trigger or recovery process changes                                                                                                  |
| [VPS infrastructure](./VPS-INFRASTRUCTURE.md)                               | Host topology, ports, projects, and preservation boundaries                            | VPS services, ports, tunnel, storage, or security posture changes                                                                          |
| [Maintainer log operations](./MAINTAINER_LOG_OPERATIONS.md)                 | Daily health/log observation and escalation loop                                       | Logging, Loki, diagnostics, or maintenance procedures change                                                                               |
| [Debugging](./DEBUGGING.md)                                                 | Safe request-to-provider troubleshooting workflow                                      | Error contracts, diagnostics, health checks, or service boundaries change                                                                  |
| [Portal access](./PORTAL_ACCESS.md)                                         | Super Admin cross-portal access and authenticated browser-debugging procedure          | Portal roles, cross-portal links, session/elevation policy, or agent access procedure changes                                              |
| [Reliability](./RELIABILITY.md)                                             | Invariants, failure matrix, retry policy, and residual risks                           | Transactions, timeouts, retries, shutdown, constraints, or recovery behavior changes                                                       |
| [Performance](./PERFORMANCE.md)                                             | Database, worker, API, frontend, caching, and measurement contract                     | Query shape, pool budget, worker composition, cache policy, assets, or bundle budgets change                                               |
| [Performance implementation matrix](./PERFORMANCE_IMPLEMENTATION_MATRIX.md) | Requirement-by-requirement implementation and evidence ledger                          | Any performance-remediation phase changes state or gains new proof                                                                         |
| [AI-agent modernization](./AI_AGENT_MODERNIZATION.md)                       | Phase-gated modernization audit, tooling decisions, and release evidence               | Any modernization phase, agent gate, client migration, or tooling decision changes state                                                   |
| [Email templates](./EMAIL_TEMPLATES.md)                                     | Message catalog and delivery ownership                                                 | Template keys, fields, subjects, channels, or provider routing change                                                                      |
| [AWS monitoring](./AWS_MONITORING.md)                                       | Optional off-host CloudWatch/SNS checks plus the sanitized GitHub incident bridge      | AWS monitoring resources, incident App/SSM/workflow contracts, Vector cloud sink, Lambda, Scheduler, or cloud credential procedure changes |
| [Pull request template](../.github/pull_request_template.md)                | Required change, verification, and release-safety evidence fields                      | Review governance or release-evidence requirements change                                                                                  |
| [Buyer catalog analytics](./BUYER_CATALOG_ANALYTICS.md)                     | Privacy-safe catalog event ingestion, retention, and aggregate Grafana reporting       | Analytics route, migration, worker, dashboard, or Grafana reader changes                                                                   |
| [Portal feedback](./PORTAL_FEEDBACK.md)                                     | Authenticated Buyer/Admin feedback, transactional notification, and Super Admin review | Feedback routes, model, outbox template, filters, or review workflow changes                                                               |
| [Zoho Notebook project context](./zoho-notebook-mcp.md)                     | Connected project-note retrieval guidance                                              | Zoho Notebook context access or project-note workflow changes                                                                              |
| [Registration edge cases](./REGISTRATION_EDGE_CASES.md)                     | Buyer identity and duplicate-account guarantees                                        | Registration, normalization, OTP, onboarding, or profile linking changes                                                                   |
| [Sinhala/Tamil glossary](./localization/SINHALA_TAMIL_GLOSSARY.md)          | Approved Sinhala and Tamil terminology                                                 | Translation keys, terminology, or critical wording changes                                                                                 |
| [Translation UAT checklist](./localization/TRANSLATION_UAT_CHECKLIST.md)    | Manual localization acceptance journey                                                 | Buyer/Admin localization or locale propagation changes                                                                                     |
| [Edge-case handling](./EDGE_CASE_ANALYSIS_AND_HANDLING.md)                  | Cross-domain resilience behavior                                                       | Ordering, inventory, uploads, messaging, or concurrency semantics change                                                                   |
| [Test automation status](./TEST_AUTOMATION_STATUS.md)                       | Current blocking gates, coverage policy, and quarantine handling                       | Test workflows, thresholds, E2E suites, or release-gate behavior changes                                                                   |

## Architecture documents

| Document                                                                                                | Classification                   | Purpose                                                                         |
| ------------------------------------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------- |
| [Architecture understanding](./architecture/architecture-understanding.md)                              | Current                          | System context, containers, modules, flows, data topology, and model confidence |
| [System model evidence](./architecture/system-model.evidence.md)                                        | Current                          | Claim-to-source evidence index                                                  |
| [Living architecture checks](./architecture/living-architecture-checks.md)                              | Current                          | Repeatable model and staleness checks                                           |
| [Frontend API transport inventory](./architecture/frontend-api-transport-inventory.md)                  | Current                          | Endpoint response ownership, generated mappings, and OpenAPI gaps               |
| [Regeneration summary](./architecture/regeneration-summary.md)                                          | Current procedure                | How and when to refresh architecture artifacts                                  |
| [Architecture health report](./architecture/architecture-health-report.md)                              | Historical with current addendum | Original model-quality review and subsequent corrections                        |
| [Modular-monolith final report](./architecture/modular-monolith-final-report.md)                        | Historical with current addendum | Refactor rationale, final boundaries, and enforcement evidence                  |
| [Exported architecture understanding](../outputs/architecture/alphatrade-architecture-understanding.md) | Historical                       | Generated comprehensive architecture overview snapshot                          |
| [Exported architecture evidence index](../outputs/architecture/alphatrade-evidence-index.md)            | Historical                       | Generated architectural claim-to-source evidence index snapshot                 |

## Review and historical records

These documents preserve the scope and evidence of a specific audit. Their
dated test results and scores are historical; use the current commands below
for release decisions.

| Document                                                                  | Classification                   | Purpose                                                                                                       |
| ------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| [Ponytail over-engineering audit](./PONYTAIL_AUDIT.md)                    | Point-in-time audit              | Ranked complexity and bloat cuts for the 2026-08-30 snapshot, plus a dated disposition addendum               |
| [Code review](./CODE_REVIEW.md)                                           | Historical                       | Findings, dispositions, and remediation history                                                               |
| [Phase 2 architectural audit](./PHASE2_ARCHITECTURAL_AUDIT.md)            | Historical                       | Ordering-phase architecture outcome                                                                           |
| [Mobile responsiveness audit](./MOBILE_RESPONSIVENESS_AUDIT.md)           | Historical with current addendum | Viewport findings, the live responsive-shell contract addendum, and the reusable authenticated browser recipe |
| [Test automation baseline](./testing/TEST_AUTOMATION_PHASE0_PRECHANGE.md) | Point-in-time audit              | Pre-change automation audit; re-run current tools, never overwrite the dated baseline                         |
| [Test automation gap plan](./testing/TEST_AUTOMATION_GAP_PLAN.md)         | Historical                       | Original gap-closure plan; superseded by [Test automation status](./TEST_AUTOMATION_STATUS.md)                |
| [VPS infrastructure audit report](../VPS Infrastructure Audit Report.md)  | Point-in-time audit              | Point-in-time host posture and remediation evidence; re-verify live state before acting                       |

## Provider submission artifacts

The [Text.lk sender-ID package README](../output/textlk-sender-id-package/README.md)
describes a provider application evidence bundle. It is not runtime
configuration, does not contain credentials, and does not prove sender-ID
approval or live delivery.

## Consolidation boundaries

Keep one authoritative procedure per concern. [Deployment](./DEPLOYMENT.md) is
the only full production release, verification, and rollback procedure;
[Production configuration](./PRODUCTION_DEPLOYMENT.md) records configuration
and manual recovery references; [GitHub CI/CD operations](./GITHUB_CI_CD_OPERATIONS.md)
describes workflow triggers, the workflow inventory, and gate ownership; and
[self-hosted runners](./CI_CD_SELF_HOSTED_RUNNERS.md) describes runner trust and
setup. The same rule applies to the remaining recurring subjects:

| Subject                                               | Owner                                                                 |
| ----------------------------------------------------- | --------------------------------------------------------------------- |
| Full release, verification, preservation, rollback    | [Deployment](./DEPLOYMENT.md)                                         |
| Workflow triggers, inventory, and gate ownership      | [GitHub CI/CD operations](./GITHUB_CI_CD_OPERATIONS.md)               |
| Runner trust, images, labels, and caches              | [Self-hosted runners](./CI_CD_SELF_HOSTED_RUNNERS.md)                 |
| Production configuration and service/health matrix    | [Production deployment](./PRODUCTION_DEPLOYMENT.md)                   |
| Host topology, ports, filesystem, and preservation    | [VPS infrastructure](./VPS-INFRASTRUCTURE.md)                         |
| Daily health/log observation and escalation           | [Maintainer log operations](./MAINTAINER_LOG_OPERATIONS.md)           |
| Health-route semantics and request-to-provider triage | [Debugging](./DEBUGGING.md)                                           |
| Invariants, retry policy, failure matrix, guarantees  | [Reliability](./RELIABILITY.md)                                       |
| Route contracts and error envelope                    | [API guide](./API.md) over generated [`openapi.json`](./openapi.json) |
| Mail template catalog and delivery ownership          | [Email templates](./EMAIL_TEMPLATES.md)                               |
| Blocking gates, suites, and coverage policy           | [Test automation status](./TEST_AUTOMATION_STATUS.md)                 |
| Off-host cloud monitoring and the incident bridge     | [AWS monitoring](./AWS_MONITORING.md)                                 |
| Complete verbatim command reference                   | [AGENTS.md](../AGENTS.md)                                             |
| File-level code map                                   | [Project features](./PROJECT_FEATURES.md) §23–§24                     |

Link to the owning page instead of copying its commands or lists into another
Markdown file. A copy is how the 2026-08-30 audit drift happened: three
documents carried the same Vector container list and all three had fallen
behind `observability/vector/vector.toml`.

## Change-impact map

| Code/config change                                 | Documentation that must be reviewed                                                                              |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| FastAPI routes or schemas                          | `API.md`, generated OpenAPI, `PROJECT_FEATURES.md`, architecture evidence                                        |
| Better Auth/Hono routes or policy                  | `API.md`, `PROJECT_FEATURES.md`, registration docs, email templates, architecture evidence                       |
| Migration or database constraint                   | `PROJECT_FEATURES.md`, deployment docs, reliability contract, architecture model                                 |
| Migration safety metadata or the derived head      | `RELIABILITY.md` §Release safety, deployment docs, `PROJECT_FEATURES.md`, this handbook's head stamp             |
| Buyer/Admin/Super Admin UX                         | `PROJECT_FEATURES.md`, root README, relevant audit or operator guide                                             |
| Portal navigation, routing, or URL state           | `PROJECT_FEATURES.md` §22/§24, architecture understanding §11, `TEST_AUTOMATION_STATUS.md`                       |
| Realtime/SSE delivery or the notification listener | `API.md`, `PROJECT_FEATURES.md`, `RELIABILITY.md`, deployment docs, transport inventory                          |
| i18n dictionaries or the locale runtime split      | `AGENTS.md`, `PROJECT_FEATURES.md` §12, both localization docs, `EDGE_CASE_ANALYSIS_AND_HANDLING.md`             |
| Email/SMS template or provider                     | `EMAIL_TEMPLATES.md`, API/feature docs, reliability and deployment docs                                          |
| Worker loop, group, retry, timeout, or shutdown    | `RELIABILITY.md`, `DEBUGGING.md`, `PERFORMANCE.md`, deployment and architecture docs                             |
| Compose, Nginx, tunnel, runner, or backup behavior | Deployment, production, VPS, runner, CI/CD, and maintenance docs                                                 |
| Vector/Loki container selection                    | `MAINTAINER_LOG_OPERATIONS.md` (owner), then all seven operational logging documents                             |
| New, renamed, or removed GitHub workflow           | `GITHUB_CI_CD_OPERATIONS.md` inventory, `CI_CD_SELF_HOSTED_RUNNERS.md`, `TEST_AUTOMATION_STATUS.md`, `AGENTS.md` |
| AWS monitoring or cloud credentials                | `AWS_MONITORING.md`, deployment, production, VPS, and CI/CD docs                                                 |
| Root or workspace script                           | `AGENTS.md` (command authority), root README, `TEST_AUTOMATION_STATUS.md`, affected runbook                      |

## Validation

Run the documentation gate before committing documentation or code that
changes documented behavior:

```bash
pnpm run check:docs
pnpm run check:api-contract
```

`check:docs` validates every tracked Markdown file, its single top-level title,
relative links, index coverage, portable paths, and current migration-head
references. It also derives facts from the checkout and fails when a document
contradicts them, so the documentation cannot silently fall behind the code:

| Derived from                                                   | What the gate requires                                                                                   |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `backend/app/worker.py`                                        | Every supervised loop is named in the architecture model or the reliability contract                     |
| `auth-service/src/templates.ts`                                | Every stated mail-template count equals the catalog size, and the catalog matrix lists exactly its names |
| Root and workspace `package.json`                              | Every documented `pnpm run <name>` exists                                                                |
| `package.json` `packageManager`                                | No bare npm command, except in a dated baseline or an explicit prohibition                               |
| `.github/workflows/`                                           | Every workflow file and `name:` value appears in the CI/CD operations owner                              |
| `scripts/migration_head.py`                                    | No revision other than the derived head is described as current                                          |
| `git ls-files -- "*.md"`                                       | No hard-coded tracked-Markdown count disagrees with the real count                                       |
| `docker-compose.prod.yml` + `observability/vector/vector.toml` | Every production worker container is centrally ingested and named in the debugging guide                 |

The derivations and matchers live in `scripts/documentation-facts.mjs` and are
exercised by `scripts/check-docs.test.mjs` through `pnpm run test:docs-tooling`,
which `pnpm run check:agent` runs. When the gate reports a derived failure, fix
the documentation or the source — do not weaken the assertion.

`check:api-contract` regenerates the shared TypeScript client from
the checked-in OpenAPI contract and fails on drift. Route changes additionally
require:

```bash
PYTHONPATH=backend python3 scripts/export_openapi.py
pnpm run generate:api
```

Use `pnpm run test:ci` for the complete local release gate. Do not replace that
gate with stale test counts recorded in an audit document.

## Documentation writing rules

- Describe observed or implemented behavior, not planned behavior, as current.
- Label historical snapshots and production observations with a date and scope.
- Prefer stable symbols, routes, and paths over brittle source line numbers.
- Keep commands executable from the directory stated immediately above them.
- Write every repository command as `pnpm run <name>`. The root manifest pins
  `packageManager`, so invoking these scripts through npm does not work here;
  the only acceptable npm mention is an explicit prohibition, which the gate
  recognizes by its wording.
- Header metadata uses exactly two keys: `**Last code audit:** <YYYY-MM-DD>` and,
  where the document is migration-head owned,
  ``**Backend migration head:** `<head>` ``. Historical documents keep their
  original `**Snapshot:**` header instead, because the date is the evidence.
- Index links in this file must stay in the inline `](./path)` or `](../path)`
  form. The documentation gate matches that exact substring, so reference-style
  links or percent-encoded spaces silently fail index coverage for every file.
- Use placeholders for secrets and never paste provider tokens, passwords,
  private keys, OTP values, personal contact data, or production `.env` output.
- Link to the owning document instead of duplicating long operational steps.
- Update the feature status matrix and code navigation map with every feature.
- Preserve the separate `l4l` stack boundary in every production procedure.

## Agent skill references

These files describe reusable agent tooling and example documentation templates.
They do not define application behavior or release evidence.

- [.claude/skills/team-wiki-codebase/README.md](../.claude/skills/team-wiki-codebase/README.md)
- [.claude/skills/team-wiki-codebase/SKILL.md](../.claude/skills/team-wiki-codebase/SKILL.md)
- [.claude/skills/team-wiki-codebase/references/agents/graph-rag-agent.md](../.claude/skills/team-wiki-codebase/references/agents/graph-rag-agent.md)
- [.claude/skills/team-wiki-codebase/references/agents/kb-doc-generator.md](../.claude/skills/team-wiki-codebase/references/agents/kb-doc-generator.md)
- [.claude/skills/team-wiki-codebase/references/methodology/phase0-collection.md](../.claude/skills/team-wiki-codebase/references/methodology/phase0-collection.md)
- [.claude/skills/team-wiki-codebase/references/methodology/phase1-reverse-engineering.md](../.claude/skills/team-wiki-codebase/references/methodology/phase1-reverse-engineering.md)
- [.claude/skills/team-wiki-codebase/references/methodology/phase2-document-types.md](../.claude/skills/team-wiki-codebase/references/methodology/phase2-document-types.md)
- [.claude/skills/team-wiki-codebase/references/methodology/phase3-ai-enhancement.md](../.claude/skills/team-wiki-codebase/references/methodology/phase3-ai-enhancement.md)
- [.claude/skills/team-wiki-codebase/references/methodology/phase4-quality.md](../.claude/skills/team-wiki-codebase/references/methodology/phase4-quality.md)
- [.claude/skills/team-wiki-codebase/references/templates/project-overview.md](../.claude/skills/team-wiki-codebase/references/templates/project-overview.md)
- [.codex/skills/team-wiki-codebase/README.md](../.codex/skills/team-wiki-codebase/README.md)
- [.codex/skills/team-wiki-codebase/SKILL.md](../.codex/skills/team-wiki-codebase/SKILL.md)
- [.codex/skills/team-wiki-codebase/references/agents/graph-rag-agent.md](../.codex/skills/team-wiki-codebase/references/agents/graph-rag-agent.md)
- [.codex/skills/team-wiki-codebase/references/agents/kb-doc-generator.md](../.codex/skills/team-wiki-codebase/references/agents/kb-doc-generator.md)
- [.codex/skills/team-wiki-codebase/references/methodology/phase0-collection.md](../.codex/skills/team-wiki-codebase/references/methodology/phase0-collection.md)
- [.codex/skills/team-wiki-codebase/references/methodology/phase1-reverse-engineering.md](../.codex/skills/team-wiki-codebase/references/methodology/phase1-reverse-engineering.md)
- [.codex/skills/team-wiki-codebase/references/methodology/phase2-document-types.md](../.codex/skills/team-wiki-codebase/references/methodology/phase2-document-types.md)
- [.codex/skills/team-wiki-codebase/references/methodology/phase3-ai-enhancement.md](../.codex/skills/team-wiki-codebase/references/methodology/phase3-ai-enhancement.md)
- [.codex/skills/team-wiki-codebase/references/methodology/phase4-quality.md](../.codex/skills/team-wiki-codebase/references/methodology/phase4-quality.md)
- [.codex/skills/team-wiki-codebase/references/templates/project-overview.md](../.codex/skills/team-wiki-codebase/references/templates/project-overview.md)
- [.cursor/skills/team-wiki-codebase/README.md](../.cursor/skills/team-wiki-codebase/README.md)
- [.cursor/skills/team-wiki-codebase/SKILL.md](../.cursor/skills/team-wiki-codebase/SKILL.md)
- [.cursor/skills/team-wiki-codebase/references/agents/graph-rag-agent.md](../.cursor/skills/team-wiki-codebase/references/agents/graph-rag-agent.md)
- [.cursor/skills/team-wiki-codebase/references/agents/kb-doc-generator.md](../.cursor/skills/team-wiki-codebase/references/agents/kb-doc-generator.md)
- [.cursor/skills/team-wiki-codebase/references/methodology/phase0-collection.md](../.cursor/skills/team-wiki-codebase/references/methodology/phase0-collection.md)
- [.cursor/skills/team-wiki-codebase/references/methodology/phase1-reverse-engineering.md](../.cursor/skills/team-wiki-codebase/references/methodology/phase1-reverse-engineering.md)
- [.cursor/skills/team-wiki-codebase/references/methodology/phase2-document-types.md](../.cursor/skills/team-wiki-codebase/references/methodology/phase2-document-types.md)
- [.cursor/skills/team-wiki-codebase/references/methodology/phase3-ai-enhancement.md](../.cursor/skills/team-wiki-codebase/references/methodology/phase3-ai-enhancement.md)
- [.cursor/skills/team-wiki-codebase/references/methodology/phase4-quality.md](../.cursor/skills/team-wiki-codebase/references/methodology/phase4-quality.md)
- [.cursor/skills/team-wiki-codebase/references/templates/project-overview.md](../.cursor/skills/team-wiki-codebase/references/templates/project-overview.md)

## Agent rules

Repository governance and collaboration instructions for the supported agent tools.
TeamAI regenerates these four files with host-local repository paths and Setext
headings. They remain indexed and link-checked; the documentation gate accepts
Setext headings and permits host paths only in these exact rule files. Prettier
leaves their generated formatting intact. Application documentation and AGENTS.md
retain the portable-path and formatting requirements:

- [.claude/rules/agent-collaboration.md](../.claude/rules/agent-collaboration.md)
- [.claude/rules/repository-governance.md](../.claude/rules/repository-governance.md)
- [.codex/rules/agent-collaboration.md](../.codex/rules/agent-collaboration.md)
- [.codex/rules/repository-governance.md](../.codex/rules/repository-governance.md)
