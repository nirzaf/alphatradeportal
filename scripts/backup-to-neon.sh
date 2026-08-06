#!/bin/sh
# Alpha Trade Center: nightly snapshot of the alphatrade DB into an external
# Postgres (Neon) backup target. Idempotent full restore: drops and recreates
# every dumped object on each run.
#
# The target URL is read from /etc/ckc-backup.env (root-only, never committed):
#   NEON_URL='postgresql://user:pass@host/db?sslmode=require'
#
# Schedule on the VPS (root crontab):
#   30 2 * * * /opt/ckc/scripts/backup-to-neon.sh
set -eu

LOG=/var/log/ckc-backup.log
ENV_FILE=/etc/ckc-backup.env

if [ ! -r "$ENV_FILE" ]; then
  echo "[$(date -u +'%Y-%m-%dT%H:%M:%SZ')] ERROR: $ENV_FILE missing" >> "$LOG"
  exit 1
fi
. "$ENV_FILE"
: "${NEON_URL:?NEON_URL must be set in $ENV_FILE}"

echo "[$(date -u +'%Y-%m-%dT%H:%M:%SZ')] ckc backup starting" >> "$LOG"
docker exec alphatrade-db pg_dump -U alphatrade -d alphatrade \
  --clean --if-exists --no-owner --no-privileges \
  | docker exec -i alphatrade-db psql "$NEON_URL" -v ON_ERROR_STOP=0 \
      --quiet --single-transaction >> "$LOG" 2>&1
TABLES=$(docker exec alphatrade-db psql "$NEON_URL" -tAc \
  "SELECT count(*) FROM pg_tables WHERE schemaname='public';")
echo "[$(date -u +'%Y-%m-%dT%H:%M:%SZ')] ckc backup done, neon public tables: $TABLES" >> "$LOG"
