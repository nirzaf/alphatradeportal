#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
recipient="${1:-}"
purpose="${2:-}"

if [ -z "$recipient" ]; then
  echo "Usage: $0 <recipient> [purpose]" >&2
  exit 2
fi

logs="$(docker compose -f "$repo_dir/docker-compose.test.yml" logs --no-color test-auth 2>/dev/null || true)"
matching="$(printf '%s\n' "$logs" | grep -F '"event":"test_otp_trace"' | grep -F "\"recipient\":\"$recipient\"" || true)"
if [ -n "$purpose" ]; then
  matching="$(printf '%s\n' "$matching" | grep -F "\"purpose\":\"$purpose\"" || true)"
fi
code="$(printf '%s\n' "$matching" | sed -n 's/.*"test_otp_code":"\([0-9][0-9]*\)".*/\1/p' | tail -n 1)"
if [ -z "$code" ]; then
  echo "No traced test OTP found for $recipient${purpose:+ ($purpose)}" >&2
  exit 1
fi
printf '%s\n' "$code"
