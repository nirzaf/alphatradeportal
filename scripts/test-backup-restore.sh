#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/test-environment.sh
source "$repo_dir/scripts/test-environment.sh"
compose_file="$repo_dir/docker-compose.test.yml"
artifact_dir="$repo_dir/.test-artifacts/restore-drill"
backup_file="$artifact_dir/alphatrade-test.sql"
report_file="$artifact_dir/report.txt"
expected_migration="$(python3 "$repo_dir/scripts/migration_head.py" "$repo_dir/backend/app/migrations/versions")"
local_restore_database=""
local_restore_url=""

cleanup() {
  if [ -n "$local_restore_database" ]; then
    psql "$TEST_DATABASE_PSQL_URL" -v ON_ERROR_STOP=1 -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$local_restore_database' AND pid <> pg_backend_pid()" >/dev/null 2>&1 || true
    psql "$TEST_DATABASE_PSQL_URL" -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS $local_restore_database" >/dev/null 2>&1 || true
    return
  fi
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

if [ -n "${TEST_DATABASE_PSQL_URL:-}" ]; then
  source_database="${TEST_DATABASE_PSQL_URL##*/}"
  source_database="${source_database%%\?*}"
  if [[ ! "$source_database" =~ ^[A-Za-z0-9_]+$ ]]; then
    echo "TEST_DATABASE_PSQL_URL must end with a simple database name" >&2
    exit 2
  fi
  local_restore_database="${source_database}_restore_drill"
  local_restore_url="${TEST_DATABASE_PSQL_URL%/*}/$local_restore_database"
  source_async_url="${TEST_DATABASE_URL:-${TEST_DATABASE_PSQL_URL/postgresql:\/\//postgresql+asyncpg:\/\/}}"
  restore_async_url="${source_async_url%/*}/$local_restore_database"

  pg_dump "$TEST_DATABASE_PSQL_URL" --clean --if-exists > "$backup_file"
  psql "$TEST_DATABASE_PSQL_URL" -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS $local_restore_database"
  psql "$TEST_DATABASE_PSQL_URL" -v ON_ERROR_STOP=1 -c "CREATE DATABASE $local_restore_database"
  psql "$local_restore_url" -v ON_ERROR_STOP=1 < "$backup_file" >/dev/null
  (cd "$repo_dir/backend" && DATABASE_URL="$restore_async_url" python3 -m alembic -c alembic.ini upgrade head)

  users="$(psql "$local_restore_url" -Atc 'SELECT count(*) FROM portal_users')"
  identities="$(psql "$local_restore_url" -Atc 'SELECT count(*) FROM auth_users')"
  products="$(psql "$local_restore_url" -Atc 'SELECT count(*) FROM products')"
  orders="$(psql "$local_restore_url" -Atc "SELECT count(*) FROM orders WHERE order_number='E2E-RESTORE-001'")"
  history="$(psql "$local_restore_url" -Atc "SELECT count(*) FROM order_status_history h JOIN orders o ON o.id=h.order_id WHERE o.order_number='E2E-RESTORE-001'")"
  audits="$(psql "$local_restore_url" -Atc "SELECT count(*) FROM audit_events WHERE request_id='e2e-seed'")"
  migration="$(psql "$local_restore_url" -Atc 'SELECT version_num FROM alembic_version')"

  test "$users" -ge 6
  test "$identities" -ge 6
  test "$products" -ge 1
  test "$orders" -eq 1
  test "$history" -ge 1
  test "$audits" -ge 1
  test "$migration" = "$expected_migration"
  printf 'restore=passed\nauth_users=%s\nportal_users=%s\nproducts=%s\norders=%s\norder_history=%s\naudit_events=%s\nalembic_head=%s\nmedia=skipped\n' \
    "$identities" "$users" "$products" "$orders" "$history" "$audits" "$migration" > "$report_file"
  exit 0
fi

docker compose -f "$compose_file" down --volumes --remove-orphans >/dev/null 2>&1 || true
docker compose -f "$compose_file" build test-migrate test-auth-migrate test-seed
docker compose -f "$compose_file" up -d --wait test-db test-rustfs
docker compose -f "$compose_file" run --rm --no-deps test-rustfs-init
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
orders="$(docker compose -f "$compose_file" exec -T test-db psql -U alphatrade_test -d alphatrade_restore -Atc "SELECT count(*) FROM orders WHERE order_number='E2E-RESTORE-001'")"
history="$(docker compose -f "$compose_file" exec -T test-db psql -U alphatrade_test -d alphatrade_restore -Atc "SELECT count(*) FROM order_status_history h JOIN orders o ON o.id=h.order_id WHERE o.order_number='E2E-RESTORE-001'")"
audits="$(docker compose -f "$compose_file" exec -T test-db psql -U alphatrade_test -d alphatrade_restore -Atc "SELECT count(*) FROM audit_events WHERE request_id='e2e-seed'")"
migration="$(docker compose -f "$compose_file" exec -T test-db psql -U alphatrade_test -d alphatrade_restore -Atc 'SELECT version_num FROM alembic_version')"

test "$users" -ge 6
test "$identities" -ge 6
test "$products" -ge 1
test "$orders" -eq 1
test "$history" -ge 1
test "$audits" -ge 1
test "$migration" = "$expected_migration"
TEST_RUSTFS_ENDPOINT="http://127.0.0.1:${TEST_RUSTFS_PORT:-59000}" \
TEST_RUSTFS_ACCESS_KEY=local-test-rustfs \
TEST_RUSTFS_SECRET_KEY=local-test-rustfs-secret \
TEST_RUSTFS_BUCKET=products \
python3 "$repo_dir/scripts/test-rustfs-roundtrip.py" > "$artifact_dir/media.txt"
printf 'restore=passed\nauth_users=%s\nportal_users=%s\nproducts=%s\norders=%s\norder_history=%s\naudit_events=%s\nalembic_head=%s\n' \
  "$identities" "$users" "$products" "$orders" "$history" "$audits" "$migration" > "$report_file"
cat "$artifact_dir/media.txt" >> "$report_file"
