#!/usr/bin/env bash
set -Eeuo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/test-environment.sh
source "$repo_dir/scripts/test-environment.sh"
project_name="${COMPOSE_PROJECT_NAME:-alphatrade-backend-coverage-$$}"
container_name="$project_name-backend-coverage"
report_path="${1:?coverage report path is required}"
if [[ "$report_path" != /* ]]; then
  report_path="$repo_dir/$report_path"
fi
artifact_dir="$repo_dir/test-artifacts/coverage"
compose=(docker compose -p "$project_name" -f "$repo_dir/docker-compose.test.yml")
export TEST_DB_PORT="${TEST_DB_PORT:-0}"
mkdir -p "$artifact_dir" "$(dirname "$report_path")"
rm -f "$report_path"
junit_report="$artifact_dir/backend-integration-junit.xml"
rm -f "$junit_report"

cleanup() {
  result=$?
  trap - EXIT
  if [ "$result" -ne 0 ]; then
    "${compose[@]}" ps -a > "$artifact_dir/backend-integration-compose-ps.log" 2>&1 || true
    "${compose[@]}" logs --no-color > "$artifact_dir/backend-integration-compose.log" 2>&1 || true
  fi
  "${compose[@]}" down --volumes --remove-orphans --timeout 30 >/dev/null 2>&1 || true
  docker rm --force "$container_name" >/dev/null 2>&1 || true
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
"${compose[@]}" run -T --no-deps --name "$container_name" test-integration \
  python -m pytest -m integration \
    --cov=app \
    --cov-branch \
    --cov-report=xml:/tmp/backend-integration-coverage.xml \
    --junitxml=/tmp/backend-integration-junit.xml \
    backend/tests/integration
docker cp "$container_name:/tmp/backend-integration-coverage.xml" "$report_path"
docker cp "$container_name:/tmp/backend-integration-junit.xml" "$junit_report"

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
