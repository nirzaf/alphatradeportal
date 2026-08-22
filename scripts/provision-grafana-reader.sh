#!/usr/bin/env sh
set -eu

# Root/operator-only step. Secrets are read from the environment and are never
# echoed. Run after migrations so the aggregate views already exist.
: "${DB_PASSWORD:?DB_PASSWORD is required}"
: "${GRAFANA_POSTGRES_PASSWORD:?GRAFANA_POSTGRES_PASSWORD is required}"

DB_HOST="${DB_HOST:-localhost}"
DB_PORT="${DB_PORT:-5432}"
DB_NAME="${DB_NAME:-alphatrade}"
DB_USER="${DB_USER:-alphatrade}"

export PGPASSWORD="$DB_PASSWORD"
psql "host=$DB_HOST port=$DB_PORT dbname=$DB_NAME user=$DB_USER" \
  -v ON_ERROR_STOP=1 \
  -v grafana_password="$GRAFANA_POSTGRES_PASSWORD" \
  -v database_name="$DB_NAME" <<'SQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'grafana_reader') THEN
    CREATE ROLE grafana_reader LOGIN;
  END IF;
END
$$;
ALTER ROLE grafana_reader WITH LOGIN PASSWORD :'grafana_password';
SELECT format('GRANT CONNECT ON DATABASE %I TO grafana_reader', :'database_name') \gexec
GRANT USAGE ON SCHEMA public TO grafana_reader;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM grafana_reader;
GRANT SELECT ON
  catalog_analytics_daily_funnel,
  catalog_analytics_product_performance,
  catalog_analytics_category_performance,
  catalog_analytics_search_performance,
  catalog_analytics_promo_performance
  TO grafana_reader;
SQL

unset PGPASSWORD
printf '%s\n' "Grafana read-only role provisioned."
