#!/usr/bin/env bash
set -Eeuo pipefail

lock_file="${CI_STORAGE_LOCK_FILE:-/run/alphatrade-ci-storage-cleanup.lock}"
dind_container="${CI_DIND_CONTAINER:-alphatrade-runners-ci-dind-1}"
backup_dir="${DEPLOY_BACKUP_DIR:-/opt/ckc/deploy-backups}"
retain_count="${DEPLOY_BACKUP_RETAIN_COUNT:-5}"
max_lock_age="${CI_LOCK_MAX_AGE_SECONDS:-10800}"
prune_all="${CI_STORAGE_PRUNE_ALL:-false}"

exec 9>"$lock_file"
if ! flock -n 9; then
  echo '{"status":"skipped","reason":"maintenance already running"}'
  exit 0
fi

if [[ ! "$dind_container" =~ ^alphatrade-runners-ci-dind-[0-9]+$ ]]; then
  echo '{"status":"error","reason":"invalid CI Docker container"}' >&2
  exit 2
fi
if [[ "$prune_all" != "true" && "$prune_all" != "false" ]]; then
  echo '{"status":"error","reason":"invalid prune mode"}' >&2
  exit 2
fi

docker_cleanup="skipped"
skip_reason=""
if docker inspect "$dind_container" >/dev/null 2>&1; then
  if ! active_ids="$(docker exec "$dind_container" docker ps --quiet)"; then
    skip_reason="CI Docker daemon unavailable"
    active_ids=""
    non_lock=true
  else
    non_lock=false
  fi
  fresh_lock=false
  while IFS= read -r container_id; do
    [[ -z "$container_id" ]] && continue
    is_lock="$(docker exec "$dind_container" docker inspect --format '{{ index .Config.Labels "com.alphatrade.ci.lock" }}' "$container_id" 2>/dev/null || true)"
    if [[ "$is_lock" != "true" ]]; then
      compose_project="$(docker exec "$dind_container" docker inspect --format '{{ index .Config.Labels "com.docker.compose.project" }}' "$container_id" 2>/dev/null || true)"
      started_at="$(docker exec "$dind_container" docker inspect --format '{{.State.StartedAt}}' "$container_id")"
      started_epoch="$(date -d "$started_at" +%s 2>/dev/null || printf '0')"
      age=$(( $(date +%s) - started_epoch ))
      if [[ "$compose_project" =~ ^alphatrade-(ci-|test$) ]] && (( started_epoch > 0 && age > max_lock_age )); then
        docker exec "$dind_container" docker rm --force "$container_id" >/dev/null
      else
        non_lock=true
      fi
      continue
    fi
    started_at="$(docker exec "$dind_container" docker inspect --format '{{.State.StartedAt}}' "$container_id")"
    started_epoch="$(date -d "$started_at" +%s 2>/dev/null || printf '0')"
    age=$(( $(date +%s) - started_epoch ))
    if (( started_epoch > 0 && age > max_lock_age )); then
      docker exec "$dind_container" docker rm --force "$container_id" >/dev/null
    else
      fresh_lock=true
    fi
  done <<< "$active_ids"

  if [[ "$non_lock" == true || "$fresh_lock" == true ]]; then
    [[ -n "$skip_reason" ]] || skip_reason="active CI workload"
  else
    if [[ "$prune_all" == "true" ]]; then
      docker exec "$dind_container" docker container prune -f >/dev/null
      docker exec "$dind_container" docker network prune -f >/dev/null
    else
      docker exec "$dind_container" docker container prune -f --filter until=24h >/dev/null
      docker exec "$dind_container" docker network prune -f --filter until=24h >/dev/null
    fi
    docker exec "$dind_container" docker volume prune -a -f --filter 'label!=com.alphatrade.ci.preserve=true' >/dev/null
    if [[ "$prune_all" == "true" ]]; then
      docker exec "$dind_container" docker image prune -a -f >/dev/null
      docker exec "$dind_container" docker builder prune -a -f >/dev/null
    else
      docker exec "$dind_container" docker image prune -a -f --filter until=24h >/dev/null
      docker exec "$dind_container" docker builder prune -a -f --filter until=24h --keep-storage 10GB >/dev/null
    fi
    docker_cleanup="success"
  fi
else
  skip_reason="CI Docker daemon unavailable"
fi

if backup_result="$(/opt/ckc/scripts/prune-deploy-backups.sh "$backup_dir" "$retain_count")"; then
  :
else
  backup_result='{"status":"error"}'
fi
printf '{"status":"success","dockerCleanup":"%s","skipReason":"%s","backupRetention":%s}\n' \
  "$docker_cleanup" "$skip_reason" "${backup_result:-null}"
