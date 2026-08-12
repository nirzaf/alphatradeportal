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

if [ -n "${TEST_DATABASE_URL:-}" ]; then
  auth_database_url="${TEST_DATABASE_URL/postgresql+asyncpg:\/\//postgresql:\/\/}"
  (cd "$repo_dir/backend" && DATABASE_URL="$TEST_DATABASE_URL" python3 -m alembic -c alembic.ini upgrade head)
  env \
    ENVIRONMENT=test \
    AUTH_DATABASE_URL="$auth_database_url" \
    BETTER_AUTH_SECRET="${TEST_AUTH_SECRET:-local-test-auth-secret-with-at-least-32-characters}" \
    AUTH_BASE_URL=http://localhost:3000 \
    BUYER_BASE_URL=http://localhost:5173 \
    ADMIN_BASE_URL=http://localhost:5174 \
    SUPER_ADMIN_BASE_URL=http://localhost:5175 \
    AUTH_JWT_ISSUER=http://localhost:3000 \
    AUTH_JWT_AUDIENCE=alpha-trade-fastapi-test \
    AUTH_TRUSTED_ORIGINS=http://localhost:5173,http://localhost:5174,http://localhost:5175 \
    pnpm --dir "$repo_dir" --filter alpha-trade-auth-service run auth:migrate
  cd "$repo_dir"
  ENABLE_INVENTORY=true python3 -m pytest -m integration backend/tests/integration
  exit 0
fi

cleanup
docker compose -f "$compose_file" build test-migrate test-auth-migrate
docker compose -f "$compose_file" up -d --wait test-db
docker compose -f "$compose_file" run --rm --no-deps test-migrate
docker compose -f "$compose_file" run --rm --no-deps test-auth-migrate

cd "$repo_dir"
ENABLE_INVENTORY=true TEST_DATABASE_URL="$test_database_url" \
  python3 -m pytest -m integration backend/tests/integration
