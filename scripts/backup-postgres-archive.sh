#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

# Historical encrypted PostgreSQL archive. This complements, rather than
# replaces, the Neon warm recovery copy.
env_file="${BACKUP_ENV_FILE:-/etc/ckc-backup.env}"
test -r "$env_file" || { echo "missing $env_file" >&2; exit 1; }
# shellcheck disable=SC1090
source "$env_file"
unset RCLONE_MAX_AGE
: "${AGE_RECIPIENT:?AGE_RECIPIENT must be set to an off-host public key}"
: "${RCLONE_CONFIG:?RCLONE_CONFIG must be set}"
: "${RCLONE_DB_DEST:?RCLONE_DB_DEST must be set, e.g. alphatrade-sharepoint:Database-Backups/hourly}"

status_dir="${BACKUP_STATUS_DIR:-/var/lib/ckc-backup}"
archive_dir="${BACKUP_ARCHIVE_DIR:-/var/lib/ckc-backup/postgres}"
hourly_dir="$archive_dir/hourly"
daily_dir="$archive_dir/daily"
weekly_dir="$archive_dir/weekly"
monthly_dir="$archive_dir/monthly"
mkdir -p "$status_dir" "$hourly_dir" "$daily_dir" "$weekly_dir" "$monthly_dir"
exec 9>"${POSTGRES_BACKUP_LOCK_FILE:-/run/lock/alphatrade-db-backup.lock}"
flock -n 9 || { echo "another database backup is already running" >&2; exit 75; }

stamp="$(date -u +%Y%m%d-%H%M%S)"
dump="$hourly_dir/alphatrade-${stamp}.dump"
encrypted="$dump.age"
# Never retain a plaintext database dump after any failure.
trap 'rm -f "$dump"' EXIT

upload_archive() {
  local destination="${1%/}"
  rclone copyto --config "$RCLONE_CONFIG" "$encrypted" "$destination/$(basename "$encrypted")"
  rclone copyto --config "$RCLONE_CONFIG" "$encrypted.sha256" "$destination/$(basename "$encrypted.sha256")"
  local remote_checksum
  remote_checksum="$(rclone cat --config "$RCLONE_CONFIG" "$destination/$(basename "$encrypted")" | sha256sum | awk '{print $1}')"
  test "$remote_checksum" = "$checksum" || { echo "Remote database archive checksum mismatch" >&2; return 1; }
}

read_database_migration_head() {
  local head
  if ! head="$(docker exec alphatrade-db psql -U alphatrade -d alphatrade -Atqc \
    'SELECT version_num FROM alembic_version' 2>/dev/null)"; then
    echo "Could not read the live PostgreSQL Alembic revision" >&2
    return 1
  fi
  if [[ ! "$head" =~ ^[0-9]{3}_[a-z0-9_]+$ ]]; then
    echo "Live PostgreSQL returned an invalid or non-singular Alembic revision" >&2
    return 1
  fi
  printf '%s' "$head"
}

# Bind the reported schema to the database being archived, rather than the
# checked-out application source (which can intentionally lag during a
# recovery-controlled post-schema activation). Re-read after pg_dump and fail
# closed if a migration changed the revision while the archive was produced.
migration_head_before="$(read_database_migration_head)"
docker exec alphatrade-db pg_dump -U alphatrade -d alphatrade -Fc --no-owner --no-privileges > "$dump"
test -s "$dump"
migration_head_after="$(read_database_migration_head)"
if [[ "$migration_head_before" != "$migration_head_after" ]]; then
  echo "Live PostgreSQL Alembic revision changed during archive; refusing to publish backup status" >&2
  exit 1
fi
migration_head="$migration_head_after"
age -r "$AGE_RECIPIENT" -o "$encrypted" "$dump"
rm -f "$dump"
checksum="$(sha256sum "$encrypted" | awk '{print $1}')"
printf '%s  %s\n' "$checksum" "$encrypted" > "$encrypted.sha256"
upload_archive "$RCLONE_DB_DEST"
# Publish success only after both files exist off-host and ciphertext matches.
status_file="$(mktemp "$status_dir/.postgres-success.XXXXXX")"
printf '{"status":"success","completedAt":"%s","sha256":"%s","archiveAvailable":true,"migrationHead":"%s"}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$checksum" "$migration_head" > "$status_file"
mv "$status_file" "$status_dir/postgres-last-success.json"
BACKUP_STATUS_DIR="$status_dir" python3 "$(dirname "$0")/record-recovery-point.py" || true

# Promote the same immutable encrypted artifact into retention tiers. Each
# tier is optional and only runs when its destination is configured.
hour="$(date -u +%H)"; day="$(date -u +%d)"; weekday="$(date -u +%u)"
if [[ "$hour" == 00 ]]; then
  cp "$encrypted" "$encrypted.sha256" "$daily_dir/"
  [[ -n "${RCLONE_DB_DAILY_DEST:-}" ]] && upload_archive "$RCLONE_DB_DAILY_DEST"
fi
if [[ "$hour" == 00 && "$weekday" == 1 ]]; then
  cp "$encrypted" "$encrypted.sha256" "$weekly_dir/"
  [[ -n "${RCLONE_DB_WEEKLY_DEST:-}" ]] && upload_archive "$RCLONE_DB_WEEKLY_DEST"
fi
if [[ "$hour" == 00 && "$day" == 01 ]]; then
  cp "$encrypted" "$encrypted.sha256" "$monthly_dir/"
  [[ -n "${RCLONE_DB_MONTHLY_DEST:-}" ]] && upload_archive "$RCLONE_DB_MONTHLY_DEST"
fi
find "$hourly_dir" -type f -name '*.age*' -mtime +"${HOURLY_RETENTION_DAYS:-2}" -delete
find "$daily_dir" -type f -name '*.age*' -mtime +"${DAILY_RETENTION_DAYS:-30}" -delete
find "$weekly_dir" -type f -name '*.age*' -mtime +"${WEEKLY_RETENTION_DAYS:-84}" -delete
find "$monthly_dir" -type f -name '*.age*' -mtime +"${MONTHLY_RETENTION_DAYS:-370}" -delete
