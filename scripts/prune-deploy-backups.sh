#!/usr/bin/env bash
set -Eeuo pipefail

backup_dir="${1:?backup directory is required}"
retain_count="${2:-1}"

if [[ ! "$retain_count" =~ ^[0-9]+$ ]] || (( retain_count < 1 || retain_count > 50 )); then
  echo '{"status":"error","reason":"invalid retention count"}' >&2
  exit 2
fi

if [[ ! -d "$backup_dir" ]] || [[ -L "$backup_dir" ]]; then
  echo '{"status":"error","reason":"unsafe backup directory"}' >&2
  exit 2
fi

backup_dir="$(cd "$backup_dir" && pwd -P)"
case "$backup_dir" in
  /opt/ckc/deploy-backups|/tmp/alphatrade-deploy-backups-test-*|/private/tmp/alphatrade-deploy-backups-test-*) ;;
  *)
    echo '{"status":"error","reason":"backup directory is not allowlisted"}' >&2
    exit 2
    ;;
esac

backups=()
while IFS= read -r backup; do
  backups+=("$backup")
done < <(python3 - "$backup_dir" <<'PY'
import pathlib
import re
import sys

root = pathlib.Path(sys.argv[1])
pattern = re.compile(r"^pre-[0-9a-f]{40}\.tar\.gz$")
candidates = [path for path in root.iterdir() if path.is_file() and not path.is_symlink() and pattern.fullmatch(path.name)]
for path in sorted(candidates, key=lambda item: item.stat().st_mtime, reverse=True):
    print(path)
PY
)

removed=0
preserved=0
for backup in "${backups[@]}"; do
  filename="$(basename "$backup")"
  if [[ ! "$filename" =~ ^pre-[0-9a-f]{40}\.tar\.gz$ ]] || [[ -L "$backup" ]]; then
    continue
  fi
  if (( preserved < retain_count )); then
    preserved=$((preserved + 1))
    continue
  fi
  rm -- "$backup"
  removed=$((removed + 1))
done

printf '{"status":"success","preserved":%d,"removed":%d}\n' "$preserved" "$removed"
