#!/usr/bin/env bash
set -Eeuo pipefail

if (( EUID != 0 )); then
  echo "Run this installer as root." >&2
  exit 2
fi

app_dir="${ALPHATRADE_APP_DIR:-/opt/ckc}"
if [[ "$app_dir" != "/opt/ckc" ]] || [[ ! -d "$app_dir/infra/systemd" ]]; then
  echo "Expected the deployed AlphaTrade checkout at /opt/ckc." >&2
  exit 2
fi

units=(
  alphatrade-storage-maintenance.service
  alphatrade-storage-maintenance.timer
  alphatrade-storage-health.service
  alphatrade-storage-health.timer
)
for unit in "${units[@]}"; do
  install -o root -g root -m 0644 "$app_dir/infra/systemd/$unit" "/etc/systemd/system/$unit"
done

install -o root -g root -m 0755 \
  "$app_dir/scripts/cleanup-ci-storage.sh" \
  "$app_dir/scripts/prune-deploy-backups.sh" \
  "$app_dir/scripts/check-storage-health.py" \
  "$app_dir/scripts/send-storage-alert.py" \
  "$app_dir/scripts/install-storage-maintenance.sh"

install -d -o root -g root -m 0700 /var/lib/ckc-backup
systemctl daemon-reload
systemctl enable --now alphatrade-storage-maintenance.timer alphatrade-storage-health.timer
systemctl start alphatrade-storage-health.service
systemctl --no-pager --full status alphatrade-storage-maintenance.timer alphatrade-storage-health.timer
