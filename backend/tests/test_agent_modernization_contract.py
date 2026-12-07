import json
from pathlib import Path

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]


def read(relative_path: str) -> str:
    return (REPOSITORY_ROOT / relative_path).read_text(encoding="utf-8")


def test_authenticated_cache_reset_is_owned_by_the_shared_session_boundary():
    query_provider = read("packages/shared/src/query/QueryProvider.tsx")
    session_cache = read("packages/shared/src/query/session-cache.ts")
    auth_context = read("packages/shared/src/contexts/AuthContext.tsx")
    api_client = read("packages/shared/src/api/client.ts")
    token_manager = read("packages/shared/src/auth/token-manager.ts")

    assert "registerSessionQueryClient(queryClient)" in query_provider
    assert "await queryClient.cancelQueries()" in session_cache
    assert "queryClient.clear()" in session_cache
    assert "await resetSessionQueryCache(queryClient)" in auth_context
    assert "await resetSessionQueryCache();" in api_client
    assert "tokenGeneration" in token_manager
    assert "refreshPromise = null" in token_manager


def test_blocking_e2e_retries_are_explicit_and_flakes_are_failures():
    config = read("playwright.config.ts")
    stability_script = read("scripts/run-e2e-stability.sh")
    package = json.loads(read("package.json"))
    critical_journeys = read("e2e/critical-journeys.spec.ts")

    assert 'failOnFlakyTests: suite === "blocking"' in config
    assert "E2E_RETRIES must be an integer between 0 and 2" in config
    assert "retries," in config
    assert "@agent-critical" in critical_journeys
    assert "E2E_RETRIES=0" in stability_script
    assert "E2E_STABILITY=critical" in stability_script
    assert "E2E_MOBILE=false" in stability_script
    assert "-lt 10" in stability_script
    assert package["scripts"]["test:e2e:critical:stability"] == "bash scripts/run-e2e-stability.sh"

    compose = read("docker-compose.test.yml")
    for variable in ("E2E_RETRIES", "E2E_STABILITY", "E2E_MOBILE"):
        assert f"{variable}:" in compose


def test_ci_diagnostic_artifacts_are_failure_only_and_integration_proof_is_required():
    for relative_path in (".github/workflows/release-gate.yml", ".github/workflows/quarantine.yml"):
        workflow = read(relative_path)
        assert "if: failure()" in workflow
        assert "retention-days: 3" in workflow

    release_gate = read(".github/workflows/release-gate.yml")
    for marker in (
        "Upload coverage artifacts",
        "Upload blocking artifacts",
        "Upload responsive browser artifacts",
    ):
        section_start = release_gate.index(marker)
        next_step = release_gate.find("\n      - name:", section_start)
        section = release_gate[section_start : next_step if next_step >= 0 else None]
        assert "if: failure()" in section
        assert "continue-on-error: true" in section
        assert "retention-days: 3" in section
        assert "if: always()" not in section

    verification_start = release_gate.index("Verify exact-SHA PostgreSQL integration evidence")
    evidence_start = release_gate.index("Archive verified PostgreSQL integration evidence")
    verification_step = release_gate[verification_start:evidence_start]
    assert "files=(backend-integration-shards.json)" in verification_step
    assert (
        'files+=("backend-integration-${shard}.xml" "backend-integration-${shard}-junit.xml")'
        in verification_step
    )
    assert 'sha256sum "${files[@]}" > SHA256SUMS' in verification_step
    assert (
        'scripts/verify-integration-evidence.py --directory "$evidence_dir" --expected-sha "$GITHUB_SHA" --expected-shards 4'
        in verification_step
    )
    assert "continue-on-error" not in verification_step
    assert "if:" not in verification_step
    evidence_end = release_gate.find("\n      - name:", evidence_start)
    evidence_step = release_gate[evidence_start : evidence_end if evidence_end >= 0 else None]
    assert "if: success()" in evidence_step
    assert "continue-on-error: true" in evidence_step
    assert (
        "release-integration-evidence-${{ github.run_id }}-${{ github.run_attempt }}-${{ github.sha }}"
        in evidence_step
    )
    assert "retention-days: 3" in evidence_step


def test_quality_warning_baseline_is_checked_by_the_phase_gate():
    package = json.loads(read("package.json"))
    baseline = json.loads(read("scripts/quality-baseline.json"))
    ratchet = read("scripts/check-quality-ratchet.mjs")
    agent_gate = read("scripts/check-agent.mjs")

    assert "check:quality-ratchet" in package["scripts"]["check:phase"]
    assert (
        package["scripts"]["test:quality-ratchet"] == "node --test scripts/quality-ratchet.test.mjs"
    )
    assert '"test:quality-ratchet"' in agent_gate
    assert baseline["schemaVersion"] == 1
    assert baseline["eslint"]["errorCount"] == 0
    assert baseline["pyright"]["errorCount"] == 0
    assert "new warning category/file" in ratchet
    assert "warning count increased" in ratchet


def test_governance_files_protect_critical_paths_and_require_release_evidence():
    codeowners = read(".github/CODEOWNERS")
    template = read(".github/PULL_REQUEST_TEMPLATE.md")

    for path in (
        "/.github/",
        "/infra/",
        "/nginx/",
        "/docker-compose.yml",
        "/docker-compose.prod.yml",
        "/backend/app/migrations/",
        "/backend/app/platform/auth/",
        "/backend/app/modules/orders/",
        "/backend/app/modules/notifications/",
        "/backend/app/modules/catalog/",
        "/auth-service/",
        "/packages/shared/src/auth/",
        "/packages/shared/src/api/client.ts",
        "/packages/shared/src/query/",
        "/playwright.config.ts",
        "/scripts/run-*.sh",
    ):
        assert path in codeowners
    assert "@nirzaf" in codeowners
    for field in ("Behavioral scope", "Tests run", "Documentation", "Production data"):
        assert field in template
