#!/usr/bin/env sh
set -eu

base_domain="${BASE_DOMAIN:?BASE_DOMAIN is required}"
domain="${PORTAL_DOMAIN:-$base_domain}"
email="${CERTBOT_EMAIL:?CERTBOT_EMAIL is required}"
# Space-separated extra SANs (e.g. the admin portal domain).
extra_domains="${CERT_EXTRA_DOMAINS:-www.$base_domain admin.$base_domain superadmin.$base_domain api.$base_domain cdn.$base_domain}"
compose="docker compose -f docker-compose.yml -f docker-compose.prod.yml"

domain_flags="-d $domain"
for extra in $extra_domains; do
  [ "$extra" = "$domain" ] && continue
  domain_flags="$domain_flags -d $extra"
done

mkdir -p nginx/ssl nginx/acme nginx/letsencrypt
$compose stop nginx >/dev/null 2>&1 || true
$compose --profile certificates run --rm --service-ports certbot certonly \
  --standalone \
  --non-interactive \
  --agree-tos \
  --email "$email" \
  $domain_flags

cp "nginx/letsencrypt/live/$domain/fullchain.pem" nginx/ssl/fullchain.pem
cp "nginx/letsencrypt/live/$domain/privkey.pem" nginx/ssl/privkey.pem
chmod 600 nginx/ssl/privkey.pem
$compose up -d nginx
