#!/usr/bin/env bash
set -Eeuo pipefail

app_dir="${APP_DIR:-/opt/ckc}"
compose_project="${COMPOSE_PROJECT_NAME:-ckc}"

if [[ "$EUID" -ne 0 ]]; then
  echo '{"status":"error","reason":"root privileges required"}' >&2
  exit 2
fi
if [[ "$app_dir" != "/opt/ckc" || "$compose_project" != "ckc" ]]; then
  echo '{"status":"error","reason":"invalid production scope"}' >&2
  exit 2
fi

maintenance_status="success"
if ! maintenance_result="$(DEPLOY_BACKUP_RETAIN_COUNT=1 CI_STORAGE_PRUNE_ALL=false "$app_dir/scripts/cleanup-ci-storage.sh")"; then
  maintenance_status="error"
  maintenance_result='{"status":"error"}'
fi

helper_containers_removed=0
while IFS= read -r container_id; do
  [[ -z "$container_id" ]] && continue
  service_name="$(docker inspect --format '{{ index .Config.Labels "com.docker.compose.service" }}' "$container_id" 2>/dev/null || true)"
  case "$service_name" in
    migrate|auth-migrate|rustfs-init|seed|seed-auth|loki-init)
      docker rm "$container_id" >/dev/null
      helper_containers_removed=$((helper_containers_removed + 1))
      ;;
  esac
done < <(docker ps -a \
  --filter "label=com.docker.compose.project=$compose_project" \
  --filter status=exited --quiet)

dangling_images_removed=0
while IFS= read -r image_id; do
  [[ -z "$image_id" ]] && continue
  image_project="$(docker image inspect --format '{{ index .Config.Labels "com.docker.compose.project" }}' "$image_id" 2>/dev/null || true)"
  [[ "$image_project" == "$compose_project" ]] || continue
  if [[ -z "$(docker ps -a --filter "ancestor=$image_id" --quiet)" ]]; then
    docker image rm "$image_id" >/dev/null
    dangling_images_removed=$((dangling_images_removed + 1))
  fi
done < <(docker image ls --filter dangling=true --quiet | sort -u)

printf '{"status":"%s","helperContainersRemoved":%d,"danglingImagesRemoved":%d,"maintenance":%s}\n' \
  "$maintenance_status" "$helper_containers_removed" "$dangling_images_removed" "$maintenance_result"

[[ "$maintenance_status" == "success" ]]
