#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_dir"

python3 -m pytest -m "not integration" \
  --cov=backend/app \
  --cov-branch \
  --cov-report=term-missing \
  --cov-report=xml:backend/coverage.xml \
  --cov-report=json:backend/coverage.json \
  --cov-fail-under=55 \
  backend/tests
python3 scripts/check-python-coverage.py backend/coverage.json 55 45
pnpm --filter alpha-trade-portal run test:coverage
pnpm --filter alpha-trade-admin run test:coverage
pnpm --filter alpha-trade-super-admin run test:coverage
pnpm --filter alpha-trade-auth-service run test:coverage

if git rev-parse --verify origin/main >/dev/null 2>&1; then
  coverage_reports=(
    backend/coverage.xml
    buyers-frontend/coverage/cobertura-coverage.xml
    admin-frontend/coverage/cobertura-coverage.xml
    super-admin-frontend/coverage/cobertura-coverage.xml
    auth-service/coverage/cobertura-coverage.xml
  )
  python3 scripts/verify-coverage-sources.py "${coverage_reports[@]}"
  python3 -m diff_cover.diff_cover_tool \
    "${coverage_reports[@]}" \
    --compare-branch=origin/main \
    --include-untracked \
    --fail-under=80
fi
