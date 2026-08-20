#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/test-environment.sh
source "$repo_dir/scripts/test-environment.sh"
compose_file="$repo_dir/docker-compose.test.yml"
artifacts_dir="$repo_dir/test-artifacts"
project_name="${COMPOSE_PROJECT_NAME:-alphatrade-test}"
compose=(docker compose -p "$project_name" -f "$compose_file")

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
"${compose[@]}" build test-migrate test-auth-migrate test-seed test-auth test-app test-rustfs-init
"${compose[@]}" up -d --wait test-db test-mailpit test-resend-failure test-rustfs
"${compose[@]}" run --rm --no-deps test-migrate
"${compose[@]}" run --rm --no-deps test-auth-migrate
"${compose[@]}" run --rm --no-deps test-seed
"${compose[@]}" run --rm --no-deps test-rustfs-init
"${compose[@]}" up -d --no-deps --wait test-auth test-app

cd "$repo_dir"
playwright_args=()
if [ "${E2E_SUITE:-all}" = "quarantine" ]; then
  playwright_args+=(--pass-with-no-tests)
fi
pnpm exec playwright test "${playwright_args[@]}"
