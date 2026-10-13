Repository Governance
=====================

Scope
-----

- This repository is `/Users/qts/Repos/alphatradeportal`.
- TeamAI is configured for `codex`, `claude`, and `cursor`.

Working rules
-------------

- Keep fixes scoped to user-requested files and avoid unrelated cleanup.
- Preserve unrelated working-tree changes unless explicitly asked to revert.
- Prefer readable, minimal diffs.
- Do not expose secrets or credentials in commits, logs, or shared notes.
- Prefer verification through the project’s normal CI/review flow before claiming production readiness.
- Document assumptions when behavior or environment-dependent details are uncertain.

Deployment safety
----------------

- For release/deployment status, report evidence in sequence:
  1. Git SHA
  2. Release gate result
  3. Deployment workflow result
  4. Runtime readiness/route checks
- Treat high-risk migration blocks as process decisions requiring explicit recovery approval.
