#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/test-environment.sh
source "$repo_dir/scripts/test-environment.sh"
compose_file="$repo_dir/docker-compose.test.yml"
project_name="${COMPOSE_PROJECT_NAME:-alphatrade-test}"
compose=(docker compose -p "$project_name" -f "$compose_file")
artifact_dir="$repo_dir/.test-artifacts/integration"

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
  exit 0
fi

cleanup
mkdir -p "$artifact_dir"
"${compose[@]}" build test-migrate test-auth-migrate
"${compose[@]}" up -d --wait test-db

# A self-hosted runner may not share the Docker daemon's loopback namespace.
# Prefer the published port for local Docker/Colima, then fall back to the
# disposable container's bridge address for runners where 127.0.0.1 is not
# the namespace that owns the published port.
test_db_port="$("${compose[@]}" port test-db 5432 | tail -n 1 | sed -E 's/.*:([0-9]+)$/\1/')"
test_db_container="$("${compose[@]}" ps -q test-db)"
test_db_host="$([ -n "$test_db_container" ] && docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$test_db_container" || true)"

test_db_target_host=""
test_db_target_port=""
if [ -n "$test_db_port" ]; then
  for _ in $(seq 1 30); do
    if TEST_DB_PORT="$test_db_port" python3 - <<'PY'
import os
import socket

with socket.create_connection(("127.0.0.1", int(os.environ["TEST_DB_PORT"])), timeout=2):
    pass
PY
    then
      test_db_target_host="127.0.0.1"
      test_db_target_port="$test_db_port"
      break
    fi
    sleep 1
  done
fi

if [ -z "$test_db_target_host" ] && [ -n "$test_db_host" ]; then
  for _ in $(seq 1 30); do
    if TEST_DB_HOST="$test_db_host" python3 - <<'PY'
import os
import socket

with socket.create_connection((os.environ["TEST_DB_HOST"], 5432), timeout=2):
    pass
PY
    then
      test_db_target_host="$test_db_host"
      test_db_target_port="5432"
      break
    fi
    sleep 1
  done
fi

if [ -z "$test_db_target_host" ]; then
  echo "Disposable PostgreSQL is not reachable from the integration runner." >&2
  echo "Published port: ${test_db_port:-unresolved}; container address: ${test_db_host:-unresolved}" >&2
  "${compose[@]}" ps >&2 || true
  "${compose[@]}" logs --no-color test-db >&2 || true
  exit 1
fi

test_database_url="postgresql+asyncpg://alphatrade_test:${TEST_DB_PASSWORD}@${test_db_target_host}:${test_db_target_port}/alphatrade_test"
"${compose[@]}" run --rm --no-deps test-migrate
"${compose[@]}" run --rm --no-deps test-auth-migrate

cd "$repo_dir"
ENABLE_INVENTORY=true DATABASE_URL="$test_database_url" TEST_DATABASE_URL="$test_database_url" \
  python3 -m pytest -m integration --junitxml="$artifact_dir/pytest.xml" backend/tests/integration
