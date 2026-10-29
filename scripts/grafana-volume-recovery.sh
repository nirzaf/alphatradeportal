#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
recovery_image="python:3.15.0-alpine@sha256:2699b90f4d562a22e2dd076c82f964032f64814204bff36d271a54ba4cc2c7e2"

usage() {
  echo "Usage: $0 prepare | backup|restore|preflight <docker-volume-name> <archive.tar.gz>" >&2
  exit 2
}

if [[ $# -eq 1 && "$1" == prepare ]]; then
  command -v docker >/dev/null || { echo "Docker is required" >&2; exit 2; }
  docker pull "$recovery_image"
  exit 0
fi

[[ $# -eq 3 ]] || usage
mode="$1"
volume_name="$2"
archive_input="$3"
[[ "$mode" == backup || "$mode" == restore || "$mode" == preflight ]] || usage
[[ "$volume_name" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$ ]] || usage
[[ "$archive_input" == /* && "$archive_input" == *.tar.gz ]] || usage

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
archive_dir_input="$(dirname "$archive_input")"
archive_name="$(basename "$archive_input")"
mkdir -p "$archive_dir_input"
[[ ! -L "$archive_dir_input" ]] || { echo "Grafana archive directory must not be a symlink" >&2; exit 2; }
archive_dir="$(cd "$archive_dir_input" && pwd -P)"
archive_path="$archive_dir/$archive_name"
checksum_path="$archive_path.sha256"

command -v docker >/dev/null || { echo "Docker is required" >&2; exit 2; }
docker volume inspect "$volume_name" >/dev/null

assert_volume_stopped() {
  local running_ids
  running_ids="$(docker ps --quiet --filter "volume=$volume_name")"
  if [[ -n "$running_ids" ]]; then
    echo "Grafana volume $volume_name is mounted by a running container; refusing recovery operation" >&2
    exit 2
  fi
}

run_helper() {
  local -a docker_args=()
  while [[ $# -gt 0 && "$1" != -- ]]; do
    docker_args+=("$1")
    shift
  done
  [[ $# -gt 0 ]] || { echo "Grafana recovery helper arguments are incomplete" >&2; exit 2; }
  shift
  docker run --rm --pull=never --network none --user 0:0 "${docker_args[@]}" \
    -v "$script_dir/grafana-volume-archive.py:/helper.py:ro" \
    "$recovery_image" python3 /helper.py "$@"
}

create_archive() {
  local archive_basename="$1"
  local allow_missing="${2:-false}"
  if [[ "$allow_missing" == true ]]; then
    run_helper \
      -v "$volume_name:/source:ro" \
      -v "$archive_dir:/backups" \
      -- create /source "/backups/$archive_basename" --allow-missing-database
  else
    run_helper \
      -v "$volume_name:/source:ro" \
      -v "$archive_dir:/backups" \
      -- create /source "/backups/$archive_basename"
  fi
}

if [[ "$mode" == backup ]]; then
  [[ ! -e "$archive_path" && ! -e "$checksum_path" ]] || {
    echo "Grafana archive already exists; refusing to overwrite it" >&2
    exit 2
  }
  docker volume inspect "$volume_name" >/dev/null
  assert_volume_stopped
  mkdir -p -m 700 "$archive_dir"
  chmod 700 "$archive_dir"
  create_archive "$archive_name"
  run_helper -v "$archive_dir:/backups:ro" -- verify "/backups/$archive_name"
  echo "Grafana pre-upgrade backup verified: $archive_path"
  exit 0
fi

if [[ "$mode" == preflight ]]; then
  assert_volume_stopped
  chmod 700 "$archive_dir"
  run_helper \
    -v "$volume_name:/source:ro" \
    -v "$archive_dir:/backups:ro" \
    -- preflight /source /backups
  exit 0
fi

[[ -f "$archive_path" && ! -L "$archive_path" ]] || {
  echo "Grafana restore archive is missing or is a symlink" >&2
  exit 2
}
[[ -f "$checksum_path" && ! -L "$checksum_path" ]] || {
  echo "Grafana restore checksum is missing or is a symlink" >&2
  exit 2
}
assert_volume_stopped
run_helper -v "$archive_dir:/backups:ro" -- verify "/backups/$archive_name"

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
failed_archive_name="failed-${archive_name%.tar.gz}-${timestamp}-$$.tar.gz"
failed_archive_path="$archive_dir/$failed_archive_name"
[[ ! -e "$failed_archive_path" && ! -e "$failed_archive_path.sha256" ]] || {
  echo "Grafana failed-state archive already exists" >&2
  exit 2
}
create_archive "$failed_archive_name" true

staging_volume="grafana-restore-$(date -u +%Y%m%d%H%M%S)-$$"
(( ${#staging_volume} <= 64 )) || { echo "Grafana restore staging volume name is too long" >&2; exit 2; }
if docker volume inspect "$staging_volume" >/dev/null 2>&1; then
  echo "Grafana restore staging volume already exists; refusing to reuse it" >&2
  exit 2
fi
docker volume create "$staging_volume" >/dev/null
staging_created=true
cleanup_staging() {
  if [[ "${staging_created:-false}" == true ]]; then
    docker volume rm "$staging_volume" >/dev/null 2>&1 || true
  fi
}
trap cleanup_staging EXIT

run_helper \
  -v "$staging_volume:/target" \
  -v "$archive_dir:/backups:ro" \
  -- extract "/backups/$archive_name" /target
run_helper \
  -v "$staging_volume:/source:ro" \
  -v "$volume_name:/target" \
  -- replace /source /target

docker volume rm "$staging_volume" >/dev/null
staging_created=false
trap - EXIT
echo "Grafana volume restored from $archive_path; failed-state snapshot preserved at $failed_archive_path"
