#!/usr/bin/env sh
set -eu

compose="docker compose -f docker-compose.yml -f docker-compose.prod.yml"
$compose --profile certificates run --rm certbot renew --webroot -w /var/www/certbot

domain="${PORTAL_DOMAIN:?PORTAL_DOMAIN is required}"
mkdir -p nginx/ssl
cp "nginx/letsencrypt/live/$domain/fullchain.pem" nginx/ssl/fullchain.pem
cp "nginx/letsencrypt/live/$domain/privkey.pem" nginx/ssl/privkey.pem
$compose exec nginx nginx -s reload
