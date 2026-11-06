#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

app_container="${BACKUP_APP_CONTAINER:-alphatrade-app}"
app_dir="${ALPHATRADE_APP_DIR:-/opt/ckc}"
status_dir="${BACKUP_STATUS_DIR:-/var/lib/ckc-backup}"
lock_file="${MEDIA_REFERENCE_LOCK_FILE:-/run/lock/alphatrade-media-reference-verification.lock}"

test "$app_dir" = "/opt/ckc" || {
  echo "Expected the deployed AlphaTrade checkout at /opt/ckc." >&2
  exit 2
}
test -r "$app_dir/scripts/verify-media-references.py"
test -r "$app_dir/scripts/record-recovery-point.py"
install -d -o root -g root -m 0700 "$status_dir" "$(dirname "$lock_file")"
exec 9>"$lock_file"
flock -n 9 || {
  echo "media-reference verification is already running" >&2
  exit 75
}

host_tmp="$(mktemp -d "$status_dir/.media-reference-verification.XXXXXX")"
remote_tmp="/tmp/$(basename "$host_tmp")"
pending_status="$status_dir/.media-reference-last-success.$$.json"
manifest_sha256="$(python3 - "$status_dir/rustfs-last-success.json" <<'PY'
import json
import re
import sys
from pathlib import Path

report = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
value = report.get("manifestSha256")
if not isinstance(value, str) or not re.fullmatch(r"[0-9a-f]{64}", value):
    raise SystemExit("media backup manifest is unavailable")
print(value)
PY
)"

cleanup() {
  docker exec "$app_container" rm -rf -- "$remote_tmp" >/dev/null 2>&1 || true
  rm -f "$pending_status"
  rm -rf "$host_tmp"
}
trap cleanup EXIT

docker exec "$app_container" mkdir -m 0700 "$remote_tmp"
docker cp "$app_dir/scripts/verify-media-references.py" \
  "$app_container:$remote_tmp/verify-media-references.py" >/dev/null
docker cp "$app_dir/scripts/record-recovery-point.py" \
  "$app_container:$remote_tmp/record-recovery-point.py" >/dev/null

verify_exit=0
docker exec -e "BACKUP_STATUS_DIR=$remote_tmp" \
  -e "MEDIA_MANIFEST_SHA256=$manifest_sha256" "$app_container" \
  python3 "$remote_tmp/verify-media-references.py" \
  --status-file "$remote_tmp/media-reference-last-success.json" \
  >"$host_tmp/verifier-output.json" 2>&1 || verify_exit=$?

docker cp "$app_container:$remote_tmp/media-reference-last-success.json" \
  "$host_tmp/report.json" >/dev/null

python3 - "$host_tmp/report.json" "$status_dir/rustfs-last-success.json" "$verify_exit" "$manifest_sha256" <<'PY'
import json
import re
import sys
from pathlib import Path

report = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
media = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8"))
verify_exit = int(sys.argv[3])
manifest_sha256 = sys.argv[4]
missing = report.get("missing", [])
unresolved = report.get("unresolved", [])
if (
    report.get("status") != "success"
    or verify_exit != 0
    or not re.fullmatch(r"[0-9a-f]{64}", manifest_sha256)
    or report.get("manifestSha256") != manifest_sha256
    or media.get("manifestSha256") != manifest_sha256
):
    print(
        "Media-reference verification failed: "
        f"missing={len(missing)} unresolved={len(unresolved)}",
        file=sys.stderr,
    )
    raise SystemExit(1)
print(
    "Media-reference verification passed: "
    f"references={report.get('databaseReferences', 0)} "
    f"objects={report.get('rustfsReferencedObjects', 0)}"
)
PY

install -o root -g root -m 0600 "$host_tmp/report.json" "$pending_status"
mv -f "$pending_status" "$status_dir/media-reference-last-success.json"
BACKUP_STATUS_DIR="$status_dir" \
  python3 "$app_dir/scripts/record-recovery-point.py" || true
