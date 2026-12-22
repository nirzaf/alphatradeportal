#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/test-environment.sh
source "$repo_dir/scripts/test-environment.sh"
export TEST_AUTH_URL="${TEST_AUTH_URL:-http://test-auth:3000}"
export TEST_APP_URL="${TEST_APP_URL:-http://test-app:8000}"
export TEST_MAILPIT_URL="${TEST_MAILPIT_URL:-http://test-mailpit:8025}"
export TEST_RUSTFS_URL="${TEST_RUSTFS_URL:-http://test-rustfs:9000}"
export TEST_RUSTFS_PUBLIC_URL="${TEST_RUSTFS_PUBLIC_URL:-http://test-rustfs:9000/products}"
# E2E traffic stays on the Compose network. Use ephemeral published ports so
# local development services cannot prevent the disposable stack from starting.
export TEST_DB_PORT="${TEST_DB_PORT:-0}"
export TEST_AUTH_PORT="${TEST_AUTH_PORT:-0}"
export TEST_APP_PORT="${TEST_APP_PORT:-0}"
export TEST_MAILPIT_PORT="${TEST_MAILPIT_PORT:-0}"
export TEST_RUSTFS_PORT="${TEST_RUSTFS_PORT:-0}"
compose_file="$repo_dir/docker-compose.test.yml"
artifacts_dir="$repo_dir/test-artifacts"
project_name="${COMPOSE_PROJECT_NAME:-alphatrade-test}"
compose=(docker compose -p "$project_name" -f "$compose_file")
if [[ -n "${TEST_NETWORK_SUBNET:-}" ]]; then
  compose+=(-f "$repo_dir/docker-compose.test-subnet.yml")
fi

compose_build() {
  if [ "${CI:-}" = "true" ]; then
    build_log="$artifacts_dir/compose-build.log"
    mkdir -p "$artifacts_dir"
    if ! "${compose[@]}" build --quiet "$@" >> "$build_log" 2>&1; then
      tail -n 200 "$build_log"
      return 1
    fi
  else
    "${compose[@]}" build "$@"
  fi
}

cleanup() {
  exit_code=$?
  if [ "$exit_code" -ne 0 ]; then
    mkdir -p "$artifacts_dir"
    # Capture the container state before teardown. This is intentionally scoped
    # to the per-run Compose project so a failed E2E run cannot hide the cause
    # behind the guaranteed cleanup step.
    "${compose[@]}" ps > "$artifacts_dir/compose-ps.txt" 2>&1 || true
    "${compose[@]}" logs --no-color > "$artifacts_dir/e2e-services.log" 2>&1 || true
  fi
  "${compose[@]}" down --volumes --remove-orphans >/dev/null 2>&1 || true
  exit "$exit_code"
}
trap cleanup EXIT

"${compose[@]}" down --volumes --remove-orphans >/dev/null 2>&1 || true
# Keep the integration bind mount parent runner-owned for the final git clean.
mkdir -p "$repo_dir/.test-artifacts/integration"
compose_build test-migrate test-auth-migrate test-seed test-integration test-auth test-app test-rustfs-init test-e2e
"${compose[@]}" up -d --wait test-db test-mailpit test-resend-failure test-rustfs
"${compose[@]}" run --rm --no-deps test-migrate
"${compose[@]}" run --rm --no-deps test-auth-migrate
"${compose[@]}" run --rm --no-deps test-seed
"${compose[@]}" run --rm --no-deps test-integration python scripts/seed-test-inventory.py
"${compose[@]}" run --rm --no-deps test-rustfs-init
"${compose[@]}" up -d --no-deps --wait test-auth test-app

cd "$repo_dir"
"${compose[@]}" run --rm --no-deps test-e2e
