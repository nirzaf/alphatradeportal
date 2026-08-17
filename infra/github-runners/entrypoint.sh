#!/usr/bin/env bash
set -euo pipefail

: "${RUNNER_URL:?RUNNER_URL is required at runtime}"
: "${RUNNER_LABELS:?RUNNER_LABELS is required at runtime}"

if [[ ! -f .runner ]]; then
  : "${RUNNER_TOKEN:?RUNNER_TOKEN is required for first registration}"
  ./config.sh \
    --url "$RUNNER_URL" \
    --token "$RUNNER_TOKEN" \
    --name "${RUNNER_NAME:-$(hostname)}" \
    --labels "$RUNNER_LABELS" \
    --work "_work" \
    --unattended \
    --replace
fi

exec ./run.sh
