#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/test-environment.sh
source "$repo_dir/scripts/test-environment.sh"
compose_file="$repo_dir/docker-compose.test.yml"
artifact_dir="$repo_dir/.test-artifacts/restore-drill"
backup_file="$artifact_dir/alphatrade-test.sql"
report_file="$artifact_dir/report.txt"

cleanup() {
  docker compose -f "$compose_file" down --volumes --remove-orphans >/dev/null 2>&1 || true
}

finish() {
  exit_code=$?
  if [ "$exit_code" -ne 0 ]; then
    docker compose -f "$compose_file" logs --no-color > "$artifact_dir/compose.log" 2>&1 || true
    if [ ! -f "$report_file" ]; then
      printf 'restore=failed\nexit_code=%s\n' "$exit_code" > "$report_file"
    fi
  fi
  cleanup
  exit "$exit_code"
}
trap finish EXIT

mkdir -p "$artifact_dir"
docker compose -f "$compose_file" down --volumes --remove-orphans >/dev/null 2>&1 || true
docker compose -f "$compose_file" build test-migrate test-auth-migrate test-seed
docker compose -f "$compose_file" up -d --wait test-db
docker compose -f "$compose_file" run --rm --no-deps test-migrate
docker compose -f "$compose_file" run --rm --no-deps test-auth-migrate
docker compose -f "$compose_file" run --rm --no-deps test-seed
docker compose -f "$compose_file" exec -T test-db pg_dump -U alphatrade_test -d alphatrade_test --clean --if-exists > "$backup_file"
docker compose -f "$compose_file" exec -T test-db createdb -U alphatrade_test alphatrade_restore
docker compose -f "$compose_file" exec -T test-db psql -U alphatrade_test -d alphatrade_restore < "$backup_file"
docker compose -f "$compose_file" run --rm \
  -e DATABASE_URL="postgresql+asyncpg://alphatrade_test:${TEST_DB_PASSWORD}@test-db:5432/alphatrade_restore" \
  test-migrate

users="$(docker compose -f "$compose_file" exec -T test-db psql -U alphatrade_test -d alphatrade_restore -Atc 'SELECT count(*) FROM portal_users')"
identities="$(docker compose -f "$compose_file" exec -T test-db psql -U alphatrade_test -d alphatrade_restore -Atc 'SELECT count(*) FROM auth_users')"
products="$(docker compose -f "$compose_file" exec -T test-db psql -U alphatrade_test -d alphatrade_restore -Atc 'SELECT count(*) FROM products')"
orders="$(docker compose -f "$compose_file" exec -T test-db psql -U alphatrade_test -d alphatrade_restore -Atc \"SELECT count(*) FROM orders WHERE order_number='E2E-RESTORE-001'\")"
history="$(docker compose -f "$compose_file" exec -T test-db psql -U alphatrade_test -d alphatrade_restore -Atc \"SELECT count(*) FROM order_status_history h JOIN orders o ON o.id=h.order_id WHERE o.order_number='E2E-RESTORE-001'\")"
audits="$(docker compose -f "$compose_file" exec -T test-db psql -U alphatrade_test -d alphatrade_restore -Atc \"SELECT count(*) FROM audit_events WHERE request_id='e2e-seed'\")"
migration="$(docker compose -f "$compose_file" exec -T test-db psql -U alphatrade_test -d alphatrade_restore -Atc 'SELECT version_num FROM alembic_version')"

test "$users" -ge 6
test "$identities" -ge 6
test "$products" -ge 1
test "$orders" -eq 1
test "$history" -ge 1
test "$audits" -ge 1
test "$migration" = "009_image_enhancement_approval"
printf 'restore=passed\nauth_users=%s\nportal_users=%s\nproducts=%s\norders=%s\norder_history=%s\naudit_events=%s\nalembic_head=%s\n' \
  "$identities" "$users" "$products" "$orders" "$history" "$audits" "$migration" > "$report_file"
