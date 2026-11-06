#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

release_sha="${1:?release SHA is required}"
app_dir="${ALPHATRADE_APP_DIR:-/opt/ckc}"
backup_env_file="${BACKUP_ENV_FILE:-/etc/ckc-backup.env}"
systemctl_bin="${SYSTEMCTL_BIN:-/usr/bin/systemctl}"

if (( EUID != 0 )); then
  echo "Run the post-release Recovery Point workflow as root." >&2
  exit 2
fi

if [[ -n "${BACKUP_STATUS_DIR:-}" ]]; then
  status_dir="$BACKUP_STATUS_DIR"
else
  status_dir="$(BACKUP_ENV_FILE="$backup_env_file" bash -c \
    'source "$BACKUP_ENV_FILE"; printf "%s" "${BACKUP_STATUS_DIR:-/var/lib/ckc-backup}"')"
fi
mkdir -p "$status_dir"
exec 8>"$status_dir/recovery-point.lock"
chmod 0600 "$status_dir/recovery-point.lock"
flock -n 8 || {
  echo "Another release Recovery Point checkpoint is already running." >&2
  exit 1
}
deployed_commit_file="$app_dir/.deployed-commit"

if [[ ! "$release_sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "Invalid release SHA" >&2
  exit 2
fi
test "$(cat "$deployed_commit_file")" = "$release_sha"
test -r "$backup_env_file"
test -r "$app_dir/scripts/check-backup-health.py"
test -r "$app_dir/scripts/record-recovery-point.py"
test -r "$app_dir/scripts/generate-rustfs-manifest.py"
test -r "$app_dir/scripts/verify-rustfs-backup.sh"
test -r "$app_dir/scripts/verify-production-media-references.sh"

timer_units=(
  alphatrade-postgres-archive.timer
  alphatrade-media-backup.timer
  alphatrade-media-reconcile.timer
  alphatrade-backup-verify.timer
)
service_units=(
  alphatrade-postgres-archive.service
  alphatrade-media-backup.service
  alphatrade-media-reconcile.service
  alphatrade-backup-verify.service
)
active_timers=()
timers_stopped=false

restore_timers() {
  local result=$?
  set +e
  if [[ "$timers_stopped" == true ]]; then
    for timer in "${active_timers[@]}"; do
      "$systemctl_bin" start "$timer" || {
        echo "Failed to restore previously active backup timer: $timer" >&2
        result=1
      }
    done
  fi
  exit "$result"
}
trap restore_timers EXIT

for unit in "${timer_units[@]}" "${service_units[@]}"; do
  "$systemctl_bin" cat "$unit" >/dev/null
done

# Pause only timers that were active so the release checkpoint gets an
# uncontended database/media/verification window. Restore them on every exit.
for timer in "${timer_units[@]}"; do
  if "$systemctl_bin" is-active --quiet "$timer"; then
    active_timers+=("$timer")
  fi
done
timers_stopped=true
for timer in "${active_timers[@]}"; do
  "$systemctl_bin" stop "$timer"
done

backup_job_is_running() {
  local state
  state="$("$systemctl_bin" show "$1" --property=ActiveState --value)"
  case "$state" in
    active|activating|deactivating|reloading) return 0 ;;
    *) return 1 ;;
  esac
}

deadline=$((SECONDS + 7200))
while :; do
  running=false
  for unit in "${service_units[@]}"; do
    if backup_job_is_running "$unit"; then
      running=true
      break
    fi
  done
  [[ "$running" == false ]] && break
  if (( SECONDS >= deadline )); then
    echo "Timed out waiting for existing backup jobs to finish." >&2
    exit 1
  fi
  sleep 2
done

checkpoint_not_before_epoch=$(( $(date -u +%s) + 1 ))
checkpoint_not_before="$(date -u -d "@$checkpoint_not_before_epoch" +%Y-%m-%dT%H:%M:%SZ)"
while (( $(date -u +%s) < checkpoint_not_before_epoch )); do
  sleep 0.1
done
"$systemctl_bin" start alphatrade-postgres-archive.service
"$systemctl_bin" start alphatrade-media-reconcile.service

# The installed systemd unit can differ between host releases. Run both
# required verifiers explicitly so the checkpoint refreshes both freshness
# reports before the health gate.
verify_media_checkpoint() {
  # The destination manifest must describe the final reconciliation attempt.
  (
    # shellcheck disable=SC1090
    source "$backup_env_file" || exit
    : "${RCLONE_CONFIG:?RCLONE_CONFIG must be set}"
    : "${RCLONE_DEST:?RCLONE_DEST must be set}"
    env -i \
      PATH="$PATH" \
      BACKUP_STATUS_DIR="$status_dir" \
      RCLONE_CONFIG="$RCLONE_CONFIG" \
      RCLONE_DEST="$RCLONE_DEST" \
      python3 "$app_dir/scripts/generate-rustfs-manifest.py"
  ) || return
  BACKUP_ENV_FILE="$backup_env_file" BACKUP_STATUS_DIR="$status_dir" \
    "$app_dir/scripts/verify-rustfs-backup.sh" size
}

# New media can arrive while the initial full reconciliation is running. Retry
# once with a fresh full reconciliation; a second mismatch or any remaining
# verification failure still fails the checkpoint and cannot record a point.
if ! verify_media_checkpoint; then
  echo "Media verification failed; running one full reconciliation retry." >&2
  "$systemctl_bin" start alphatrade-media-reconcile.service
  verify_media_checkpoint
fi
BACKUP_STATUS_DIR="$status_dir" ALPHATRADE_APP_DIR="$app_dir" \
  "$app_dir/scripts/verify-production-media-references.sh"
BACKUP_STATUS_DIR="$status_dir" python3 "$app_dir/scripts/check-backup-health.py"

record_result="$(
  BACKUP_STATUS_DIR="$status_dir" \
    DEPLOYED_COMMIT_FILE="$deployed_commit_file" \
    RECOVERY_POINT_NOT_BEFORE="$checkpoint_not_before" \
    RECOVERY_POINT_CHECKPOINT_LOCKED=1 \
    RELEASE_SHA="$release_sha" \
    python3 "$app_dir/scripts/record-recovery-point.py"
)" || {
  printf '%s\n' "$record_result" >&2
  echo "Post-release Recovery Point was not verified; deployment health remains unchanged." >&2
  exit 1
}

recovery_id="$(printf '%s\n' "$record_result" | python3 -c '
import json
import re
import sys

result = json.load(sys.stdin)
recovery_id = result.get("recoveryPointId")
if result.get("status") != "verified" or not isinstance(recovery_id, str) or not re.fullmatch(r"RP-[0-9]{8}-[0-9]{6}", recovery_id):
    raise SystemExit("post-release Recovery Point is not verified")
print(recovery_id)
')"
printf 'Current verified Recovery Point: %s\n' "$recovery_id"

python3 - "$status_dir/recovery-points" "$release_sha" "$recovery_id" <<'PY'
import json
import re
import sys
from pathlib import Path

directory = Path(sys.argv[1])
expected_sha = sys.argv[2]
expected_id = sys.argv[3]
records = []
for path in directory.glob("RP-*.json"):
    if path.is_symlink() or not path.is_file():
        continue
    try:
        point = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        continue
    if point.get("schemaVersion") == 2 and point.get("status") == "verified" and point.get("evidenceScope") == "release_checkpoint" and re.fullmatch(
        r"RP-[0-9]{8}-[0-9]{6}", str(point.get("recoveryPointId", ""))
    ):
        records.append(point)

if not any(
    point.get("recoveryPointId") == expected_id
    and point.get("applicationReleaseSha") == expected_sha
    and point.get("database", {}).get("checksum")
    and point.get("media", {}).get("manifestChecksum")
    for point in records
):
    raise SystemExit("verified Recovery Point does not match the deployed release")
print(f"Verified Recovery Point metadata records: {len(records)} (history preserved)")
PY
