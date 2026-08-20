#!/usr/bin/env bash
# ALPHA TRADE CENTRE: automated backup every 2 hours to Neon Postgres.
# Idempotent full restore: drops and recreates every dumped object on each run.
# Sends email notification to superadmin@example.com with backup audit report.
#
# The target URL is read from /etc/ckc-backup.env (root-only, never committed):
#   NEON_URL='postgresql://neondb_owner:npg_XXX@ep-XXX-pooler.c-5.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require'
#   SMTP_HOST=smtp.office365.com
#   SMTP_PORT=587
#   SMTP_USERNAME=mail@alphatradecentre.com
#   SMTP_PASSWORD=your-password
#   SMTP_FROM=mail@alphatradecentre.com
#   BACKUP_NOTIFY_EMAIL=superadmin@example.com
#
# Schedule on the VPS (root crontab):
#   0 */2 * * * /opt/ckc/scripts/backup-to-neon.sh
set -Eeuo pipefail

LOG=/var/log/ckc-backup.log
ENV_FILE=/etc/ckc-backup.env
START_TIME=$(date +%s)
TIMESTAMP=$(date -u +'%Y-%m-%dT%H:%M:%SZ')

if [ ! -r "$ENV_FILE" ]; then
  echo "[$TIMESTAMP] ERROR: $ENV_FILE missing" >> "$LOG"
  exit 1
fi
. "$ENV_FILE"
: "${NEON_URL:?NEON_URL must be set in $ENV_FILE}"
: "${BACKUP_NOTIFY_EMAIL:=superadmin@example.com}"

echo "[$TIMESTAMP] ckc backup starting" >> "$LOG"

# Collect source database stats
SOURCE_TABLES=$(docker exec alphatrade-db psql -U alphatrade -d alphatrade -tAc \
  "SELECT count(*) FROM pg_tables WHERE schemaname='public';" 2>>"$LOG" || echo "0")

SOURCE_ROW_COUNT=0
TABLE_STATS=""
while IFS='|' read -r table_name row_count; do
  if [ -n "$table_name" ]; then
    TABLE_STATS="$TABLE_STATS<tr><td>$table_name</td><td style=\"text-align:right;\">$row_count</td></tr>"
    SOURCE_ROW_COUNT=$((SOURCE_ROW_COUNT + row_count))
  fi
done <<EOF
$(docker exec alphatrade-db psql -U alphatrade -d alphatrade -tAc \
  "SELECT tablename, n_live_tup FROM pg_stat_user_tables ORDER BY tablename;" 2>>"$LOG" || true)
EOF

# Perform backup. pipefail plus ON_ERROR_STOP=1 makes every pg_dump/restore
# failure fail the job; a successful-looking partial restore is never reported.
docker exec alphatrade-db pg_dump -U alphatrade -d alphatrade \
  --clean --if-exists --no-owner --no-privileges \
  | docker exec -i alphatrade-db psql "$NEON_URL" -v ON_ERROR_STOP=1 \
      --quiet --single-transaction >> "$LOG" 2>&1

# Collect target database stats
TARGET_TABLES=$(docker exec alphatrade-db psql "$NEON_URL" -tAc \
  "SELECT count(*) FROM pg_tables WHERE schemaname='public';" 2>>"$LOG" || echo "0")

TARGET_ROW_COUNT=0
TARGET_TABLE_STATS=""
while IFS='|' read -r table_name row_count; do
  if [ -n "$table_name" ]; then
    TARGET_TABLE_STATS="$TARGET_TABLE_STATS<tr><td>$table_name</td><td style=\"text-align:right;\">$row_count</td></tr>"
    TARGET_ROW_COUNT=$((TARGET_ROW_COUNT + row_count))
  fi
done <<EOF
$(docker exec alphatrade-db psql "$NEON_URL" -tAc \
  "SELECT tablename, n_live_tup FROM pg_stat_user_tables ORDER BY tablename;" 2>>"$LOG" || true)
EOF

END_TIME=$(date +%s)
DURATION=$((END_TIME - START_TIME))
MINUTES=$((DURATION / 60))
SECONDS=$((DURATION % 60))

STATUS="SUCCESS"
STATUS_COLOR="#10b981"

echo "[$(date -u +'%Y-%m-%dT%H:%M:%SZ')] ckc backup $STATUS, source tables: $SOURCE_TABLES, target tables: $TARGET_TABLES, duration: ${MINUTES}m ${SECONDS}s" >> "$LOG"

# Send email notification if SMTP is configured
if [ -n "${SMTP_HOST:-}" ] && [ -n "${SMTP_USERNAME:-}" ] && [ -n "${SMTP_PASSWORD:-}" ]; then
  SUBJECT="[AlphaTrade] Backup $STATUS - $(date -u +'%Y-%m-%d %H:%M UTC')"
  
  HTML_BODY="<!DOCTYPE html><html><body style=\"font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; margin: 0; padding: 20px; background: #f9fafb;\">
<div style=\"max-width: 600px; margin: 0 auto; background: white; border-radius: 8px; box-shadow: 0 1px 3px rgba(0,0,0,0.1); overflow: hidden;\">
  <div style=\"background: $STATUS_COLOR; color: white; padding: 20px; text-align: center;\">
    <h1 style=\"margin: 0; font-size: 24px;\">Backup $STATUS</h1>
    <p style=\"margin: 8px 0 0; opacity: 0.9;\">Alpha Trade Centre - Neon Postgres</p>
  </div>
  <div style=\"padding: 24px;\">
    <table style=\"width: 100%; border-collapse: collapse; margin-bottom: 24px;\">
      <tr><td style=\"padding: 8px 0; color: #6b7280;\">Timestamp</td><td style=\"padding: 8px 0; text-align: right; font-weight: 600;\">$TIMESTAMP</td></tr>
      <tr><td style=\"padding: 8px 0; color: #6b7280;\">Duration</td><td style=\"padding: 8px 0; text-align: right; font-weight: 600;\">${MINUTES}m ${SECONDS}s</td></tr>
      <tr><td style=\"padding: 8px 0; color: #6b7280;\">Status</td><td style=\"padding: 8px 0; text-align: right; font-weight: 600; color: $STATUS_COLOR;\">$STATUS</td></tr>
    </table>
    
    <h2 style=\"font-size: 18px; margin: 0 0 16px; color: #111827;\">Summary</h2>
    <table style=\"width: 100%; border-collapse: collapse; margin-bottom: 24px; background: #f9fafb; border-radius: 6px; overflow: hidden;\">
      <tr style=\"background: #f3f4f6;\">
        <th style=\"padding: 12px; text-align: left; font-size: 12px; text-transform: uppercase; color: #6b7280;\">Metric</th>
        <th style=\"padding: 12px; text-align: right; font-size: 12px; text-transform: uppercase; color: #6b7280;\">Source (Local)</th>
        <th style=\"padding: 12px; text-align: right; font-size: 12px; text-transform: uppercase; color: #6b7280;\">Target (Neon)</th>
      </tr>
      <tr>
        <td style=\"padding: 12px; border-top: 1px solid #e5e7eb;\">Tables</td>
        <td style=\"padding: 12px; border-top: 1px solid #e5e7eb; text-align: right; font-weight: 600;\">$SOURCE_TABLES</td>
        <td style=\"padding: 12px; border-top: 1px solid #e5e7eb; text-align: right; font-weight: 600;\">$TARGET_TABLES</td>
      </tr>
      <tr>
        <td style=\"padding: 12px; border-top: 1px solid #e5e7eb;\">Total Rows</td>
        <td style=\"padding: 12px; border-top: 1px solid #e5e7eb; text-align: right; font-weight: 600;\">$SOURCE_ROW_COUNT</td>
        <td style=\"padding: 12px; border-top: 1px solid #e5e7eb; text-align: right; font-weight: 600;\">$TARGET_ROW_COUNT</td>
      </tr>
    </table>
    
    <h2 style=\"font-size: 18px; margin: 0 0 16px; color: #111827;\">Table Details</h2>
    <table style=\"width: 100%; border-collapse: collapse;\">
      <tr style=\"background: #f3f4f6;\">
        <th style=\"padding: 12px; text-align: left; font-size: 12px; text-transform: uppercase; color: #6b7280;\">Table</th>
        <th style=\"padding: 12px; text-align: right; font-size: 12px; text-transform: uppercase; color: #6b7280;\">Rows</th>
      </tr>
      $TARGET_TABLE_STATS
    </table>
    
    <div style=\"margin-top: 24px; padding-top: 16px; border-top: 1px solid #e5e7eb; font-size: 12px; color: #9ca3af; text-align: center;\">
      Alpha Trade Centre Automated Backup System
    </div>
  </div>
</div>
</body></html>"
  
  # Send email using curl with SMTP
  echo "$HTML_BODY" | curl --silent --ssl-reqd \
    --url "smtps://${SMTP_HOST}:${SMTP_PORT}" \
    --user "${SMTP_USERNAME}:${SMTP_PASSWORD}" \
    --mail-from "${SMTP_FROM}" \
    --mail-rcpt "$BACKUP_NOTIFY_EMAIL" \
    --upload-file - \
    -H "From: ${SMTP_FROM}" \
    -H "To: $BACKUP_NOTIFY_EMAIL" \
    -H "Subject: $SUBJECT" \
    -H "Content-Type: text/html; charset=UTF-8" \
    -H "MIME-Version: 1.0" \
    >> "$LOG" 2>&1 && echo "[$(date -u +'%Y-%m-%dT%H:%M:%SZ')] Email notification sent to $BACKUP_NOTIFY_EMAIL" >> "$LOG" || echo "[$(date -u +'%Y-%m-%dT%H:%M:%SZ')] WARNING: Failed to send email notification" >> "$LOG"
fi
