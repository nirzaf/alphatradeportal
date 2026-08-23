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
printf '{"status":"success","project":"%s"}\n' "$project_name"
