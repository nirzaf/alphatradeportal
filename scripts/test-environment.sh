#!/usr/bin/env bash

# Generate per-run credentials unless a caller supplied deterministic overrides.
test_random_hex() {
  python3 -c 'import secrets; print(secrets.token_hex(24))'
}

export TEST_DB_PASSWORD="${TEST_DB_PASSWORD:-$(test_random_hex)}"
export TEST_AUTH_SECRET="${TEST_AUTH_SECRET:-$(test_random_hex)}"
export TEST_INTERNAL_MAIL_TOKEN="${TEST_INTERNAL_MAIL_TOKEN:-$(test_random_hex)}"
export TEST_INTERNAL_AUTH_TOKEN="${TEST_INTERNAL_AUTH_TOKEN:-$(test_random_hex)}"
export TEST_INVOICE_SIGNING_SECRET="${TEST_INVOICE_SIGNING_SECRET:-$(test_random_hex)}"
