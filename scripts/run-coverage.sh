#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_dir"
# shellcheck source=scripts/test-environment.sh
source "$repo_dir/scripts/test-environment.sh"

integration_database_url="${TEST_DATABASE_URL:-}"
unset TEST_DATABASE_URL
artifact_dir="$repo_dir/test-artifacts/coverage"
integration_report=""
mkdir -p "$artifact_dir"
python3 -m pytest -m "not integration" \
  --cov=backend/app \
  --cov-branch \
  --cov-report= \
  --junitxml="$artifact_dir/unit.xml" \
  backend/tests
if [ -n "$integration_database_url" ]; then
  export TEST_DATABASE_URL="$integration_database_url"
  bash "$repo_dir/scripts/prepare-test-database.sh"
  python3 -m pytest -m integration \
    --cov=backend/app \
    --cov-branch \
    --cov-append \
    --cov-report= \
    backend/tests/integration
elif [ "${TEST_INTEGRATION_COVERAGE:-}" = true ]; then
  integration_report="$artifact_dir/backend-integration.xml"
  bash "$repo_dir/scripts/run-backend-integration-coverage.sh" "$integration_report"
fi
python3 -m coverage report --show-missing --fail-under=55
python3 -m coverage xml -o backend/coverage.xml
python3 -m coverage json -o backend/coverage.json
python3 scripts/check-python-coverage.py backend/coverage.json 55 45
# Run independent workspace reports together with a bounded worker count.
VITEST_MAX_WORKERS="${VITEST_MAX_WORKERS:-2}" pnpm -r --workspace-concurrency=2 \
  --filter alpha-trade-portal \
  --filter alpha-trade-admin \
  --filter alpha-trade-super-admin \
  --filter @alphatrade/shared run test:coverage
bash "$repo_dir/scripts/run-auth-coverage.sh"

if git rev-parse --verify origin/main >/dev/null 2>&1; then
  coverage_reports=(
    backend/coverage.xml
    buyers-frontend/coverage/cobertura-coverage.xml
    admin-frontend/coverage/cobertura-coverage.xml
    super-admin-frontend/coverage/cobertura-coverage.xml
    packages/shared/coverage/cobertura-coverage.xml
    auth-service/coverage/cobertura-coverage.xml
  )
  if [ -n "$integration_report" ]; then
    coverage_reports+=("$integration_report")
  fi
  python3 scripts/verify-coverage-sources.py "${coverage_reports[@]}"
  python3 -m diff_cover.diff_cover_tool \
    "${coverage_reports[@]}" \
    --compare-branch=origin/main \
    --include-untracked \
    --fail-under=80
fi
