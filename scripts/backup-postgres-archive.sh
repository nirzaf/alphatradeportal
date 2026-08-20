#!/usr/bin/env bash
set -Eeuo pipefail

# Historical encrypted PostgreSQL archive. This complements, rather than
# replaces, the Neon warm recovery copy.
env_file="${BACKUP_ENV_FILE:-/etc/ckc-backup.env}"
test -r "$env_file" || { echo "missing $env_file" >&2; exit 1; }
# shellcheck disable=SC1090
source "$env_file"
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
exec 9>"${BACKUP_LOCK_FILE:-/run/lock/alphatrade-db-backup.lock}"
flock -n 9 || { echo "another database backup is already running" >&2; exit 75; }

stamp="$(date -u +%Y%m%d-%H%M%S)"
dump="$hourly_dir/alphatrade-${stamp}.dump"
encrypted="$dump.age"
docker exec alphatrade-db pg_dump -U alphatrade -d alphatrade -Fc --no-owner --no-privileges > "$dump"
test -s "$dump"
age -r "$AGE_RECIPIENT" -o "$encrypted" "$dump"
rm -f "$dump"
sha256sum "$encrypted" > "$encrypted.sha256"
printf '{"status":"success","completedAt":"%s","archive":"%s"}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$encrypted" > "$status_dir/postgres-last-success.json"
rclone copy --config "$RCLONE_CONFIG" "$encrypted" "$encrypted.sha256" "$RCLONE_DB_DEST"

# Promote the same immutable encrypted artifact into retention tiers. Each
# tier is optional and only runs when its destination is configured.
hour="$(date -u +%H)"; day="$(date -u +%d)"; weekday="$(date -u +%u)"
if [[ "$hour" == 00 ]]; then
  cp "$encrypted" "$encrypted.sha256" "$daily_dir/"
  [[ -n "${RCLONE_DB_DAILY_DEST:-}" ]] && rclone copy --config "$RCLONE_CONFIG" "$encrypted" "$encrypted.sha256" "$RCLONE_DB_DAILY_DEST"
fi
if [[ "$hour" == 00 && "$weekday" == 1 ]]; then
  cp "$encrypted" "$encrypted.sha256" "$weekly_dir/"
  [[ -n "${RCLONE_DB_WEEKLY_DEST:-}" ]] && rclone copy --config "$RCLONE_CONFIG" "$encrypted" "$encrypted.sha256" "$RCLONE_DB_WEEKLY_DEST"
fi
if [[ "$hour" == 00 && "$day" == 01 ]]; then
  cp "$encrypted" "$encrypted.sha256" "$monthly_dir/"
  [[ -n "${RCLONE_DB_MONTHLY_DEST:-}" ]] && rclone copy --config "$RCLONE_CONFIG" "$encrypted" "$encrypted.sha256" "$RCLONE_DB_MONTHLY_DEST"
fi
find "$hourly_dir" -type f -name '*.age*' -mtime +"${HOURLY_RETENTION_DAYS:-2}" -delete
find "$daily_dir" -type f -name '*.age*' -mtime +"${DAILY_RETENTION_DAYS:-30}" -delete
find "$weekly_dir" -type f -name '*.age*' -mtime +"${WEEKLY_RETENTION_DAYS:-84}" -delete
find "$monthly_dir" -type f -name '*.age*' -mtime +"${MONTHLY_RETENTION_DAYS:-370}" -delete
