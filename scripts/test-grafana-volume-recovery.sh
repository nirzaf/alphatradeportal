#!/usr/bin/env bash
set -Eeuo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
old_image="grafana/grafana:11.2.0@sha256:408afb9726de5122b00a2576763a8a57a3c86d5b0eff5305bc994ceb3eb96c3f"
new_image="grafana/grafana:13.2.5@sha256:9f7aa1e1e3246aade5792d35a738049f7f32f89cd51d1956cf426a4e86268a84"
helper_image="python:3.15.0-alpine@sha256:2699b90f4d562a22e2dd076c82f964032f64814204bff36d271a54ba4cc2c7e2"
timeout_seconds="${GRAFANA_RECOVERY_TIMEOUT_SECONDS:-180}"
run_tag="$(date -u +%Y%m%dT%H%M%SZ)-$$"
prefix="alphatrade-grafana-recovery-drill-$run_tag"
volume_name="$prefix-data"
old_container="$prefix-old"
new_container="$prefix-new"
lock_container="$prefix-maintenance-lock"
archive_dir="$repo_dir/test-artifacts/grafana-recovery/$prefix"
archive_path="$archive_dir/preupgrade.tar.gz"
admin_user="admin"
admin_password="GrafanaRecoveryDrill-2026!"
folder_uid="grafana-recovery-drill-folder"
original_dashboard_uid="grafana-recovery-drill-dashboard"
probe_dashboard_uid="grafana-postupgrade-probe"
old_url=""
new_url=""
test_succeeded=false

if [[ ! "$run_tag" =~ ^[0-9TZ-]+-[0-9]+$ ]]; then
  echo "Invalid Grafana recovery test suffix" >&2
  exit 2
fi
if docker volume inspect "$volume_name" >/dev/null 2>&1 \
  || docker container inspect "$old_container" >/dev/null 2>&1 \
  || docker container inspect "$new_container" >/dev/null 2>&1 \
  || docker container inspect "$lock_container" >/dev/null 2>&1; then
  echo "Grafana recovery drill resource name already exists" >&2
  exit 2
fi

cleanup() {
  exit_code=$?
  set +e
  for container in "$old_container" "$new_container" "$lock_container"; do
    if docker container inspect "$container" >/dev/null 2>&1; then
      docker rm --force "$container" >/dev/null 2>&1
    fi
  done
  if docker volume inspect "$volume_name" >/dev/null 2>&1; then
    docker volume rm "$volume_name" >/dev/null 2>&1
  fi
  if [[ "$test_succeeded" == true ]]; then
    rm -rf "$archive_dir"
  else
    echo "Grafana recovery drill evidence, if created, remains under $archive_dir" >&2
  fi
  exit "$exit_code"
}
trap cleanup EXIT

ensure_image() {
  local image="$1"
  if ! docker image inspect "$image" >/dev/null 2>&1; then
    docker pull "$image"
  fi
}

ensure_image "$old_image"
ensure_image "$new_image"
ensure_image "$helper_image"
docker volume create "$volume_name" >/dev/null
docker run --detach --pull=missing \
  --name "$lock_container" \
  --label com.alphatrade.ci.lock=true \
  alpine:3.21@sha256:ee16d92f96db08d9d2d07da48555a27f3a69d8f0759021dbc601195ed0d2b5bd \
  sh -c 'while :; do sleep 60; done' >/dev/null
mkdir -p -m 700 "$archive_dir"

start_grafana() {
  local image="$1"
  local container="$2"
  docker run --detach --pull=never \
    --name "$container" \
    --publish 127.0.0.1::3000 \
    --env "GF_SECURITY_ADMIN_USER=$admin_user" \
    --env "GF_SECURITY_ADMIN_PASSWORD=$admin_password" \
    --env GF_USERS_ALLOW_SIGN_UP=false \
    --env GF_AUTH_ANONYMOUS_ENABLED=false \
    --env GF_LOG_LEVEL=warn \
    --volume "$volume_name:/var/lib/grafana" \
    "$image" >/dev/null
  local port
  port="$(docker port "$container" 3000/tcp | awk -F: 'END { print $NF }')"
  [[ "$port" =~ ^[0-9]+$ ]] || { echo "Could not resolve the isolated Grafana port" >&2; return 1; }
  printf 'http://127.0.0.1:%s' "$port"
}

wait_for_grafana() {
  local url="$1"
  local attempt
  for ((attempt = 1; attempt <= timeout_seconds; attempt++)); do
    if curl --fail --silent --show-error --max-time 3 "$url/api/health" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  echo "Grafana did not become healthy within ${timeout_seconds}s" >&2
  return 1
}

assert_dashboard() {
  local url="$1"
  local uid="$2"
  local expected_title="$3"
  curl --fail --silent --show-error --max-time 10 \
    --user "$admin_user:$admin_password" "$url/api/dashboards/uid/$uid" \
    | python3 -c 'import json, sys; data=json.load(sys.stdin); expected=sys.argv[1]; actual=data["dashboard"]["title"]; assert actual == expected, f"expected {expected!r}, got {actual!r}"' "$expected_title"
}

assert_folder() {
  local url="$1"
  curl --fail --silent --show-error --max-time 10 \
    --user "$admin_user:$admin_password" "$url/api/folders/$folder_uid" \
    | python3 -c 'import json, sys; data=json.load(sys.stdin); assert data["title"] == "Recovery Drill Folder"'
}

create_folder_and_dashboard() {
  local url="$1"
  local folder_json dashboard_json
  folder_json='{"uid":"grafana-recovery-drill-folder","title":"Recovery Drill Folder"}'
  dashboard_json='{"dashboard":{"id":null,"uid":"grafana-recovery-drill-dashboard","title":"Recovery Drill Dashboard","schemaVersion":39,"version":0,"panels":[]},"folderUid":"grafana-recovery-drill-folder","overwrite":false}'
  curl --fail --silent --show-error --max-time 10 \
    --user "$admin_user:$admin_password" \
    --header 'Content-Type: application/json' \
    --request POST --data "$folder_json" "$url/api/folders" >/dev/null
  curl --fail --silent --show-error --max-time 10 \
    --user "$admin_user:$admin_password" \
    --header 'Content-Type: application/json' \
    --request POST --data "$dashboard_json" "$url/api/dashboards/db" >/dev/null
}

create_post_upgrade_probe() {
  local url="$1"
  local dashboard_json
  dashboard_json='{"dashboard":{"id":null,"uid":"grafana-postupgrade-probe","title":"Post Upgrade Rollback Probe","schemaVersion":39,"version":0,"panels":[]},"folderUid":"grafana-recovery-drill-folder","overwrite":false}'
  curl --fail --silent --show-error --max-time 10 \
    --user "$admin_user:$admin_password" \
    --header 'Content-Type: application/json' \
    --request POST --data "$dashboard_json" "$url/api/dashboards/db" >/dev/null
}

assert_dashboard_absent() {
  local url="$1"
  local status
  status="$(curl --silent --show-error --max-time 10 --output /dev/null --write-out '%{http_code}' \
    --user "$admin_user:$admin_password" "$url/api/dashboards/uid/$probe_dashboard_uid")"
  [[ "$status" == 404 ]] || { echo "Post-upgrade dashboard remained after restore (HTTP $status)" >&2; return 1; }
}

old_url="$(start_grafana "$old_image" "$old_container")"
wait_for_grafana "$old_url"
create_folder_and_dashboard "$old_url"
assert_folder "$old_url"
assert_dashboard "$old_url" "$original_dashboard_uid" "Recovery Drill Dashboard"
docker stop "$old_container" >/dev/null

bash "$repo_dir/scripts/grafana-volume-recovery.sh" preflight "$volume_name" "$archive_path"
bash "$repo_dir/scripts/grafana-volume-recovery.sh" backup "$volume_name" "$archive_path"

new_url="$(start_grafana "$new_image" "$new_container")"
wait_for_grafana "$new_url"
assert_folder "$new_url"
assert_dashboard "$new_url" "$original_dashboard_uid" "Recovery Drill Dashboard"
create_post_upgrade_probe "$new_url"
assert_dashboard "$new_url" "$probe_dashboard_uid" "Post Upgrade Rollback Probe"
docker stop "$new_container" >/dev/null

bash "$repo_dir/scripts/grafana-volume-recovery.sh" restore "$volume_name" "$archive_path"

docker rm "$old_container" "$new_container" >/dev/null
old_url="$(start_grafana "$old_image" "$old_container")"
wait_for_grafana "$old_url"
assert_folder "$old_url"
assert_dashboard "$old_url" "$original_dashboard_uid" "Recovery Drill Dashboard"
assert_dashboard_absent "$old_url"

test -s "$archive_path"
test -s "$archive_path.sha256"
[[ -n "$(find "$archive_dir" -maxdepth 1 -name 'failed-*.tar.gz' -print -quit)" ]]
test_succeeded=true
printf 'Grafana volume backup/restore rehearsal passed: Grafana 11.2.0 -> 13.2.5 -> restored 11.2.0; SQLite database, folder, and pre-upgrade dashboard verified; post-upgrade probe absent after restore.\n'
