#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/test-environment.sh
source "$repo_dir/scripts/test-environment.sh"
compose_file="$repo_dir/docker-compose.test.yml"
artifacts_dir="$repo_dir/.test-artifacts"

cleanup() {
  exit_code=$?
  if [ "$exit_code" -ne 0 ]; then
    mkdir -p "$artifacts_dir"
    docker compose -f "$compose_file" logs --no-color > "$artifacts_dir/e2e-services.log" 2>&1 || true
  fi
  docker compose -f "$compose_file" down --volumes --remove-orphans >/dev/null 2>&1 || true
  exit "$exit_code"
}
trap cleanup EXIT

docker compose -f "$compose_file" down --volumes --remove-orphans >/dev/null 2>&1 || true
docker compose -f "$compose_file" build test-migrate test-auth-migrate test-seed test-auth test-app test-rustfs-init
docker compose -f "$compose_file" up -d --wait test-db test-mailpit test-resend-failure test-rustfs
docker compose -f "$compose_file" run --rm --no-deps test-migrate
docker compose -f "$compose_file" run --rm --no-deps test-auth-migrate
docker compose -f "$compose_file" run --rm --no-deps test-seed
docker compose -f "$compose_file" run --rm --no-deps test-rustfs-init
docker compose -f "$compose_file" up -d --no-deps --wait test-auth test-app

cd "$repo_dir"
pnpm exec playwright test
