#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
recipient="${1:-}"
purpose="${2:-}"
requested_after="${3:-0}"
compose_file="${TEST_AUTH_COMPOSE_FILE:-$repo_dir/docker-compose.test.yml}"
container_name="${TEST_AUTH_CONTAINER_NAME:-test-auth}"
otp_log_file="${OTP_TRACE_LOG_FILE:-}"

if [ -z "$recipient" ]; then
  echo "Usage: $0 <recipient> [purpose] [requestedAfterEpochMs]" >&2
  exit 2
fi

if ! [[ "$requested_after" =~ ^[0-9]+$ ]]; then
  requested_after=0
fi

set +e
code="$(
  if [ -n "$otp_log_file" ] && [ -f "$otp_log_file" ]; then
    cat "$otp_log_file"
  elif [ -n "$otp_log_file" ] && ! [ -f "$otp_log_file" ]; then
    echo "Configured OTP_TRACE_LOG_FILE does not exist: $otp_log_file" >&2
    exit 1
  else
    docker compose -f "$compose_file" logs --no-color "$container_name" 2>/dev/null || true
  fi |
  node -e '
const fs = require("node:fs");

const recipient = process.argv[1];
const purpose = process.argv[2];
const requestedAfterRaw = process.argv[3];
let requestedAfter = Number.parseInt(requestedAfterRaw, 10);
if (!Number.isFinite(requestedAfter) || Number.isNaN(requestedAfter)) requestedAfter = 0;
const requestedRecipient = `${recipient}`.trim().toLowerCase();

const input = fs.readFileSync(0, "utf8");
let latest;
let latestTs = -1;

for (const line of input.split(/\r?\n/)) {
  const trimmed = line.trim();
  if (!trimmed.includes("test_otp_trace")) continue;
  const marker = trimmed.indexOf("{");
  if (marker === -1) continue;
  let payload;
  try {
    payload = JSON.parse(trimmed.slice(marker));
  } catch {
    continue;
  }
  if (payload.event !== "test_otp_trace") continue;
  const eventRecipient = typeof payload.recipient === "string" ? payload.recipient : "";
  const eventAliases = Array.isArray(payload.recipient_aliases) ? payload.recipient_aliases : [];
  const eventRecipients = new Set(
    [eventRecipient, ...eventAliases]
      .filter((value) => typeof value === "string")
      .map((value) => `${value}`.trim().toLowerCase())
      .filter(Boolean),
  );
  if (!eventRecipients.has(requestedRecipient)) continue;
  if (purpose && payload.purpose !== purpose) continue;
  const eventTs = Number.isFinite(Date.parse(payload.timestamp ?? "")) ? Date.parse(payload.timestamp) : 0;
  if (eventTs < requestedAfter) continue;
  const code = typeof payload.test_otp_code === "string" ? payload.test_otp_code.trim() : "";
  if (!code) continue;
  if (eventTs >= latestTs) {
    latest = code;
    latestTs = eventTs;
  }
}

if (latest !== undefined) process.stdout.write(`${latest}\n`);
  ' "${recipient}" "${purpose}" "${requested_after}"
)"
set -e
if [ -z "$code" ]; then
  echo "No traced test OTP found for $recipient${purpose:+ ($purpose)}" >&2
  exit 1
fi
printf '%s\n' "$code"
