Backend catalog audit at b05a35501e9767f03ff3fbb4553866548aded34a
No application source files were modified. Patches are review artifacts.

Apply candidates in numerical order. Each patch passes git apply --check against the current checkout; all five together apply to a disposable copy and compile.
01 makes image gallery mutations advance the product editor version even if the lead image URL remains unchanged.
02 persists description in bulk create/update and legacy create.
03 rejects explicitly supplied null for required Product/Category DB fields while preserving omitted values and legitimate nullable fields. This follows the existing feedback validator idiom. API schemas still express optional fields as nullable; a schema-only refinement can use SkipJsonSchema[None] with regenerated OpenAPI/client types if exact nullability is required.
04 takes category locks before product locks for bulk/restore, and refreshes PUT under a product lock. Do not fix PUT by locking product before category: that reproduces the restore deadlock.
05 introduces a case-insensitive category unique index, fails closed on existing collisions, maps only known category-name unique violations to409. Migration number049 is provisional; rebase onto the current head before implementation. Update current-head docs and project feature docs, run docs/API gates, and use the declared recovery-controlled migration process before release. It intentionally does not auto-merge duplicate categories.

Reproduction: PYTHONPATH=backend python3 reproduce_backend_invariants.py
Requires local trust-auth PostgreSQL at127.0.0.1:5433 and qts role. Creates a PID-scoped temporary schema in postgres and always drops it; never touches existing schema data. It invokes real repository route functions with real AsyncSessions and models; audit logging is replaced with a no-op for scratch actor records. It is not an HTTP/RBAC test and not production evidence.
reproduction-results.jsonl records baseline behavior, including SQLSTATE40P01 deadlock (victim varies) and23505 SKU uniqueness rollback.

Proposed-patch validation uses disposable source copies at/tmp/alphatrade-audit-candidate and real PostgreSQL: validate_proposed_patches.py. patch-validation-results.jsonl records seven passing scenarios: gallery stale409, required-null validation, description persistence, concurrent category uniqueness201/409, bulk category rename/deactivation consistency, restore/rename success, PUT stock guard409.
The functional unique index SQL was tested; the full Alembic migration upgrade/downgrade and release gates were not run on proposed patches.

Open follow-up: named-constraint23505 mapping for concurrent new SKUs in bulk or replacement; DB already prevents duplicates. Bulk same-target-category race is serialized by patch04, but different target categories can still race on one new SKU, so patch04 is not a complete SKU error-mapping fix.

Optimistic locking contract: missing/null expected_updated_at is currently accepted by design/schema. Row locking protects overlapping writes during a request but cannot detect a stale editor without a supplied version. PUT and bulk carry no expected version. Enforcing mandatory versions across those endpoints is a compatibility change requiring coordinated client/schema updates; it is distinct from fixed gallery-version loss even when the client supplies the version.
