#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_dir"

integration_database_url="${TEST_DATABASE_URL:-}"
unset TEST_DATABASE_URL
artifact_dir="$repo_dir/test-artifacts/coverage"
mkdir -p "$artifact_dir"
python3 -m pytest -m "not integration" \
  --cov=backend/app \
  --cov-branch \
  --cov-report= \
  --junitxml="$artifact_dir/unit.xml" \
  backend/tests
if [ -n "$integration_database_url" ]; then
  export TEST_DATABASE_URL="$integration_database_url"
  python3 -m pytest -m integration \
    --cov=backend/app \
    --cov-branch \
    --cov-append \
    --cov-report= \
    backend/tests/integration
fi
python3 -m coverage report --show-missing --fail-under=55
python3 -m coverage xml -o backend/coverage.xml
python3 -m coverage json -o backend/coverage.json
python3 scripts/check-python-coverage.py backend/coverage.json 55 45
pnpm --filter alpha-trade-portal run test:coverage
pnpm --filter alpha-trade-admin run test:coverage
pnpm --filter alpha-trade-super-admin run test:coverage
pnpm --filter @alphatrade/shared run test:coverage
pnpm --filter alpha-trade-auth-service run test:coverage

if git rev-parse --verify origin/main >/dev/null 2>&1; then
  coverage_reports=(
    backend/coverage.xml
    buyers-frontend/coverage/cobertura-coverage.xml
    admin-frontend/coverage/cobertura-coverage.xml
    super-admin-frontend/coverage/cobertura-coverage.xml
    packages/shared/coverage/cobertura-coverage.xml
    auth-service/coverage/cobertura-coverage.xml
  )
  python3 scripts/verify-coverage-sources.py "${coverage_reports[@]}"
  python3 -m diff_cover.diff_cover_tool \
    "${coverage_reports[@]}" \
    --compare-branch=origin/main \
    --include-untracked \
    --fail-under=80
fi
