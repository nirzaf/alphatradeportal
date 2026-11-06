#!/usr/bin/env bash
set -Eeuo pipefail

mode="${1:-size}"
case "$mode" in size|download) ;; *) echo "usage: $0 [size|download]" >&2; exit 2 ;; esac
env_file="${BACKUP_ENV_FILE:-/etc/ckc-backup.env}"
test -r "$env_file" || { echo "missing $env_file" >&2; exit 1; }
# shellcheck disable=SC1090
source "$env_file"
unset RCLONE_MAX_AGE
: "${RCLONE_CONFIG:?RCLONE_CONFIG must be set}"
: "${RCLONE_SOURCE:?RCLONE_SOURCE must be set}"
: "${RCLONE_DEST:?RCLONE_DEST must be set}"
: "${RCLONE_FEEDBACK_SOURCE:?RCLONE_FEEDBACK_SOURCE must be set}"
: "${RCLONE_FEEDBACK_DEST:?RCLONE_FEEDBACK_DEST must be set}"
: "${RCLONE_CLAIMS_SOURCE:?RCLONE_CLAIMS_SOURCE must be set}"
: "${RCLONE_CLAIMS_DEST:?RCLONE_CLAIMS_DEST must be set}"

if [[ -n "${RUSTFS_CONTAINER:-}" ]]; then
  rustfs_ip="$(docker inspect --format '{{(index .NetworkSettings.Networks "ckc_default").IPAddress}}' "$RUSTFS_CONTAINER")"
  test -n "$rustfs_ip" || { echo "RustFS container has no ckc_default address" >&2; exit 1; }
  export RCLONE_CONFIG_RUSTFS_ENDPOINT="http://$rustfs_ip:9000"
fi

status_dir="${BACKUP_STATUS_DIR:-/var/lib/ckc-backup}"
log_dir="${BACKUP_LOG_DIR:-/var/log/ckc-backup}"
mkdir -p "$status_dir" "$log_dir"
log_file="$log_dir/rustfs-verify.log"
args=(--config "$RCLONE_CONFIG" --one-way --log-level INFO --log-file "$log_file")
if [[ "$mode" == download ]]; then args+=(--download); else args+=(--size-only); fi
rclone check "${args[@]}" "$RCLONE_SOURCE" "$RCLONE_DEST"
rclone check "${args[@]}" "$RCLONE_FEEDBACK_SOURCE" "$RCLONE_FEEDBACK_DEST"
rclone check "${args[@]}" "$RCLONE_CLAIMS_SOURCE" "$RCLONE_CLAIMS_DEST"
manifest_metadata="$(
  RCLONE_CONFIG="$RCLONE_CONFIG" \
    RCLONE_DEST="$RCLONE_DEST" \
    BACKUP_STATUS_DIR="$status_dir" \
    python3 "$(dirname "$0")/generate-rustfs-manifest.py" --emit-metadata
)"
now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
python3 - "$status_dir/verification-last-success.json" "$status_dir/rustfs-last-success.json" "$now" "$mode" "$manifest_metadata" <<'PY'
import json, pathlib, sys
path, media_path, completed, mode, metadata_raw = sys.argv[1:]
metadata = json.loads(metadata_raw)
media = json.loads(pathlib.Path(media_path).read_text(encoding="utf-8"))
manifest = metadata.get("manifestSha256")
if (
    metadata.get("status") != "success"
    or not isinstance(manifest, str)
    or media.get("manifestSha256") != manifest
):
    raise SystemExit("verified media manifest changed during backup verification")
pathlib.Path(path).write_text(json.dumps({"status":"success","mode":mode,"completedAt":completed,"manifestSha256":manifest,"missing":0}, indent=2) + "\n", encoding="utf-8")
PY
BACKUP_STATUS_DIR="$status_dir" python3 "$(dirname "$0")/record-recovery-point.py" || true
echo "[$now] RustFS SharePoint $mode verification succeeded" >> "$log_file"
