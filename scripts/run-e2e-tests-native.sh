#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_dir"

# The native runner assumes PostgreSQL, Mailpit, RustFS, auth-service, and the
# backend are already running on their local test ports.
export TEST_DATABASE_PSQL_URL="${TEST_DATABASE_PSQL_URL:-postgres://alphatrade_test:local-test-database-password@127.0.0.1:5432/alphatrade_test}"
export TEST_AUTH_URL="${TEST_AUTH_URL:-http://127.0.0.1:3000}"
export TEST_APP_URL="${TEST_APP_URL:-http://127.0.0.1:8000}"
export TEST_MAILPIT_URL="${TEST_MAILPIT_URL:-http://127.0.0.1:58025}"
export TEST_RUSTFS_URL="${TEST_RUSTFS_URL:-http://127.0.0.1:59000}"
export TEST_RUSTFS_PUBLIC_URL="${TEST_RUSTFS_PUBLIC_URL:-http://127.0.0.1:59000/products}"
export E2E_BROWSERS="${E2E_BROWSERS:-chromium}"
export E2E_MOBILE="${E2E_MOBILE:-true}"

exec pnpm exec playwright test "$@"
