#!/usr/bin/env bash
set -Eeuo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/test-environment.sh
source "$repo_dir/scripts/test-environment.sh"
project_name="${COMPOSE_PROJECT_NAME:-alphatrade-backend-coverage-$$}"
report_path="${1:?coverage report path is required}"
if [[ "$report_path" != /* ]]; then
  report_path="$repo_dir/$report_path"
fi
artifact_dir="$repo_dir/test-artifacts/coverage"
compose=(docker compose -p "$project_name" -f "$repo_dir/docker-compose.test.yml")
if [[ -n "${TEST_NETWORK_SUBNET:-}" ]]; then
  compose+=(-f "$repo_dir/docker-compose.test-subnet.yml")
fi
export TEST_DB_PORT="${TEST_DB_PORT:-0}"
shard_count="${INTEGRATION_COVERAGE_SHARDS:-1}"
if ! [[ "$shard_count" =~ ^[1-8]$ ]]; then
  echo "INTEGRATION_COVERAGE_SHARDS must be an integer from 1 to 8" >&2
  exit 2
fi
mkdir -p "$artifact_dir" "$(dirname "$report_path")"
container_names=()
report_paths=()
junit_paths=()
plan_path="$artifact_dir/backend-integration-shards.json"
inventory_path="$artifact_dir/backend-integration-inventory.txt"
if [ "$shard_count" = 1 ]; then
  report_paths=("$report_path")
  junit_paths=("$artifact_dir/backend-integration-junit.xml")
else
  for shard in $(seq 1 "$shard_count"); do
    report_paths+=("$artifact_dir/backend-integration-$shard.xml")
    junit_paths+=("$artifact_dir/backend-integration-$shard-junit.xml")
  done
  rm -f "$plan_path" "$inventory_path"
fi
rm -f "${report_paths[@]}" "${junit_paths[@]}"

cleanup() {
  result=$?
  trap - EXIT
  if [ "$result" -ne 0 ]; then
    "${compose[@]}" ps -a > "$artifact_dir/backend-integration-compose-ps.log" 2>&1 || true
    "${compose[@]}" logs --no-color > "$artifact_dir/backend-integration-compose.log" 2>&1 || true
  fi
  "${compose[@]}" down --volumes --remove-orphans --timeout 30 >/dev/null 2>&1 || true
  if [ "${#container_names[@]}" -gt 0 ]; then
    docker rm --force "${container_names[@]}" >/dev/null 2>&1 || true
  fi
  exit "$result"
}
trap cleanup EXIT

echo "Running PostgreSQL backend coverage in isolated Compose project $project_name"
if [ "${CI:-}" = true ]; then
  build_log="$artifact_dir/backend-integration-build.log"
  if ! "${compose[@]}" build --quiet test-migrate test-auth-migrate test-integration > "$build_log" 2>&1; then
    tail -n 100 "$build_log"
    exit 1
  fi
else
  "${compose[@]}" build test-migrate test-auth-migrate test-integration
fi
"${compose[@]}" up -d --wait test-db
"${compose[@]}" run -T --rm --no-deps test-migrate </dev/null
"${compose[@]}" run -T --rm --no-deps test-auth-migrate </dev/null

if [ "$shard_count" = 1 ]; then
  container_name="$project_name-backend-coverage"
  container_names+=("$container_name")
  "${compose[@]}" run -T --no-deps --name "$container_name" test-integration \
    env COVERAGE_FILE=/tmp/backend-integration.coverage python -m pytest -m integration \
      --cov=app \
      --cov-branch \
      --cov-report=xml:/tmp/backend-integration-coverage.xml \
      --junitxml=/tmp/backend-integration-junit.xml \
      backend/tests/integration
  docker cp "$container_name:/tmp/backend-integration.coverage" "$report_path.coverage"
  docker cp "$container_name:/tmp/backend-integration-coverage.xml" "$report_path"
  docker cp "$container_name:/tmp/backend-integration-junit.xml" "${junit_paths[0]}"
else
  "${compose[@]}" run -T --rm --no-deps test-integration \
    python -m pytest --collect-only -q -m integration backend/tests/integration \
    > "$inventory_path"
  python3 "$repo_dir/scripts/plan-integration-shards.py" \
    --inventory "$inventory_path" \
    --duration-profile "$repo_dir/scripts/integration-test-duration-profile.json" \
    --shards "$shard_count" \
    --pin-file backend/tests/integration/test_group1_security_review.py=1 \
    --candidate-sha "${GITHUB_SHA:-}" \
    --output "$plan_path"

  database_user="alphatrade_test"
  database_password="${TEST_DB_PASSWORD:-local-test-database-password}"
  template_database="alphatrade_test_template"
  "${compose[@]}" exec -T test-db psql -U "$database_user" -d postgres \
    -v ON_ERROR_STOP=1 \
    -c "ALTER DATABASE alphatrade_test RENAME TO $template_database" \
    >/dev/null
  container_names=()
  for shard in $(seq 1 "$shard_count"); do
    database_name="alphatrade_test_shard_$shard"
    if [ "$shard" = 1 ]; then
      # Preserve the canonical test database name required by the recovery
      # fixture's explicit database-target safety assertion.
      database_name="alphatrade_test"
    fi
    "${compose[@]}" exec -T test-db psql -U "$database_user" -d postgres \
      -v ON_ERROR_STOP=1 \
      -c "CREATE DATABASE $database_name TEMPLATE $template_database OWNER $database_user" \
      >/dev/null
  done

  pids=()
  for shard in $(seq 1 "$shard_count"); do
    container_name="$project_name-backend-coverage-$shard"
    container_names+=("$container_name")
    database_name="alphatrade_test_shard_$shard"
    if [ "$shard" = 1 ]; then
      database_name="alphatrade_test"
    fi
    mapfile -t selected_files < <(
      python3 "$repo_dir/scripts/plan-integration-shards.py" --plan "$plan_path" --shard "$shard"
    )
    if [ "${#selected_files[@]}" -eq 0 ]; then
      echo "Integration shard $shard has no test modules" >&2
      exit 1
    fi
    report_in_container="/tmp/backend-integration-$shard.xml"
    junit_in_container="/tmp/backend-integration-$shard-junit.xml"
    database_url="postgresql+asyncpg://$database_user:$database_password@test-db:5432/$database_name"
    (
      set -euo pipefail
      "${compose[@]}" run -T --no-deps --name "$container_name" \
        -e "DATABASE_URL=$database_url" \
        -e "TEST_DATABASE_URL=$database_url" \
        test-integration \
        env COVERAGE_FILE="$report_in_container.coverage" python -m pytest -m integration \
          --cov=app \
          --cov-branch \
          "--cov-report=xml:$report_in_container" \
          "--junitxml=$junit_in_container" \
          "${selected_files[@]}"
      docker cp "$container_name:$report_in_container.coverage" "${report_paths[$((shard - 1))]}.coverage"
      docker cp "$container_name:$report_in_container" "${report_paths[$((shard - 1))]}"
      docker cp "$container_name:$junit_in_container" "${junit_paths[$((shard - 1))]}"
    ) > "$artifact_dir/backend-integration-$shard.log" 2>&1 &
    pids+=("$!")
  done

  shard_status=0
  for shard in $(seq 1 "$shard_count"); do
    if ! wait "${pids[$((shard - 1))]}"; then
      shard_status=1
      tail -n 100 "$artifact_dir/backend-integration-$shard.log" >&2 || true
    fi
  done
  if [ "$shard_status" -ne 0 ]; then
    exit "$shard_status"
  fi
fi

for report_path in "${report_paths[@]}"; do
python3 - "$report_path" "$repo_dir/backend" <<'PY'
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

report, source = Path(sys.argv[1]), Path(sys.argv[2]).resolve()
root = ET.parse(report).getroot()
classes = root.findall(".//class")
if root.tag != "coverage" or not classes or int(root.get("lines-valid", "0")) <= 0:
    raise SystemExit("PostgreSQL integration coverage did not produce a measured report")
for item in classes:
    filename = item.get("filename", "")
    if filename.startswith("/code/"):
        filename = filename.removeprefix("/code/")
    elif filename.startswith("backend/"):
        filename = filename.removeprefix("backend/")
    # pytest-cov reports paths relative to /code/app, but the merged report is backend-rooted.
    if not filename.startswith("app/"):
        filename = f"app/{filename}"
    resolved = (source / filename).resolve()
    if not filename.startswith("app/") or not resolved.is_relative_to(source) or not resolved.is_file():
        raise SystemExit("PostgreSQL integration coverage contains an unresolved backend source")
    item.set("filename", filename)
sources = root.find("sources")
if sources is None:
    sources = ET.SubElement(root, "sources")
sources.clear()
ET.SubElement(sources, "source").text = str(source)
ET.ElementTree(root).write(report, encoding="utf-8", xml_declaration=True)
PY
done

echo "PostgreSQL integration coverage reports: ${#report_paths[@]} shard(s)"
