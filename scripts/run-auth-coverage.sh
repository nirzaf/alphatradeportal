#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/test-environment.sh
source "$repo_dir/scripts/test-environment.sh"
artifact_dir="$repo_dir/test-artifacts/coverage/auth"
coverage_dir="$repo_dir/auth-service/coverage"
mkdir -p "$artifact_dir" "$coverage_dir"
run_dir="$(mktemp -d "${TMPDIR:-/tmp}/alphatrade-auth-coverage.XXXXXXXX")"
compose=()
coverage_container=""

# shellcheck disable=SC2329 # Invoked by the EXIT trap.
finish() {
  result=$?
  trap - EXIT
  if [ "${#compose[@]}" -gt 0 ]; then
    if [ "$result" -ne 0 ]; then
      "${compose[@]}" ps -a > "$artifact_dir/compose-ps.log" 2>&1 || true
      "${compose[@]}" logs --no-color > "$artifact_dir/compose.log" 2>&1 || true
    fi
    if [ -n "$coverage_container" ]; then
      docker rm -f "$coverage_container" >/dev/null 2>&1 || true
    fi
    "${compose[@]}" down --volumes --remove-orphans >/dev/null 2>&1 || true
  fi
  rm -rf "$run_dir"
  exit "$result"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Retain measured filenames and hits; only rebase the container's source root
# for the host-side source-inventory and changed-line coverage gates.
publish_report() {
  python3 - "$1" "$repo_dir/auth-service" "$coverage_dir/cobertura-coverage.xml" <<'PY'
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

report, source, destination = map(Path, sys.argv[1:])
root = ET.parse(report).getroot()
classes = root.findall(".//class")
if root.tag != "coverage" or not classes or int(root.get("lines-valid", "0")) <= 0:
    raise SystemExit("Auth coverage did not produce a measured Cobertura report")
for item in classes:
    filename = item.get("filename", "")
    resolved = (source / filename).resolve()
    if not filename or not resolved.is_relative_to(source.resolve()) or not resolved.is_file():
        raise SystemExit("Auth coverage contains an unresolved source filename")
sources = root.find("sources")
if sources is None:
    sources = ET.SubElement(root, "sources")
sources.clear()
ET.SubElement(sources, "source").text = str(source)
ET.ElementTree(root).write(destination, encoding="utf-8", xml_declaration=True)
PY
}

# Never leave an earlier successful report looking like this run's evidence.
rm -f "$coverage_dir/cobertura-coverage.xml"
coverage_result=0
if [ -n "${TEST_DATABASE_URL:-}" ]; then
  case "$TEST_DATABASE_URL" in
    postgresql+asyncpg://*|postgresql://*|postgres://*) ;;
    *) echo "TEST_DATABASE_URL must specify a PostgreSQL test database" >&2; exit 1 ;;
  esac
  database_address="${TEST_DATABASE_URL#*://}"
  auth_database_url="postgresql://$database_address"
  migration_database_url="postgresql+asyncpg://$database_address"
  (
    cd "$repo_dir/backend"
    ENVIRONMENT=test DATABASE_URL="$migration_database_url" python3 -m alembic -c alembic.ini upgrade head
  )
  pnpm --dir "$repo_dir" --filter alpha-trade-auth-service run build
  env \
    ENVIRONMENT=test \
    AUTH_DATABASE_URL="$auth_database_url" \
    BETTER_AUTH_SECRET="$TEST_AUTH_SECRET" \
    AUTH_BASE_URL=http://localhost:3000 \
    BUYER_BASE_URL=http://localhost:5173 \
    ADMIN_BASE_URL=http://localhost:5174 \
    SUPER_ADMIN_BASE_URL=http://localhost:5175 \
    AUTH_JWT_ISSUER=http://localhost:3000 \
    AUTH_JWT_AUDIENCE=alpha-trade-fastapi-test \
    AUTH_TRUSTED_ORIGINS=http://localhost:5173,http://localhost:5174,http://localhost:5175 \
    pnpm --dir "$repo_dir" --filter alpha-trade-auth-service run auth:migrate
  env -i PATH="$PATH" HOME="$HOME" NODE_OPTIONS="${NODE_OPTIONS:-}" \
    pnpm_config_verify_deps_before_run=false ENVIRONMENT=test \
    AUTH_OTP_TEST_DATABASE_URL="$auth_database_url" \
    AUTH_G1_TEST_DATABASE_URL="$auth_database_url" \
    SUPPORT_TEST_DATABASE_URL="$auth_database_url" \
    pnpm --dir "$repo_dir" --filter alpha-trade-auth-service run test:coverage || coverage_result=$?
  cp "$coverage_dir/cobertura-coverage.xml" "$run_dir/cobertura-coverage.xml"
else
  # Ignore other workers' Compose project/port choices. This project's database
  # is addressed through service DNS and needs no predictable published port.
  run_nonce="$(test_random_hex)"
  project_name="alphatrade-auth-coverage-$$-${run_nonce:0:12}"
  export TEST_DB_PORT=0
  compose=(docker compose -p "$project_name" -f "$repo_dir/docker-compose.test.yml")
  coverage_container="$project_name-coverage"
  echo "Running PostgreSQL-backed auth coverage in $project_name"
  if ! "${compose[@]}" build --quiet test-migrate test-auth-migrate > "$artifact_dir/compose-build.log" 2>&1; then
    tail -n 100 "$artifact_dir/compose-build.log"
    exit 1
  fi
  "${compose[@]}" up -d --wait test-db
  "${compose[@]}" run -T --rm --no-deps test-migrate </dev/null
  "${compose[@]}" run -T --rm --no-deps test-auth-migrate </dev/null
  # Compose inherits AUTH_DATABASE_URL without logging its disposable password.
  # Keep the stopped coverage container until docker cp finishes: bind mounts
  # cannot carry reports back from a separate CI Docker daemon.
  # Unit fixtures supply their own provider settings. Do not inherit E2E mail
  # addresses, provider credentials, or OTP tracing into the coverage process.
  # shellcheck disable=SC2016 # Expanded by sh inside the disposable container.
  "${compose[@]}" run -T --no-deps --name "$coverage_container" test-auth-migrate \
    sh -c 'rm -rf coverage; exec env -i PATH="$PATH" HOME="$HOME" NODE_OPTIONS="${NODE_OPTIONS:-}" pnpm_config_verify_deps_before_run=false ENVIRONMENT=test AUTH_OTP_TEST_DATABASE_URL="$AUTH_DATABASE_URL" AUTH_G1_TEST_DATABASE_URL="$AUTH_DATABASE_URL" SUPPORT_TEST_DATABASE_URL="$AUTH_DATABASE_URL" pnpm run test:coverage' \
    </dev/null || coverage_result=$?
  docker cp "$coverage_container:/workspace/auth-service/coverage/cobertura-coverage.xml" "$run_dir/cobertura-coverage.xml"
fi
publish_report "$run_dir/cobertura-coverage.xml"
exit "$coverage_result"
