#!/usr/bin/env bash
set -Eeuo pipefail

# Append-preserving RustFS -> SharePoint backup.
# Required root-only configuration in /etc/ckc-backup.env:
#   RCLONE_CONFIG=/etc/ckc/rclone.conf
#   RCLONE_SOURCE=rustfs:products
#   RCLONE_DEST=alphatrade-sharepoint:RustFS-Backup/products
#   RCLONE_FEEDBACK_SOURCE=rustfs:feedback-private
#   RCLONE_FEEDBACK_DEST=alphatrade-sharepoint:RustFS-Backup/feedback-private
#   RCLONE_CLAIMS_SOURCE=rustfs:claims-private
#   RCLONE_CLAIMS_DEST=alphatrade-sharepoint:RustFS-Backup/claims-private
# Optional: BACKUP_STATUS_DIR, BACKUP_LOCK_FILE, RCLONE_BWLIMIT, RCLONE_TRANSFERS,
#           RCLONE_CHECKERS, RCLONE_MAX_AGE (defaults to 48h for recent mode).

mode="${1:-recent}"
case "$mode" in recent|full) ;; *) echo "usage: $0 [recent|full]" >&2; exit 2 ;; esac

env_file="${BACKUP_ENV_FILE:-/etc/ckc-backup.env}"
test -r "$env_file" || { echo "missing $env_file" >&2; exit 1; }
# shellcheck disable=SC1090
source "$env_file"
recent_max_age="${RCLONE_MAX_AGE:-48h}"
unset RCLONE_MAX_AGE
: "${RCLONE_CONFIG:?RCLONE_CONFIG must be set}"
: "${RCLONE_SOURCE:?RCLONE_SOURCE must be set}"
: "${RCLONE_DEST:?RCLONE_DEST must be set}"
: "${RCLONE_FEEDBACK_SOURCE:?RCLONE_FEEDBACK_SOURCE must be set}"
: "${RCLONE_FEEDBACK_DEST:?RCLONE_FEEDBACK_DEST must be set}"
: "${RCLONE_CLAIMS_SOURCE:?RCLONE_CLAIMS_SOURCE must be set}"
: "${RCLONE_CLAIMS_DEST:?RCLONE_CLAIMS_DEST must be set}"

status_dir="${BACKUP_STATUS_DIR:-/var/lib/ckc-backup}"
log_dir="${BACKUP_LOG_DIR:-/var/log/ckc-backup}"
lock_file="${BACKUP_LOCK_FILE:-/run/lock/alphatrade-media-backup.lock}"
mkdir -p "$status_dir" "$log_dir" "$(dirname "$lock_file")"
exec 9>"$lock_file"
flock -n 9 || { echo "another media backup is already running" >&2; exit 75; }

# Resolve only after acquiring the deployment-shared lock: resolving earlier
# could retain an address from a container replaced while waiting for the lock.
if [[ -n "${RUSTFS_CONTAINER:-}" ]]; then
  rustfs_ip="$(docker inspect --format '{{(index .NetworkSettings.Networks "ckc_default").IPAddress}}' "$RUSTFS_CONTAINER")"
  test -n "$rustfs_ip" || { echo "RustFS container has no ckc_default address" >&2; exit 1; }
  export RCLONE_CONFIG_RUSTFS_ENDPOINT="http://$rustfs_ip:9000"
fi

started_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
started_epoch="$(date +%s)"
log_file="$log_dir/rustfs-sharepoint-${mode}.log"
status_file="$status_dir/rustfs-last-success.json"

common_args=(--config "$RCLONE_CONFIG" --transfers "${RCLONE_TRANSFERS:-4}" --checkers "${RCLONE_CHECKERS:-8}" --retries "${RCLONE_RETRIES:-10}" --low-level-retries "${RCLONE_LOW_LEVEL_RETRIES:-20}" --stats 1m --log-level INFO --log-file "$log_file")
if [[ -n "${RCLONE_BWLIMIT-10M}" ]]; then common_args+=(--bwlimit "${RCLONE_BWLIMIT-10M}"); fi

if [[ "$mode" == recent ]]; then
  rclone copy "${common_args[@]}" --max-age "$recent_max_age" --no-traverse "$RCLONE_SOURCE" "$RCLONE_DEST"
  rclone copy "${common_args[@]}" --max-age "$recent_max_age" --no-traverse "$RCLONE_FEEDBACK_SOURCE" "$RCLONE_FEEDBACK_DEST"
  rclone copy "${common_args[@]}" --max-age "$recent_max_age" --no-traverse "$RCLONE_CLAIMS_SOURCE" "$RCLONE_CLAIMS_DEST"
else
  rclone copy "${common_args[@]}" "$RCLONE_SOURCE" "$RCLONE_DEST"
  rclone copy "${common_args[@]}" "$RCLONE_FEEDBACK_SOURCE" "$RCLONE_FEEDBACK_DEST"
  rclone copy "${common_args[@]}" "$RCLONE_CLAIMS_SOURCE" "$RCLONE_CLAIMS_DEST"
fi

source_json="$(rclone size --config "$RCLONE_CONFIG" --json "$RCLONE_SOURCE")"
destination_json="$(rclone size --config "$RCLONE_CONFIG" --json "$RCLONE_DEST")"
feedback_source_json="$(rclone size --config "$RCLONE_CONFIG" --json "$RCLONE_FEEDBACK_SOURCE")"
feedback_destination_json="$(rclone size --config "$RCLONE_CONFIG" --json "$RCLONE_FEEDBACK_DEST")"
claims_source_json="$(rclone size --config "$RCLONE_CONFIG" --json "$RCLONE_CLAIMS_SOURCE")"
claims_destination_json="$(rclone size --config "$RCLONE_CONFIG" --json "$RCLONE_CLAIMS_DEST")"
manifest_metadata="$(
  RCLONE_CONFIG="$RCLONE_CONFIG" \
    RCLONE_DEST="$RCLONE_DEST" \
    BACKUP_STATUS_DIR="$status_dir" \
    python3 "$(dirname "$0")/generate-rustfs-manifest.py" --emit-metadata
)"
completed_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
completed_epoch="$(date +%s)"
python3 - "$status_file" "$started_at" "$completed_at" "$mode" "$source_json" "$destination_json" "$feedback_source_json" "$feedback_destination_json" "$claims_source_json" "$claims_destination_json" "$manifest_metadata" <<'PY'
import json
import os
import re
import sys
import tempfile
from pathlib import Path

(
    path_value,
    started,
    completed,
    mode,
    source_raw,
    destination_raw,
    feedback_source_raw,
    feedback_destination_raw,
    claims_source_raw,
    claims_destination_raw,
    manifest_raw,
) = sys.argv[1:]
path = Path(path_value)
source = json.loads(source_raw)
destination = json.loads(destination_raw)
feedback_source = json.loads(feedback_source_raw)
feedback_destination = json.loads(feedback_destination_raw)
claims_source = json.loads(claims_source_raw)
claims_destination = json.loads(claims_destination_raw)
manifest = json.loads(manifest_raw)
if manifest.get("status") != "success":
    raise ValueError("manifest generator did not report success")
manifest_sha256 = manifest.get("manifestSha256")
manifest_object_count = manifest.get("objects")
if (
    not isinstance(manifest_sha256, str)
    or re.fullmatch(r"[0-9a-f]{64}", manifest_sha256) is None
):
    raise ValueError("manifest generator returned an invalid checksum")
if (
    isinstance(manifest_object_count, bool)
    or not isinstance(manifest_object_count, int)
    or manifest_object_count < 0
):
    raise ValueError("manifest generator returned an invalid object count")
payload = {
    "status": "success",
    "mode": mode,
    "startedAt": started,
    "completedAt": completed,
    "sourceObjects": source.get("count", 0),
    "sourceBytes": source.get("bytes", 0),
    "destinationObjects": destination.get("count", 0),
    "destinationBytes": destination.get("bytes", 0),
    "feedbackSourceObjects": feedback_source.get("count", 0),
    "feedbackSourceBytes": feedback_source.get("bytes", 0),
    "feedbackDestinationObjects": feedback_destination.get("count", 0),
    "feedbackDestinationBytes": feedback_destination.get("bytes", 0),
    "appendPreserving": True,
    "claimsSourceObjects": claims_source.get("count", 0),
    "claimsSourceBytes": claims_source.get("bytes", 0),
    "claimsDestinationObjects": claims_destination.get("count", 0),
    "claimsDestinationBytes": claims_destination.get("bytes", 0),
    "manifestSha256": manifest_sha256,
    "manifestObjectCount": manifest_object_count,
}
path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
temporary_path: Path | None = None
try:
    with tempfile.NamedTemporaryFile(
        mode="w",
        encoding="utf-8",
        dir=path.parent,
        prefix=f".{path.name}.",
        suffix=".tmp",
        delete=False,
    ) as temporary:
        temporary_path = Path(temporary.name)
        temporary.write(json.dumps(payload, indent=2) + "\n")
        temporary.flush()
        os.fsync(temporary.fileno())
    os.chmod(temporary_path, 0o600)
    os.replace(temporary_path, path)
    directory_fd = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(directory_fd)
    finally:
        os.close(directory_fd)
finally:
    if temporary_path is not None:
        temporary_path.unlink(missing_ok=True)
PY
BACKUP_STATUS_DIR="$status_dir" python3 "$(dirname "$0")/record-recovery-point.py" || true
echo "[$completed_at] RustFS SharePoint $mode backup succeeded in $((completed_epoch - started_epoch))s" >> "$log_file"
