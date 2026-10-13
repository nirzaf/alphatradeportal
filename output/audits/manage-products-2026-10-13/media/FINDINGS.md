# Manage Products uploads, media, and workers audit

Audited HEAD `b05a35501e9767f03ff3fbb4553866548aded34a`. Read-only application review; no production writes/provider calls. All probes used scratch files, mocked storage or a temporary loopback server, and uniquely named local test PostgreSQL schemas that were removed after use.

## Confirmed findings

### High: DNS validation is not bound to the HTTP connection (SSRF)

- `backend/app/platform/storage/image_processing.py:196-207` resolves and validates a hostname, then `:280-303` asks a normal HTTPX client to fetch the original URL. `:339-349` calls these steps separately. The HTTP connection resolves again; validated addresses are never used to establish it.
- Reproduction: submit an attacker-controlled HTTP image URL through the catalog image fields. Have first DNS answer be a public IP and second be loopback/private. The automatic variants worker or explicitly queued enhancement performs the private-network GET. Authentication to catalog management is required; provider generation is not required for responsive variants.
- Actual local dynamic result: `dns_lookups=2`, `loopback_requests=1`, accepted PNG `returned_bytes=758`. The first answer was public, the second was `127.0.0.1`. A temporary loopback server received the request using real HTTPX; only DNS resolution and CPU dispatch were replaced.
- Impact: Catalog Staff/Admin can cause server-side GETs into the worker's private network. Non-image responses are rejected after the request; internal image responses can be published as derivatives. No production exploitation was attempted or inferred.
- Minimal containment: `03-deny-external-image-fetches-in-production.patch` rejects external sources in production while preserving configured RustFS URLs using the S3 path. Adds a terminal enhancement error code. This intentionally prevents remote-URL enhancement/variant generation in production; existing external images can still render in browsers. Validate new product URLs/import legacy external images into owned storage and avoid endless variant retry for this terminal code before adopting the policy broadly.
- Full external-source support requires a transport that validates the actual connect target: pin an allowed IP through connection establishment while preserving the original Host, TLS SNI and certificate hostname; verify every A/AAAA candidate; never follow redirects; restrict ports; disable environment proxies unless using an explicitly trusted egress proxy; retain existing byte and deadline limits. A second DNS pre-check or only setting a Host header on an IP URL does not fix this.
- Regression: deterministic rebinding resolver with real HTTP client must make zero private requests; public pinned HTTPS must still verify the original certificate name; redirects/private A or AAAA targets, proxy-env bypass, disallowed ports, and oversized bodies must fail.

### High: release races a successful staged-upload claim and deletes the attached image

- `backend/app/modules/catalog/uploads.py:143-168` selects pending records without locking and deletes object storage before deleting the DB record. `claim_uploads` at `:75-81` does take a row lock, but release's SELECT can still read the committed pending version while a claimant is in flight.
- Reproduction: release reads pending upload and pauses before storage delete; create/update claims and commits it; release resumes, deletes the object and then the now-claimed lifecycle row. Same-user overlapping save/cancel/release requests suffice.
- Actual separate-session PostgreSQL result: claim committed `status=claimed`; attached URL count `1`; release count `1`; object no longer exists; staged rows `0`. Storage deletion was mocked; all DB behavior was real.
- Impact: an apparently successful product save references a deleted original; generated images may subsequently fail. This is data loss, not only a harmless HTTP conflict.
- Fix: `01-lock-staged-release.patch` orders and locks pending lifecycle rows before object deletion, using the same lock boundary as claim. The proposed patch was tested against real PostgreSQL: claimant blocked while release owned the row, then lost with HTTP422 after release committed. A claim-first ordering should make release observe no pending row.
- Regression: two sessions + barrier both orderings; verify exactly one lifecycle wins and no successfully claimed object is deleted. Avoid SQLite for this test because it does not implement PostgreSQL FOR UPDATE semantics.

### Medium: raw staged URLs bypass lifecycle ownership/claiming and get deleted by TTL

- `backend/app/modules/catalog/products_router.py:838-845` combines arbitrary image URLs and claimed URLs; `backend/app/modules/catalog/service.py:48-57` only strips/de-duplicates; `:129-142` persists the ProductImage. `backend/app/modules/catalog/uploads.py:194-224` then deletes any expired pending upload without checking live ProductImage references.
- Reproduction: submit `image_urls=["<configured RustFS origin>/products/staged/<another actor>/<known upload id>.png"]`, `staged_upload_ids=[]`. The ID-claim endpoint correctly filters actor, but this path creates the image directly. It also happens to one's own URL when using the legacy URL fields. After expiry, cleanup removes the object while the product references it.
- Dynamic result: a ProductImage was created from the raw staged URL; expiry cleanup deleted its object while the row remained referenced. No claim was required. This is a lifecycle bypass/data-integrity issue, not a claim that public product images are confidential.
- Fix: for new/replaced raw staged URLs, resolve the staged lifecycle record under FOR UPDATE and require `status=claimed` and `product_id` equal to the current product after the route's normal actor-owned `claim_uploads`. Keep retained current-product URLs compatible. Reject orphan/mismatched pending staged URLs with `INVALID_PRODUCT_UPLOAD`; Media Gallery uses its own managed namespace. Add a live-reference safety check to staged release/TTL paths as defense in depth, and reconcile any already-attached pending records. Centralize this in sync_product_images so create/patch/replace/bulk cannot diverge. Generic image URLs remain useful for existing external/Media Gallery assets, so a blanket HTTP-URL ban in CRUD would be unnecessarily broad.
- Regression: owner A's pending raw URL cannot be attached by B or A without the staged claim ID; valid actor-owned IDs attach; retained current images work; expiry never removes a live image.

### Medium: object storage can succeed without a durable staging record

- `backend/app/modules/catalog/uploads_router.py:133-165` writes S3 before durable registration; the single-upload commit exception at `:195-216` only rolls back. TTL cleanup can find DB records, not unregistered keys.
- Reproduction: S3 PUT succeeds, flush succeeds, initial commit fails (or process dies between PUT and DB durability). The storage object remains but no staged row can be discovered by TTL cleanup. A failed compensating delete after a flush error has the same permanent orphan effect.
- Dynamic forced-commit result: stored object count `1`, deleted count `0`, durable staged rows `0` (test double for commit boundary, actual upload function).
- Fix: `02-register-staging-before-storage.patch` commits the lifecycle intent before S3 PUT. A failed DB commit now creates no S3 object; ambiguous storage failures or process death leave a known pending key for TTL cleanup. This changes staging to one durable commit per object, consistent with the existing Media Gallery intent-before-storage pattern. It must remain limited to staging endpoints, not be reused inside business CRUD transactions.
- Candidate check: forced commit produced `stored_objects=0`; candidate code compiled. Existing tests expecting storage deletion on flush failure must instead assert that storage was never touched. Add initial commit failure, ambiguous PUT failure, cancellation after PUT, and partial multi-upload compensation cases using a durable test store.

### Medium: crashed enhancement uploads remain reserved forever

- `backend/app/modules/catalog/image_enhancement.py:1405-1410` durably reserves a derived key, then uploads before finalize. `backend/app/modules/catalog/image_variants.py:215-234` only claims pending/stale-processing cleanup rows, never reserved. Normal exceptions can requeue, but SIGKILL/process death cannot execute the handler.
- Reproduction: stop worker after S3 PUT and before finalize changes the cleanup row to attached. Lease recovery can fail the uncertain provider attempt, but never revisits that reserved key.
- Actual PostgreSQL result: a two-day-old reserved derived key was not selected; `cleaned=0`, status remained `reserved`. Source search found no reserved-recovery transition elsewhere.
- Impact: permanent unreferenced storage accumulation after worker/API crashes; the reserved row may remain visible as backlog but is not automatically recovered.
- Fix: introduce bounded reservation expiry tied to uploader ownership/heartbeat (or maximum write duration), and transition only stale, unreferenced reservations to pending under a lock. Publication must lock the same reservation and fail if it was reclaimed; a cleanup job must never race a still-live slow upload. Add provider job/generation or uploader token to reservation ownership where needed. A bare unconditional `reserved -> pending` timeout patch is unsafe for slow uploads and is intentionally not supplied.
- Regression: kill after reservation, after upload, before attachment; stale records recover; live uploader heartbeat prevents cleanup; late publication of a reclaimed key fails and cannot revive it; already-referenced objects remain safe.

### Low: upload and worker animation limits disagree

- `backend/app/modules/catalog/uploads_router.py:88-118` verifies/loads a supported image but does not cap frames. `backend/app/modules/catalog/image_variants.py:45-48` and shared detect_image_format reject more than 16 frames.
- Dynamic result: a valid 17-frame 256x256 WebP of 864 bytes passed product upload validation. Its variants/enhancement source validation later fails. Variants retry indefinitely with capped delay (`:186-195`) rather than marking a terminal invalid source.
- Fix: reuse shared pixel/frame inspection before storage and perform dimension checks before full decoding; use a common MAX_ANIMATED_FRAMES policy. Treat permanent format/frame/URL validation failures as terminal variant states with an explicit manual retry/reset path; transient storage/network errors keep backoff.
- Regression: exactly16 versus17 frames, malformed/truncated animation, oversized dimensions below decompression-warning threshold, and permanent versus transient worker errors.

## Confirmed protections

- `claim_uploads` enforces actor ownership and pending status, de-duplicates IDs, locks rows, rejects expired/missing IDs before mutation. No cross-user ID claim was found. It is user-bound, not session-bound; that is consistent with an administrator reopening their work in another session.
- Product claim and ProductImage attachment are in the request transaction; downstream validation failure rolls back the claim, leaving pending originals eligible for TTL cleanup. The cleanup query locks/skips live claims.
- Uploads cap each object at5MiB and aggregate at40MiB, restrict count to12, inspect decoded JPEG/PNG/WebP/AVIF content instead of trusting extensions, reject specific MIME mismatches and malformed/truncated input, and apply configured dimensions.
- External fetch limits15MiB, disallows redirects, checks literal private/local addresses, verifies resolved addresses and decoded formats. The actual connection-pinning gap above remains despite these checks.
- Product enhancement uses SKIP LOCKED claims, random tokens, immutable hashed execution specs, content checksum binding, generations, heartbeat extension, fenced finalization, retry backoff and bounded terminal/dead-letter timestamps. Unknown provider dispatch is failed closed rather than automatically duplicating paid requests. Provider/storage I/O is outside the claim transaction. These controls do not repair orphan storage or DNS pinning automatically.

## Verification and artifacts

- Ran `PYTHONPATH=backend ENVIRONMENT=test python3 -m pytest -q backend/tests/test_product_uploads.py backend/tests/test_image_variants.py backend/tests/test_image_enhancement.py backend/tests/test_worker.py`: **82 passed**, one unrelated ReportLab deprecation warning.
- All three proposed patches together pass `git apply --check`; candidate files pass py_compile. Patches were applied only to a scratch tree; application source is unchanged.
- Dynamic candidate checks: PostgreSQL release serialization; zero PUTs on staging commit failure; production external-fetch denial before creating a client; configured RustFS PNG remains accepted.
- Scratch reproducers: `/tmp/alphatrade_media_audit_probe.py`, `/tmp/alphatrade_upload_postgres_probe.py`, `/tmp/alphatrade_media_extra_probes.py`, `/tmp/alphatrade_reserved_cleanup_probe.py`; proposed-patch checks: `/tmp/alphatrade_media_patch_checks.py`, `/tmp/alphatrade_upload_postgres_patch_check.py`.
- Full future implementation verification should add PostgreSQL integration races, rerun the four suites above, API contract/docs checks for error-policy changes, and built-in-browser upload/create/cancel/retry flows. No production browser mutation or provider charge was performed for this audit.
