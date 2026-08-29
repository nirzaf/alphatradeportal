#!/usr/bin/env bash
set -euo pipefail

iterations="${E2E_STABILITY_ITERATIONS:-10}"
if ! [[ "$iterations" =~ ^[0-9]+$ ]] || [ "$iterations" -lt 10 ] || [ "$iterations" -gt 20 ]; then
  echo "E2E_STABILITY_ITERATIONS must be an integer between 10 and 20" >&2
  exit 2
fi

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
for ((iteration = 1; iteration <= iterations; iteration += 1)); do
  echo "Running critical E2E stability iteration ${iteration}/${iterations}"
  E2E_RETRIES=0 \
    E2E_STABILITY=critical \
    E2E_SUITE=blocking \
    E2E_BROWSERS=chromium \
    E2E_MOBILE=false \
    bash "$repo_dir/scripts/run-e2e-tests.sh"
done

echo "Critical E2E stability passed ${iterations} consecutive no-retry iterations."
