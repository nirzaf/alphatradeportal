#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/test-environment.sh
source "$repo_dir/scripts/test-environment.sh"
compose_file="$repo_dir/docker-compose.test.yml"
test_database_url="postgresql+asyncpg://alphatrade_test:${TEST_DB_PASSWORD}@127.0.0.1:${TEST_DB_PORT:-55432}/alphatrade_test"

cleanup() {
  docker compose -f "$compose_file" down --volumes --remove-orphans >/dev/null 2>&1 || true
}

finish() {
  exit_code=$?
  if [ "$exit_code" -ne 0 ]; then
    mkdir -p "$repo_dir/.test-artifacts/integration"
    docker compose -f "$compose_file" logs --no-color > "$repo_dir/.test-artifacts/integration/compose.log" 2>&1 || true
  fi
  cleanup
  exit "$exit_code"
}
trap finish EXIT

cleanup
docker compose -f "$compose_file" build test-migrate
docker compose -f "$compose_file" up -d --wait test-db
docker compose -f "$compose_file" run --rm --no-deps test-migrate

cd "$repo_dir"
ENABLE_INVENTORY=true TEST_DATABASE_URL="$test_database_url" \
  python3 -m pytest -m integration backend/tests/integration
