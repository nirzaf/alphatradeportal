#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/test-environment.sh
source "$repo_dir/scripts/test-environment.sh"
compose_file="$repo_dir/docker-compose.test.yml"
project_name="${COMPOSE_PROJECT_NAME:-alphatrade-test}"
compose=(docker compose -p "$project_name" -f "$compose_file")
artifact_dir="$repo_dir/test-artifacts/integration"

compose_build() {
  if [ "${CI:-}" = "true" ]; then
    build_log="$artifact_dir/compose-build.log"
    mkdir -p "$artifact_dir"
    if ! "${compose[@]}" build --quiet "$@" >> "$build_log" 2>&1; then
      tail -n 200 "$build_log"
      return 1
    fi
  else
    "${compose[@]}" build "$@"
  fi
}

cleanup() {
  "${compose[@]}" down --volumes --remove-orphans >/dev/null 2>&1 || true
}

finish() {
  exit_code=$?
  if [ "$exit_code" -ne 0 ]; then
    mkdir -p "$artifact_dir"
    "${compose[@]}" ps > "$artifact_dir/compose-ps.log" 2>&1 || true
    "${compose[@]}" logs --no-color > "$artifact_dir/compose.log" 2>&1 || true
  fi
  cleanup
  exit "$exit_code"
}
trap finish EXIT

if [ -n "${TEST_DATABASE_URL:-}" ]; then
  auth_database_url="${TEST_DATABASE_URL/postgresql+asyncpg:\/\//postgresql:\/\/}"
  (cd "$repo_dir/backend" && DATABASE_URL="$TEST_DATABASE_URL" python3 -m alembic -c alembic.ini upgrade head)
  DATABASE_URL="$TEST_DATABASE_URL" PYTHONPATH="$repo_dir/backend" python3 -m app.platform.database.index_checks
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
  ENABLE_INVENTORY=true python3 -m pytest -m integration --junitxml="$artifact_dir/pytest.xml" backend/tests/integration
  AUTH_OTP_TEST_DATABASE_URL="$auth_database_url" \
    AUTH_G1_TEST_DATABASE_URL="$auth_database_url" \
    pnpm --dir "$repo_dir" --filter alpha-trade-auth-service exec tsx --test --test-concurrency=1 test/buyer-auth.integration.test.ts test/group1-security.integration.test.ts
  exit 0
fi

cleanup
mkdir -p "$artifact_dir"
compose_build test-migrate test-auth-migrate
"${compose[@]}" up -d --wait test-db

"${compose[@]}" run --rm --no-deps test-migrate
"${compose[@]}" run --rm --no-deps test-auth-migrate
compose_build test-integration
"${compose[@]}" run --rm --no-deps test-integration
# The Docker daemon can run in a different network namespace from this runner.
# Reuse the migrated Auth image and Compose service DNS rather than host ports.
auth_otp_database_url="postgres://alphatrade_test:${TEST_DB_PASSWORD:-local-test-database-password}@test-db:5432/alphatrade_test"
"${compose[@]}" run --rm --no-deps \
  -e AUTH_OTP_TEST_DATABASE_URL="$auth_otp_database_url" \
  -e AUTH_G1_TEST_DATABASE_URL="$auth_otp_database_url" \
  test-auth-migrate pnpm exec tsx --test --test-concurrency=1 test/buyer-auth.integration.test.ts test/group1-security.integration.test.ts
