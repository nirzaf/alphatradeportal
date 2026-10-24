#!/bin/sh
set -eu

# Docker's published loopback port forwards the host tunnel through the default
# bridge gateway. Do not trust other bridge clients or whole private subnets.
gateway="$(ip -4 route show default | awk 'NR == 1 { print $3 }')"
printf '%s\n' "$gateway" | awk -F. '
  NF != 4 { exit 1 }
  { for (i = 1; i <= 4; i++) if ($i !~ /^[0-9]+$/ || $i > 255) exit 1 }
' || { echo 'Cannot determine trusted tunnel gateway' >&2; exit 1; }
printf 'set_real_ip_from %s;\n' "$gateway" > /etc/nginx/trusted-ingress.conf
