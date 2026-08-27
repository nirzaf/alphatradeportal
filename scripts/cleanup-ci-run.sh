#!/usr/bin/env bash
set -Eeuo pipefail

project_name="${1:-${COMPOSE_PROJECT_NAME:-}}"
if [[ ! "$project_name" =~ ^alphatrade-ci-[a-zA-Z0-9_.-]+$ ]]; then
  echo '{"status":"error","reason":"invalid CI project name"}' >&2
  exit 2
fi

lock_container="${project_name}-maintenance-lock"

if [[ -f docker-compose.test.yml ]]; then
  docker compose -p "$project_name" -f docker-compose.test.yml down --volumes --remove-orphans --timeout 30 || true
fi

while IFS= read -r image_id; do
  [[ -n "$image_id" ]] && docker image rm --force "$image_id" >/dev/null 2>&1 || true
done < <(docker image ls --filter "label=com.docker.compose.project=$project_name" --quiet | sort -u)

while read -r repository image_id; do
  case "$repository" in
    "$project_name"-*) docker image rm --force "$image_id" >/dev/null 2>&1 || true ;;
  esac
done < <(docker image ls --format '{{.Repository}} {{.ID}}')

docker rm --force "$lock_container" >/dev/null 2>&1 || true

cache_cleanup="skipped"
skip_reason=""
if ! active_ids="$(docker ps --quiet 2>/dev/null)"; then
  cache_cleanup="error"
  skip_reason="CI Docker daemon unavailable"
elif [[ -n "$active_ids" ]]; then
  skip_reason="active CI workload"
else
  if docker container prune -f >/dev/null \
    && docker network prune -f >/dev/null \
    && docker volume prune -a -f --filter 'label!=com.alphatrade.ci.preserve=true' >/dev/null \
    && docker image prune -a -f >/dev/null \
    && docker builder prune -a -f >/dev/null; then
    cache_cleanup="success"
  else
    cache_cleanup="error"
    skip_reason="isolated CI cache cleanup failed"
  fi
fi

printf '{"status":"success","project":"%s","cacheCleanup":"%s","skipReason":"%s"}\n' \
  "$project_name" "$cache_cleanup" "$skip_reason"
