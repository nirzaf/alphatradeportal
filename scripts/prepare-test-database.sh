#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
database_url="${TEST_DATABASE_URL:?TEST_DATABASE_URL must point to an isolated PostgreSQL test database}"
case "$database_url" in
  postgresql+asyncpg://*) auth_database_url="${database_url/postgresql+asyncpg:\/\//postgresql:\/\/}" ;;
  *) echo "TEST_DATABASE_URL must use postgresql+asyncpg" >&2; exit 1 ;;
esac

(cd "$repo_dir/backend" && DATABASE_URL="$database_url" python3 -m alembic -c alembic.ini upgrade head)
DATABASE_URL="$database_url" PYTHONPATH="$repo_dir/backend" python3 -m app.platform.database.index_checks
env \
  ENVIRONMENT=test \
  AUTH_DATABASE_URL="$auth_database_url" \
  BETTER_AUTH_SECRET="${TEST_AUTH_SECRET:-local-test-auth-secret-with-at-least-32-characters}" \
  AUTH_BASE_URL=http://localhost:3000 \
  BUYER_BASE_URL=http://localhost:5173 \
  ADMIN_BASE_URL=http://localhost:5174 \
  SUPER_ADMIN_BASE_URL=http://localhost:5175 \
  AUTH_JWT_ISSUER=http://localhost:3000 \
  AUTH_JWT_AUDIENCE=alpha-trade-fastapi-test \
  AUTH_TRUSTED_ORIGINS=http://localhost:5173,http://localhost:5174,http://localhost:5175 \
  pnpm --dir "$repo_dir" --filter alpha-trade-auth-service run auth:migrate
