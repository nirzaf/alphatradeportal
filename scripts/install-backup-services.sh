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
if [[ ! -r /etc/ckc-backup.env ]]; then
  echo "Missing root-only /etc/ckc-backup.env." >&2
  exit 2
fi

units=(
  alphatrade-recovery-controller.service
  alphatrade-media-backup.service
  alphatrade-media-backup.timer
  alphatrade-media-reconcile.service
  alphatrade-media-reconcile.timer
  alphatrade-postgres-archive.service
  alphatrade-postgres-archive.timer
  alphatrade-backup-verify.service
  alphatrade-backup-verify.timer
  alphatrade-backup-health.service
  alphatrade-backup-health.timer
)

for unit in "${units[@]}"; do
  source_unit="$app_dir/infra/systemd/$unit"
  test -r "$source_unit" || {
    echo "Missing backup unit template: $source_unit" >&2
    exit 2
  }
  install -o root -g root -m 0644 "$source_unit" "/etc/systemd/system/$unit"
done

chmod 0755 \
  "$app_dir/scripts/backup-postgres-archive.sh" \
  "$app_dir/scripts/backup-rustfs-to-sharepoint.sh" \
  "$app_dir/scripts/verify-rustfs-backup.sh" \
  "$app_dir/scripts/verify-media-references.py" \
  "$app_dir/scripts/record-recovery-point.py" \
  "$app_dir/scripts/create-release-recovery-point.sh" \
  "$app_dir/scripts/verify-production-media-references.sh" \
  "$app_dir/scripts/install-backup-services.sh"

install -d -o root -g root -m 0700 /var/lib/ckc-backup
systemctl daemon-reload
systemctl enable --now \
  alphatrade-recovery-controller.service \
  alphatrade-media-backup.timer \
  alphatrade-media-reconcile.timer \
  alphatrade-postgres-archive.timer \
  alphatrade-backup-verify.timer \
  alphatrade-backup-health.timer

systemctl --no-pager --full status \
  alphatrade-media-backup.timer \
  alphatrade-media-reconcile.timer \
  alphatrade-postgres-archive.timer \
  alphatrade-backup-verify.timer \
  alphatrade-backup-health.timer
